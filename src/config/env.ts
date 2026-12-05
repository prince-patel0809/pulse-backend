import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(16).default('dev-only-jwt-secret-change-me-in-prod'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  EXPOSE_DEV_OTP: z
    .enum(['true', 'false'])
    .optional()
    .transform((val) => (val === undefined ? undefined : val === 'true')),
  OTP_TTL_SECONDS: z.coerce.number().int().positive().default(300),
});

export interface EnvConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl?: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  exposeDevOtp: boolean;
  otpTtlSeconds: number;
}

export function loadEnv(overrides: Record<string, string | undefined> = {}): EnvConfig {
  const parsed = envSchema.parse({ ...process.env, ...overrides });

  if (
    parsed.NODE_ENV === 'production' &&
    parsed.JWT_SECRET === 'YNaTAQZSWF+Zr8th8EfWyQxBHXrpc1F7llRtdjQzlQ4='
  ) {
    throw new Error('JWT_SECRET must be explicitly set in production');
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    databaseUrl: parsed.DATABASE_URL,
    jwtSecret: parsed.JWT_SECRET,
    jwtExpiresIn: parsed.JWT_EXPIRES_IN,
    exposeDevOtp: parsed.EXPOSE_DEV_OTP ?? parsed.NODE_ENV !== 'production',
    otpTtlSeconds: parsed.OTP_TTL_SECONDS,
  };
}
