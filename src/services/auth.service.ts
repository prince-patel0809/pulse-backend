import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { EnvConfig } from '../config/env';
import { DataStore } from '../repositories/interfaces';
import { Clock } from '../shared/clock';
import { UnauthorizedError } from '../shared/errors';
import { UserRecord, WalletRecord } from '../shared/types';

const MAX_OTP_ATTEMPTS = 5;

function hashOtp(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function safeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface RequestOtpResult {
  phone: string;
  expiresAt: string;
  message: string;
  devCode?: string;
}

export interface VerifyOtpResult {
  token: string;
  user: {
    id: string;
    phone: string;
    name: string | null;
  };
  wallet: {
    balance: number;
    currency: string;
  };
}

export class AuthService {
  constructor(
    private readonly store: DataStore,
    private readonly env: EnvConfig,
    private readonly clock: Clock,
  ) {}

  async requestOtp(phone: string): Promise<RequestOtpResult> {
    const code = String(crypto.randomInt(100_000, 1_000_000));
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + this.env.otpTtlSeconds * 1000);

    await this.store.transaction(async (tx) => {
      await tx.invalidateActiveOtps(phone, now);
      await tx.createOtp({
        phone,
        codeHash: hashOtp(code),
        expiresAt,
        createdAt: now,
      });
    });

    // Mock SMS delivery: log to console, and return devCode only when enabled.
    console.log(`[mock-sms] OTP for ${phone}: ${code} (expires ${expiresAt.toISOString()})`);

    return {
      phone,
      expiresAt: expiresAt.toISOString(),
      message: 'OTP generated (mock SMS)',
      ...(this.env.exposeDevOtp ? { devCode: code } : {}),
    };
  }

  async verifyOtp(phone: string, code: string): Promise<VerifyOtpResult> {
    const now = this.clock.now();
    const incomingHash = hashOtp(code);

    const { user, wallet } = await this.store.transaction<{
      user: UserRecord;
      wallet: WalletRecord;
    }>(async (tx) => {
      const otp = await tx.findLatestActiveOtp(phone);
      if (!otp) {
        throw new UnauthorizedError('No active OTP found for this phone number', 'OTP_NOT_FOUND');
      }

      if (otp.expiresAt.getTime() <= now.getTime()) {
        await tx.markOtpConsumed(otp.id, now);
        throw new UnauthorizedError('OTP has expired', 'OTP_EXPIRED');
      }

      if (otp.attempts >= MAX_OTP_ATTEMPTS) {
        await tx.markOtpConsumed(otp.id, now);
        throw new UnauthorizedError('Maximum OTP attempts exceeded', 'OTP_LOCKED');
      }

      if (!safeHexEqual(otp.codeHash, incomingHash)) {
        await tx.incrementOtpAttempts(otp.id);
        throw new UnauthorizedError('Invalid OTP code', 'INVALID_OTP');
      }

      await tx.markOtpConsumed(otp.id, now);
      return tx.upsertUserByPhone(phone, now);
    });

    const token = jwt.sign(
      { sub: user.id, phone: user.phone },
      this.env.jwtSecret,
      { expiresIn: this.env.jwtExpiresIn as jwt.SignOptions['expiresIn'] },
    );

    return {
      token,
      user: {
        id: user.id,
        phone: user.phone,
        name: user.name,
      },
      wallet: {
        balance: wallet.balance,
        currency: wallet.currency,
      },
    };
  }
}
