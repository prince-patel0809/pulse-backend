import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  createTestHarness,
  SEEDED_CALLER_PHONE,
  SEEDED_LISTENER_ID,
} from './helpers/test-app';

describe('Pulse End-to-End API Flow', () => {
  it('supports seeded OTP login -> 0 balance check -> ₹5 top-up -> listener lookup -> call -> end', async () => {
    const { app, clock } = createTestHarness();

    // 1. Health check
    const healthRes = await request(app).get('/health').expect(200);
    expect(healthRes.body.status).toBe('ok');

    // 2. Request OTP for seeded caller
    const otpReq = await request(app)
      .post('/auth/otp/request')
      .send({ phone: SEEDED_CALLER_PHONE })
      .expect(200);
    expect(otpReq.body.devCode).toMatch(/^\d{6}$/);

    // 3. Reject invalid OTP
    await request(app)
      .post('/auth/otp/verify')
      .send({ phone: SEEDED_CALLER_PHONE, code: '000000' })
      .expect(401);

    // 4. Verify valid OTP -> wallet starts at ₹0
    const verifyRes = await request(app)
      .post('/auth/otp/verify')
      .send({ phone: SEEDED_CALLER_PHONE, code: otpReq.body.devCode })
      .expect(200);

    const token = verifyRes.body.token as string;
    expect(verifyRes.body.wallet.balance).toBe(0);

    // 5. Cannot start call at ₹0 balance
    await request(app)
      .post('/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ listener_id: SEEDED_LISTENER_ID })
      .expect(402);

    // 6. Top up ₹5 (with idempotency key replay check)
    const topup1 = await request(app)
      .post('/wallet/topups')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'topup-demo-5')
      .send({ amount: 5 })
      .expect(201);
    expect(topup1.body.balance).toBe(5);

    const topupReplay = await request(app)
      .post('/wallet/topups')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'topup-demo-5')
      .send({ amount: 5 })
      .expect(200);
    expect(topupReplay.body.balance).toBe(5);
    expect(topupReplay.body.idempotent).toBe(true);

    // 7. Fetch wallet & seeded listener Asha
    const walletRes = await request(app)
      .get('/wallet')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(walletRes.body.balance).toBe(5);

    const listenersRes = await request(app)
      .get('/listeners')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(listenersRes.body.listeners).toHaveLength(1);
    expect(listenersRes.body.listeners[0]).toMatchObject({
      id: SEEDED_LISTENER_ID,
      name: 'Asha',
      ratePerMinute: 1,
    });

    // 8. Start call -> ₹4 remaining
    const startRes = await request(app)
      .post('/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ listener_id: SEEDED_LISTENER_ID })
      .expect(201);
    expect(startRes.body.balance).toBe(4);
    expect(startRes.body.call.listenerName).toBe('Asha');

    // 9. Heartbeat at 15s -> still ₹4
    clock.advanceSeconds(15);
    const hbRes = await request(app)
      .post(`/calls/${startRes.body.call.id}/heartbeat`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(hbRes.body.balance).toBe(4);
    expect(hbRes.body.call.elapsedSeconds).toBe(15);

    // 10. End call at 45s -> still ₹4
    clock.advanceSeconds(30);
    const endRes = await request(app)
      .post(`/calls/${startRes.body.call.id}/end`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(endRes.body.balance).toBe(4);
    expect(endRes.body.call.status).toBe('ENDED');
    expect(endRes.body.call.totalCharged).toBe(1);
  });
});
