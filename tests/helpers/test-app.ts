import request from 'supertest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/config/env';
import {
  MemoryDataStore,
  SEEDED_CALLER_PHONE,
  SEEDED_LISTENER_ID,
} from '../../src/repositories/memory.repository';
import { Clock } from '../../src/shared/clock';

export { SEEDED_CALLER_PHONE, SEEDED_LISTENER_ID };

export class FakeClock implements Clock {
  private current: Date;

  constructor(initial = new Date('2026-12-05T10:00:00.000Z')) {
    this.current = new Date(initial.getTime());
  }

  now(): Date {
    return new Date(this.current.getTime());
  }

  advanceSeconds(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

export function createTestHarness() {
  const clock = new FakeClock();
  const store = new MemoryDataStore();
  const env = loadEnv({
    NODE_ENV: 'test',
    JWT_SECRET: 'test-jwt-secret-must-be-at-least-32-chars',
    EXPOSE_DEV_OTP: 'true',
  });
  const app = createApp({ store, env, clock });

  return { app, store, clock, SEEDED_CALLER_PHONE, SEEDED_LISTENER_ID };
}

export async function loginAsSeededCaller(app: ReturnType<typeof createApp>): Promise<string> {
  const reqRes = await request(app)
    .post('/auth/otp/request')
    .send({ phone: SEEDED_CALLER_PHONE })
    .expect(200);

  const verifyRes = await request(app)
    .post('/auth/otp/verify')
    .send({ phone: SEEDED_CALLER_PHONE, code: reqRes.body.devCode })
    .expect(200);

  return verifyRes.body.token as string;
}
