import crypto from 'node:crypto';
import {
  CallEndReason,
  CallRecord,
  ListenerRecord,
  OtpCodeRecord,
  UserRecord,
  WalletRecord,
  WalletTransactionRecord,
} from '../shared/types';
import {
  CreateCallInput,
  CreateOtpInput,
  CreateWalletTransactionInput,
  DataStore,
  TransactionContext,
} from './interfaces';

export const SEEDED_CALLER_ID = '00000000-0000-4000-8000-000000000001';
export const SEEDED_CALLER_PHONE = '+910000000001';
export const SEEDED_LISTENER_ID = '11111111-1111-4111-8111-111111111111';
export const SEEDED_LISTENER_NAME = 'Asha';

interface MemoryState {
  users: Map<string, UserRecord>;
  otps: OtpCodeRecord[];
  listeners: Map<string, ListenerRecord>;
  wallets: Map<string, WalletRecord>;
  walletTransactions: WalletTransactionRecord[];
  calls: Map<string, CallRecord>;
}

function cloneState(state: MemoryState): MemoryState {
  return {
    users: new Map([...state.users.entries()].map(([k, v]) => [k, { ...v }])),
    otps: state.otps.map((o) => ({ ...o })),
    listeners: new Map([...state.listeners.entries()].map(([k, v]) => [k, { ...v }])),
    wallets: new Map([...state.wallets.entries()].map(([k, v]) => [k, { ...v }])),
    walletTransactions: state.walletTransactions.map((t) => ({ ...t })),
    calls: new Map([...state.calls.entries()].map(([k, v]) => [k, { ...v }])),
  };
}

class MemoryTransactionContext implements TransactionContext {
  constructor(private readonly state: MemoryState) {}

  async invalidateActiveOtps(phone: string, consumedAt: Date): Promise<void> {
    for (const otp of this.state.otps) {
      if (otp.phone === phone && otp.consumedAt === null) {
        otp.consumedAt = consumedAt;
      }
    }
  }

  async createOtp(input: CreateOtpInput): Promise<OtpCodeRecord> {
    const record: OtpCodeRecord = {
      id: crypto.randomUUID(),
      phone: input.phone,
      codeHash: input.codeHash,
      expiresAt: input.expiresAt,
      attempts: 0,
      consumedAt: null,
      createdAt: input.createdAt,
    };
    this.state.otps.push(record);
    return { ...record };
  }

  async findLatestActiveOtp(phone: string): Promise<OtpCodeRecord | null> {
    const active = this.state.otps
      .filter((o) => o.phone === phone && o.consumedAt === null)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return active[0] ? { ...active[0] } : null;
  }

  async incrementOtpAttempts(otpId: string): Promise<void> {
    const otp = this.state.otps.find((o) => o.id === otpId);
    if (otp) otp.attempts += 1;
  }

  async markOtpConsumed(otpId: string, consumedAt: Date): Promise<void> {
    const otp = this.state.otps.find((o) => o.id === otpId);
    if (otp) otp.consumedAt = consumedAt;
  }

  async upsertUserByPhone(
    phone: string,
    now: Date,
  ): Promise<{ user: UserRecord; wallet: WalletRecord }> {
    let user = [...this.state.users.values()].find((u) => u.phone === phone);
    if (!user) {
      user = {
        id: crypto.randomUUID(),
        phone,
        name: null,
        createdAt: now,
      };
      this.state.users.set(user.id, user);
    }

    let wallet = this.state.wallets.get(user.id);
    if (!wallet) {
      wallet = {
        userId: user.id,
        balance: 0,
        currency: 'INR',
        updatedAt: now,
      };
      this.state.wallets.set(user.id, wallet);
    }

    return { user: { ...user }, wallet: { ...wallet } };
  }

  async getWalletForUpdate(userId: string): Promise<WalletRecord | null> {
    const w = this.state.wallets.get(userId);
    return w ? { ...w } : null;
  }

  async updateWalletBalance(
    userId: string,
    newBalance: number,
    updatedAt: Date,
  ): Promise<WalletRecord> {
    if (newBalance < 0) {
      throw new Error('Wallet balance cannot be negative');
    }
    const existing = this.state.wallets.get(userId);
    if (!existing) {
      throw new Error(`Wallet not found for user ${userId}`);
    }
    const updated: WalletRecord = { ...existing, balance: newBalance, updatedAt };
    this.state.wallets.set(userId, updated);
    return { ...updated };
  }

