import { Pool, PoolClient } from 'pg';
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
import { checkDatabaseHealth } from '../db/pool';

function mapCallRow(row: Record<string, unknown>): CallRecord {
  return {
    id: String(row.id),
    callerId: String(row.caller_id),
    listenerId: String(row.listener_id),
    listenerName: String(row.listener_name),
    status: row.status as CallRecord['status'],
    ratePerMinute: Number(row.rate_per_minute),
    startedAt: new Date(row.started_at as string | Date),
    lastHeartbeatAt: new Date(row.last_heartbeat_at as string | Date),
    endedAt: row.ended_at ? new Date(row.ended_at as string | Date) : null,
    endReason: (row.end_reason as CallEndReason | null) ?? null,
    billedMinutes: Number(row.billed_minutes),
    totalCharged: Number(row.total_charged),
    idempotencyKey: (row.idempotency_key as string | null) ?? null,
  };
}

function mapWalletRow(row: Record<string, unknown>): WalletRecord {
  return {
    userId: String(row.user_id),
    balance: Number(row.balance),
    currency: String(row.currency),
    updatedAt: new Date(row.updated_at as string | Date),
  };
}

function mapWalletTxRow(row: Record<string, unknown>): WalletTransactionRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    type: row.type as WalletTransactionRecord['type'],
    amount: Number(row.amount),
    balanceAfter: Number(row.balance_after),
    callId: (row.call_id as string | null) ?? null,
    minuteIndex: row.minute_index !== null && row.minute_index !== undefined ? Number(row.minute_index) : null,
    idempotencyKey: (row.idempotency_key as string | null) ?? null,
    createdAt: new Date(row.created_at as string | Date),
  };
}

function mapListenerRow(row: Record<string, unknown>): ListenerRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    ratePerMinute: Number(row.rate_per_minute),
    isAvailable: Boolean(row.is_available),
    createdAt: new Date(row.created_at as string | Date),
  };
}

class PostgresTransactionContext implements TransactionContext {
  constructor(private readonly client: PoolClient) {}

  async invalidateActiveOtps(phone: string, consumedAt: Date): Promise<void> {
    await this.client.query(
      `UPDATE otp_codes
       SET consumed_at = $2
       WHERE phone = $1 AND consumed_at IS NULL`,
      [phone, consumedAt],
    );
  }

  async createOtp(input: CreateOtpInput): Promise<OtpCodeRecord> {
    const res = await this.client.query(
      `INSERT INTO otp_codes (phone, code_hash, expires_at, created_at)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [input.phone, input.codeHash, input.expiresAt, input.createdAt],
    );
    const r = res.rows[0];
    return {
      id: r.id,
      phone: r.phone,
      codeHash: r.code_hash,
      expiresAt: new Date(r.expires_at),
      attempts: Number(r.attempts),
      consumedAt: r.consumed_at ? new Date(r.consumed_at) : null,
      createdAt: new Date(r.created_at),
    };
  }

  async findLatestActiveOtp(phone: string): Promise<OtpCodeRecord | null> {
    const res = await this.client.query(
      `SELECT *
       FROM otp_codes
       WHERE phone = $1 AND consumed_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [phone],
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      phone: r.phone,
      codeHash: r.code_hash,
      expiresAt: new Date(r.expires_at),
      attempts: Number(r.attempts),
      consumedAt: r.consumed_at ? new Date(r.consumed_at) : null,
      createdAt: new Date(r.created_at),
    };
  }

  async incrementOtpAttempts(otpId: string): Promise<void> {
    await this.client.query(
      `UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1`,
      [otpId],
    );
  }

  async markOtpConsumed(otpId: string, consumedAt: Date): Promise<void> {
    await this.client.query(
      `UPDATE otp_codes SET consumed_at = $2 WHERE id = $1`,
      [otpId, consumedAt],
    );
  }

  async upsertUserByPhone(
    phone: string,
    now: Date,
  ): Promise<{ user: UserRecord; wallet: WalletRecord }> {
    const userRes = await this.client.query(
      `INSERT INTO users (phone, created_at)
       VALUES ($1, $2)
       ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone
       RETURNING *`,
      [phone, now],
    );
    const u = userRes.rows[0];

    await this.client.query(
      `INSERT INTO wallets (user_id, balance, currency, updated_at)
       VALUES ($1, 0, 'INR', $2)
       ON CONFLICT (user_id) DO NOTHING`,
      [u.id, now],
    );

    const walletRes = await this.client.query(
      `SELECT * FROM wallets WHERE user_id = $1`,
      [u.id],
    );

    return {
      user: {
        id: u.id,
        phone: u.phone,
        name: u.name ?? null,
        createdAt: new Date(u.created_at),
      },
      wallet: mapWalletRow(walletRes.rows[0]),
    };
  }

  async getWalletForUpdate(userId: string): Promise<WalletRecord | null> {
    const res = await this.client.query(
      `SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE`,
      [userId],
    );
    if (res.rowCount === 0) return null;
    return mapWalletRow(res.rows[0]);
  }

  async updateWalletBalance(
    userId: string,
    newBalance: number,
    updatedAt: Date,
  ): Promise<WalletRecord> {
    const res = await this.client.query(
      `UPDATE wallets
       SET balance = $2, updated_at = $3
       WHERE user_id = $1
       RETURNING *`,
      [userId, newBalance, updatedAt],
    );
    return mapWalletRow(res.rows[0]);
  }

