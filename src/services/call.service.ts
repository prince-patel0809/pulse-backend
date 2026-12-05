import { DataStore, TransactionContext } from '../repositories/interfaces';
import { Clock } from '../shared/clock';
import {
  ConflictError,
  InsufficientBalanceError,
  NotFoundError,
} from '../shared/errors';
import { CallRecord } from '../shared/types';

export interface CallDto {
  id: string;
  listenerId: string;
  listenerName: string;
  status: 'ACTIVE' | 'ENDED';
  startedAt: string;
  endedAt: string | null;
  endReason: 'CALLER_ENDED' | 'INSUFFICIENT_BALANCE' | null;
  elapsedSeconds: number;
  billedMinutes: number;
  totalCharged: number;
  ratePerMinute: number;
}

export interface CallStateResponse {
  call: CallDto;
  balance: number;
  idempotent?: boolean;
  autoEnded?: boolean;
}

function computeElapsedSeconds(startedAt: Date, at: Date): number {
  return Math.max(0, Math.floor((at.getTime() - startedAt.getTime()) / 1000));
}

function computeStartedMinute(elapsedSeconds: number): number {
  return Math.floor(elapsedSeconds / 60) + 1;
}

function toCallDto(call: CallRecord, referenceTime: Date): CallDto {
  const endRef = call.endedAt ?? referenceTime;
  return {
    id: call.id,
    listenerId: call.listenerId,
    listenerName: call.listenerName,
    status: call.status,
    startedAt: call.startedAt.toISOString(),
    endedAt: call.endedAt ? call.endedAt.toISOString() : null,
    endReason: call.endReason,
    elapsedSeconds: computeElapsedSeconds(call.startedAt, endRef),
    billedMinutes: call.billedMinutes,
    totalCharged: call.totalCharged,
    ratePerMinute: call.ratePerMinute,
  };
}

export class CallService {
  constructor(
    private readonly store: DataStore,
    private readonly clock: Clock,
  ) {}

  async startCall(
    callerId: string,
    listenerId: string,
    idempotencyKey: string | null = null,
  ): Promise<CallStateResponse> {
    const now = this.clock.now();

    return this.store.transaction(async (tx) => {
      // Consistent lock ordering: wallet first, then call.
      const wallet = await tx.getWalletForUpdate(callerId);
      if (!wallet) {
        throw new NotFoundError('Wallet not found', 'WALLET_NOT_FOUND');
      }

      if (idempotencyKey) {
        const existingByKey = await tx.findCallByIdempotencyKey(callerId, idempotencyKey);
        if (existingByKey) {
          return {
            call: toCallDto(existingByKey, now),
            balance: wallet.balance,
            idempotent: true,
          };
        }
      }

      const activeCall = await tx.findActiveCallForCaller(callerId);
      if (activeCall) {
        // Double-tap safety: tapping Call twice for the same listener returns the active call idempotently.
        if (activeCall.listenerId === listenerId) {
          return {
            call: toCallDto(activeCall, now),
            balance: wallet.balance,
            idempotent: true,
          };
        }
        throw new ConflictError(
          'Caller already has an active call with another listener',
          'CALL_ALREADY_ACTIVE',
          { activeCallId: activeCall.id },
        );
      }

      const listener = await tx.findListenerById(listenerId);
      if (!listener) {
        throw new NotFoundError('Listener not found', 'LISTENER_NOT_FOUND');
      }
      if (!listener.isAvailable) {
        throw new ConflictError('Listener is currently unavailable', 'LISTENER_UNAVAILABLE');
      }

      // Debit the first minute immediately on connect.
      if (wallet.balance < listener.ratePerMinute) {
        throw new InsufficientBalanceError('Insufficient balance to start call', {
          balance: wallet.balance,
          required: listener.ratePerMinute,
        });
      }

      const newBalance = wallet.balance - listener.ratePerMinute;
      await tx.updateWalletBalance(callerId, newBalance, now);

      const call = await tx.createCall({
        callerId,
        listenerId: listener.id,
        ratePerMinute: listener.ratePerMinute,
        startedAt: now,
        billedMinutes: 1,
        totalCharged: listener.ratePerMinute,
        idempotencyKey,
      });

      await tx.createWalletTransaction({
        userId: callerId,
        type: 'CALL_CHARGE',
        amount: -listener.ratePerMinute,
        balanceAfter: newBalance,
        callId: call.id,
        minuteIndex: 1,
        idempotencyKey: null,
        createdAt: now,
      });

      return {
        call: toCallDto(call, now),
        balance: newBalance,
        idempotent: false,
      };
    });
  }