  async findTopupByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): Promise<WalletTransactionRecord | null> {
    const tx = this.state.walletTransactions.find(
      (t) => t.userId === userId && t.type === 'TOPUP' && t.idempotencyKey === idempotencyKey,
    );
    return tx ? { ...tx } : null;
  }

  async createWalletTransaction(
    input: CreateWalletTransactionInput,
  ): Promise<WalletTransactionRecord> {
    if (input.callId !== null && input.minuteIndex !== null) {
      const dup = this.state.walletTransactions.find(
        (t) => t.callId === input.callId && t.minuteIndex === input.minuteIndex,
      );
      if (dup) {
        throw new Error(`Duplicate charge for call ${input.callId} minute ${input.minuteIndex}`);
      }
    }

    const tx: WalletTransactionRecord = {
      id: crypto.randomUUID(),
      ...input,
    };
    this.state.walletTransactions.push(tx);
    return { ...tx };
  }

  async listListeners(): Promise<ListenerRecord[]> {
    return [...this.state.listeners.values()]
      .filter((l) => l.isAvailable)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((l) => ({ ...l }));
  }

  async findListenerById(listenerId: string): Promise<ListenerRecord | null> {
    const l = this.state.listeners.get(listenerId);
    return l ? { ...l } : null;
  }

  async findCallByIdempotencyKey(
    callerId: string,
    idempotencyKey: string,
  ): Promise<CallRecord | null> {
    const call = [...this.state.calls.values()].find(
      (c) => c.callerId === callerId && c.idempotencyKey === idempotencyKey,
    );
    return call ? { ...call } : null;
  }

  async findActiveCallForCaller(callerId: string): Promise<CallRecord | null> {
    const call = [...this.state.calls.values()].find(
      (c) => c.callerId === callerId && c.status === 'ACTIVE',
    );
    return call ? { ...call } : null;
  }

  async findCallByIdForUpdate(callId: string, callerId: string): Promise<CallRecord | null> {
    const call = this.state.calls.get(callId);
    if (!call || call.callerId !== callerId) return null;
    return { ...call };
  }

  async createCall(input: CreateCallInput): Promise<CallRecord> {
    const activeExists = [...this.state.calls.values()].some(
      (c) => c.callerId === input.callerId && c.status === 'ACTIVE',
    );
    if (activeExists) {
      throw new Error('Active call already exists for caller');
    }

    const listener = this.state.listeners.get(input.listenerId);
    const call: CallRecord = {
      id: crypto.randomUUID(),
      callerId: input.callerId,
      listenerId: input.listenerId,
      listenerName: listener?.name ?? 'Unknown',
      status: 'ACTIVE',
      ratePerMinute: input.ratePerMinute,
      startedAt: input.startedAt,
      lastHeartbeatAt: input.startedAt,
      endedAt: null,
      endReason: null,
      billedMinutes: input.billedMinutes,
      totalCharged: input.totalCharged,
      idempotencyKey: input.idempotencyKey,
    };
    this.state.calls.set(call.id, call);
    return { ...call };
  }

  async updateCallProgress(params: {
    callId: string;
    lastHeartbeatAt: Date;
    billedMinutes: number;
    totalCharged: number;
  }): Promise<CallRecord> {
    const existing = this.state.calls.get(params.callId);
    if (!existing) throw new Error(`Call ${params.callId} not found`);

    const updated: CallRecord = {
      ...existing,
      lastHeartbeatAt: params.lastHeartbeatAt,
      billedMinutes: params.billedMinutes,
      totalCharged: params.totalCharged,
    };
    this.state.calls.set(params.callId, updated);
    return { ...updated };
  }

  async endCall(params: {
    callId: string;
    endedAt: Date;
    lastHeartbeatAt: Date;
    endReason: CallEndReason;
    billedMinutes: number;
    totalCharged: number;
  }): Promise<CallRecord> {
    const existing = this.state.calls.get(params.callId);
    if (!existing) throw new Error(`Call ${params.callId} not found`);

    const updated: CallRecord = {
      ...existing,
      status: 'ENDED',
      endedAt: params.endedAt,
      lastHeartbeatAt: params.lastHeartbeatAt,
      endReason: params.endReason,
      billedMinutes: params.billedMinutes,
      totalCharged: params.totalCharged,
    };
    this.state.calls.set(params.callId, updated);
    return { ...updated };
  }
}

export class MemoryDataStore implements DataStore {
  private state: MemoryState;
  private lockQueue: Promise<void> = Promise.resolve();

  constructor() {
    const now = new Date();
    this.state = {
      users: new Map([
        [
          SEEDED_CALLER_ID,
          {
            id: SEEDED_CALLER_ID,
            phone: SEEDED_CALLER_PHONE,
            name: 'Demo Caller',
            createdAt: now,
          },
        ],
      ]),
      otps: [],
      listeners: new Map([
        [
          SEEDED_LISTENER_ID,
          {
            id: SEEDED_LISTENER_ID,
            name: SEEDED_LISTENER_NAME,
            ratePerMinute: 1,
            isAvailable: true,
            createdAt: now,
          },
        ],
      ]),
      wallets: new Map([
        [
          SEEDED_CALLER_ID,
          {
            userId: SEEDED_CALLER_ID,
            balance: 0,
            currency: 'INR',
            updatedAt: now,
          },
        ],
      ]),
      walletTransactions: [],
      calls: new Map(),
    };
  }

  async transaction<T>(fn: (tx: TransactionContext) => Promise<T>): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.lockQueue;
    this.lockQueue = prev.then(() => next);
    await prev;

    const snapshot = cloneState(this.state);
    try {
      const result = await fn(new MemoryTransactionContext(snapshot));
      this.state = snapshot;
      return result;
    } finally {
      release();
    }
  }

  async ping(): Promise<boolean> {
    return true;
  }

  getWalletTransactionsForTest(): WalletTransactionRecord[] {
    return this.state.walletTransactions.map((t) => ({ ...t }));
  }
}
