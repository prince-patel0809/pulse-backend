export type CallStatus = 'ACTIVE' | 'ENDED';
export type CallEndReason = 'CALLER_ENDED' | 'INSUFFICIENT_BALANCE';
export type WalletTransactionType = 'TOPUP' | 'CALL_CHARGE';

export interface UserRecord {
  id: string;
  phone: string;
  name: string | null;
  createdAt: Date;
}

export interface OtpCodeRecord {
  id: string;
  phone: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface ListenerRecord {
  id: string;
  name: string;
  ratePerMinute: number;
  isAvailable: boolean;
  createdAt: Date;
}

export interface WalletRecord {
  userId: string;
  balance: number;
  currency: string;
  updatedAt: Date;
}

export interface WalletTransactionRecord {
  id: string;
  userId: string;
  type: WalletTransactionType;
  amount: number;
  balanceAfter: number;
  callId: string | null;
  minuteIndex: number | null;
  idempotencyKey: string | null;
  createdAt: Date;
}

export interface CallRecord {
  id: string;
  callerId: string;
  listenerId: string;
  listenerName: string;
  status: CallStatus;
  ratePerMinute: number;
  startedAt: Date;
  lastHeartbeatAt: Date;
  endedAt: Date | null;
  endReason: CallEndReason | null;
  billedMinutes: number;
  totalCharged: number;
  idempotencyKey: string | null;
}

export interface AuthenticatedUser {
  userId: string;
  phone: string;
}
