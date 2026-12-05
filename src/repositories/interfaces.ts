import {
  CallEndReason,
  CallRecord,
  ListenerRecord,
  OtpCodeRecord,
  UserRecord,
  WalletRecord,
  WalletTransactionRecord,
  WalletTransactionType,
} from '../shared/types';

export interface CreateOtpInput {
  phone: string;
  codeHash: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface CreateCallInput {
  callerId: string;
  listenerId: string;
  ratePerMinute: number;
  startedAt: Date;
  billedMinutes: number;
  totalCharged: number;
  idempotencyKey: string | null;
}

export interface CreateWalletTransactionInput {
  userId: string;
  type: WalletTransactionType;
  amount: number;
  balanceAfter: number;
  callId: string | null;
  minuteIndex: number | null;
  idempotencyKey: string | null;
  createdAt: Date;
}

export interface TransactionContext {
  // OTP
  invalidateActiveOtps(phone: string, consumedAt: Date): Promise<void>;
  createOtp(input: CreateOtpInput): Promise<OtpCodeRecord>;
  findLatestActiveOtp(phone: string): Promise<OtpCodeRecord | null>;
  incrementOtpAttempts(otpId: string): Promise<void>;
  markOtpConsumed(otpId: string, consumedAt: Date): Promise<void>;

  // Users & Wallets
  upsertUserByPhone(phone: string, now: Date): Promise<{ user: UserRecord; wallet: WalletRecord }>;
  getWalletForUpdate(userId: string): Promise<WalletRecord | null>;
  updateWalletBalance(userId: string, newBalance: number, updatedAt: Date): Promise<WalletRecord>;
  findTopupByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): Promise<WalletTransactionRecord | null>;
  createWalletTransaction(input: CreateWalletTransactionInput): Promise<WalletTransactionRecord>;

  // Listeners
  listListeners(): Promise<ListenerRecord[]>;
  findListenerById(listenerId: string): Promise<ListenerRecord | null>;

  // Calls
  findCallByIdempotencyKey(callerId: string, idempotencyKey: string): Promise<CallRecord | null>;
  findActiveCallForCaller(callerId: string): Promise<CallRecord | null>;
  findCallByIdForUpdate(callId: string, callerId: string): Promise<CallRecord | null>;
  createCall(input: CreateCallInput): Promise<CallRecord>;
  updateCallProgress(params: {
    callId: string;
    lastHeartbeatAt: Date;
    billedMinutes: number;
    totalCharged: number;
  }): Promise<CallRecord>;
  endCall(params: {
    callId: string;
    endedAt: Date;
    lastHeartbeatAt: Date;
    endReason: CallEndReason;
    billedMinutes: number;
    totalCharged: number;
  }): Promise<CallRecord>;
}

export interface DataStore {
  transaction<T>(fn: (tx: TransactionContext) => Promise<T>): Promise<T>;
  ping(): Promise<boolean>;
}