  async findTopupByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): Promise<WalletTransactionRecord | null> {
    const res = await this.client.query(
      `SELECT * FROM wallet_transactions
       WHERE user_id = $1 AND type = 'TOPUP' AND idempotency_key = $2
       LIMIT 1`,
      [userId, idempotencyKey],
    );
    if (res.rowCount === 0) return null;
    return mapWalletTxRow(res.rows[0]);
  }

  async createWalletTransaction(
    input: CreateWalletTransactionInput,
  ): Promise<WalletTransactionRecord> {
    const res = await this.client.query(
      `INSERT INTO wallet_transactions
         (user_id, type, amount, balance_after, call_id, minute_index, idempotency_key, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        input.userId,
        input.type,
        input.amount,
        input.balanceAfter,
        input.callId,
        input.minuteIndex,
        input.idempotencyKey,
        input.createdAt,
      ],
    );
    return mapWalletTxRow(res.rows[0]);
  }

  async listListeners(): Promise<ListenerRecord[]> {
    const res = await this.client.query(
      `SELECT * FROM listeners WHERE is_available = TRUE ORDER BY name ASC`,
    );
    return res.rows.map(mapListenerRow);
  }

  async findListenerById(listenerId: string): Promise<ListenerRecord | null> {
    const res = await this.client.query(
      `SELECT * FROM listeners WHERE id = $1 LIMIT 1`,
      [listenerId],
    );
    if (res.rowCount === 0) return null;
    return mapListenerRow(res.rows[0]);
  }

  async findCallByIdempotencyKey(
    callerId: string,
    idempotencyKey: string,
  ): Promise<CallRecord | null> {
    const res = await this.client.query(
      `SELECT c.*, l.name AS listener_name
       FROM calls c
       JOIN listeners l ON l.id = c.listener_id
       WHERE c.caller_id = $1 AND c.idempotency_key = $2
       LIMIT 1`,
      [callerId, idempotencyKey],
    );
    if (res.rowCount === 0) return null;
    return mapCallRow(res.rows[0]);
  }

  async findActiveCallForCaller(callerId: string): Promise<CallRecord | null> {
    const res = await this.client.query(
      `SELECT c.*, l.name AS listener_name
       FROM calls c
       JOIN listeners l ON l.id = c.listener_id
       WHERE c.caller_id = $1 AND c.status = 'ACTIVE'
       LIMIT 1
       FOR UPDATE OF c`,
      [callerId],
    );
    if (res.rowCount === 0) return null;
    return mapCallRow(res.rows[0]);
  }

  async findCallByIdForUpdate(callId: string, callerId: string): Promise<CallRecord | null> {
    const res = await this.client.query(
      `SELECT c.*, l.name AS listener_name
       FROM calls c
       JOIN listeners l ON l.id = c.listener_id
       WHERE c.id = $1 AND c.caller_id = $2
       LIMIT 1
       FOR UPDATE OF c`,
      [callId, callerId],
    );
    if (res.rowCount === 0) return null;
    return mapCallRow(res.rows[0]);
  }

  async createCall(input: CreateCallInput): Promise<CallRecord> {
    const inserted = await this.client.query(
      `INSERT INTO calls
         (caller_id, listener_id, status, rate_per_minute, started_at, last_heartbeat_at, billed_minutes, total_charged, idempotency_key)
       VALUES ($1, $2, 'ACTIVE', $3, $4, $4, $5, $6, $7)
       RETURNING id`,
      [
        input.callerId,
        input.listenerId,
        input.ratePerMinute,
        input.startedAt,
        input.billedMinutes,
        input.totalCharged,
        input.idempotencyKey,
      ],
    );

    const callId = inserted.rows[0].id;
    const res = await this.client.query(
      `SELECT c.*, l.name AS listener_name
       FROM calls c
       JOIN listeners l ON l.id = c.listener_id
       WHERE c.id = $1`,
      [callId],
    );
    return mapCallRow(res.rows[0]);
  }

  async updateCallProgress(params: {
    callId: string;
    lastHeartbeatAt: Date;
    billedMinutes: number;
    totalCharged: number;
  }): Promise<CallRecord> {
    await this.client.query(
      `UPDATE calls
       SET last_heartbeat_at = $2,
           billed_minutes = $3,
           total_charged = $4
       WHERE id = $1`,
      [params.callId, params.lastHeartbeatAt, params.billedMinutes, params.totalCharged],
    );

    const res = await this.client.query(
      `SELECT c.*, l.name AS listener_name
       FROM calls c
       JOIN listeners l ON l.id = c.listener_id
       WHERE c.id = $1`,
      [params.callId],
    );
    return mapCallRow(res.rows[0]);
  }

  async endCall(params: {
    callId: string;
    endedAt: Date;
    lastHeartbeatAt: Date;
    endReason: CallEndReason;
    billedMinutes: number;
    totalCharged: number;
  }): Promise<CallRecord> {
    await this.client.query(
      `UPDATE calls
       SET status = 'ENDED',
           ended_at = $2,
           last_heartbeat_at = $3,
           end_reason = $4,
           billed_minutes = $5,
           total_charged = $6
       WHERE id = $1`,
      [
        params.callId,
        params.endedAt,
        params.lastHeartbeatAt,
        params.endReason,
        params.billedMinutes,
        params.totalCharged,
      ],
    );

    const res = await this.client.query(
      `SELECT c.*, l.name AS listener_name
       FROM calls c
       JOIN listeners l ON l.id = c.listener_id
       WHERE c.id = $1`,
      [params.callId],
    );
    return mapCallRow(res.rows[0]);
  }
}

export class PostgresDataStore implements DataStore {
  constructor(private readonly pool: Pool) {}

  async transaction<T>(fn: (tx: TransactionContext) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ctx = new PostgresTransactionContext(client);
      const result = await fn(ctx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async ping(): Promise<boolean> {
    return checkDatabaseHealth(this.pool);
  }
}