  async heartbeat(callerId: string, callId: string): Promise<CallStateResponse> {
    const now = this.clock.now();

    return this.store.transaction(async (tx) => {
      const wallet = await tx.getWalletForUpdate(callerId);
      if (!wallet) {
        throw new NotFoundError('Wallet not found', 'WALLET_NOT_FOUND');
      }

      const call = await tx.findCallByIdForUpdate(callId, callerId);
      if (!call) {
        throw new NotFoundError('Call not found', 'CALL_NOT_FOUND');
      }

      if (call.status === 'ENDED') {
        return {
          call: toCallDto(call, now),
          balance: wallet.balance,
          autoEnded: call.endReason === 'INSUFFICIENT_BALANCE',
        };
      }

      const elapsedSeconds = computeElapsedSeconds(call.startedAt, now);
      const startedMinute = computeStartedMinute(elapsedSeconds);
      const minutesNeeded = startedMinute - call.billedMinutes;

      if (minutesNeeded <= 0) {
        const updated = await tx.updateCallProgress({
          callId: call.id,
          lastHeartbeatAt: now,
          billedMinutes: call.billedMinutes,
          totalCharged: call.totalCharged,
        });
        return {
          call: toCallDto(updated, now),
          balance: wallet.balance,
          autoEnded: false,
        };
      }

      const billing = await this.chargeNeededMinutes(
        tx,
        callerId,
        call,
        wallet.balance,
        minutesNeeded,
        now,
      );

      if (billing.exhausted) {
        const ended = await tx.endCall({
          callId: call.id,
          endedAt: now,
          lastHeartbeatAt: now,
          endReason: 'INSUFFICIENT_BALANCE',
          billedMinutes: billing.billedMinutes,
          totalCharged: billing.totalCharged,
        });
        return {
          call: toCallDto(ended, now),
          balance: billing.newBalance,
          autoEnded: true,
        };
      }

      const updated = await tx.updateCallProgress({
        callId: call.id,
        lastHeartbeatAt: now,
        billedMinutes: billing.billedMinutes,
        totalCharged: billing.totalCharged,
      });

      return {
        call: toCallDto(updated, now),
        balance: billing.newBalance,
        autoEnded: false,
      };
    });
  }

  async endCall(callerId: string, callId: string): Promise<CallStateResponse> {
    const now = this.clock.now();

    return this.store.transaction(async (tx) => {
      const wallet = await tx.getWalletForUpdate(callerId);
      if (!wallet) {
        throw new NotFoundError('Wallet not found', 'WALLET_NOT_FOUND');
      }

      const call = await tx.findCallByIdForUpdate(callId, callerId);
      if (!call) {
        throw new NotFoundError('Call not found', 'CALL_NOT_FOUND');
      }

      if (call.status === 'ENDED') {
        return {
          call: toCallDto(call, now),
          balance: wallet.balance,
          idempotent: true,
        };
      }

      const elapsedSeconds = computeElapsedSeconds(call.startedAt, now);
      const startedMinute = computeStartedMinute(elapsedSeconds);
      const minutesNeeded = Math.max(0, startedMinute - call.billedMinutes);

      const billing = await this.chargeNeededMinutes(
        tx,
        callerId,
        call,
        wallet.balance,
        minutesNeeded,
        now,
      );

      const ended = await tx.endCall({
        callId: call.id,
        endedAt: now,
        lastHeartbeatAt: now,
        endReason: 'CALLER_ENDED',
        billedMinutes: billing.billedMinutes,
        totalCharged: billing.totalCharged,
      });

      return {
        call: toCallDto(ended, now),
        balance: billing.newBalance,
        idempotent: false,
      };
    });
  }

  private async chargeNeededMinutes(
    tx: TransactionContext,
    callerId: string,
    call: CallRecord,
    currentBalance: number,
    minutesNeeded: number,
    now: Date,
  ): Promise<{
    newBalance: number;
    billedMinutes: number;
    totalCharged: number;
    exhausted: boolean;
  }> {
    if (minutesNeeded <= 0) {
      return {
        newBalance: currentBalance,
        billedMinutes: call.billedMinutes,
        totalCharged: call.totalCharged,
        exhausted: false,
      };
    }

    const affordableMinutes = Math.floor(currentBalance / call.ratePerMinute);
    const minutesToCharge = Math.min(minutesNeeded, affordableMinutes);

    let newBalance = currentBalance;
    let billedMinutes = call.billedMinutes;
    let totalCharged = call.totalCharged;

    for (let i = 1; i <= minutesToCharge; i++) {
      const minuteIndex = call.billedMinutes + i;
      newBalance -= call.ratePerMinute;
      billedMinutes += 1;
      totalCharged += call.ratePerMinute;

      await tx.createWalletTransaction({
        userId: callerId,
        type: 'CALL_CHARGE',
        amount: -call.ratePerMinute,
        balanceAfter: newBalance,
        callId: call.id,
        minuteIndex,
        idempotencyKey: null,
        createdAt: now,
      });
    }

    if (minutesToCharge > 0) {
      await tx.updateWalletBalance(callerId, newBalance, now);
    }

    return {
      newBalance,
      billedMinutes,
      totalCharged,
      exhausted: affordableMinutes < minutesNeeded,
    };
  }
}
