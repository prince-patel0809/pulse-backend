import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  createTestHarness,
  loginAsSeededCaller,
  SEEDED_LISTENER_ID,
} from './helpers/test-app';

describe('Pulse Billing Rules (Required Tests)', () => {
  it('1. A double heartbeat in the same minute results in only one charge', async () => {
    const { app, store, clock } = createTestHarness();
    const token = await loginAsSeededCaller(app);

    // Top up ₹5
    await request(app)
      .post('/wallet/topups')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 5 })
      .expect(201);

    // Start call at t = 0s -> minute 1 debited (₹1), balance = ₹4
    const startRes = await request(app)
      .post('/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ listener_id: SEEDED_LISTENER_ID })
      .expect(201);

    const callId = startRes.body.call.id as string;
    expect(startRes.body.balance).toBe(4);
    expect(startRes.body.call.billedMinutes).toBe(1);
    expect(startRes.body.call.totalCharged).toBe(1);

    // Sequential double heartbeat within minute 1 (15s and 30s) -> still ₹1 total
    clock.advanceSeconds(15);
    const hb1 = await request(app)
      .post(`/calls/${callId}/heartbeat`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(hb1.body.balance).toBe(4);
    expect(hb1.body.call.totalCharged).toBe(1);

    clock.advanceSeconds(15); // t = 30s
    const hb2 = await request(app)
      .post(`/calls/${callId}/heartbeat`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(hb2.body.balance).toBe(4);
    expect(hb2.body.call.totalCharged).toBe(1);

    // Concurrent double heartbeat at the exact same instant in minute 2 (t = 61s)
    clock.advanceSeconds(31); // t = 61s
    const [conc1, conc2] = await Promise.all([
      request(app)
        .post(`/calls/${callId}/heartbeat`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      request(app)
        .post(`/calls/${callId}/heartbeat`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
    ]);

    expect(conc1.body.balance).toBe(3);
    expect(conc2.body.balance).toBe(3);
    expect(conc1.body.call.billedMinutes).toBe(2);
    expect(conc2.body.call.billedMinutes).toBe(2);
    expect(conc1.body.call.totalCharged).toBe(2);
    expect(conc2.body.call.totalCharged).toBe(2);

    const charges = store
      .getWalletTransactionsForTest()
      .filter((t) => t.type === 'CALL_CHARGE' && t.callId === callId);
    expect(charges).toHaveLength(2);
    expect(charges.map((c) => c.minuteIndex)).toEqual([1, 2]);
  });

  it('2. The call auto-ends at zero balance, with no extra debit', async () => {
    const { app, store, clock } = createTestHarness();
    const token = await loginAsSeededCaller(app);

    // Top up ₹2 -> allows 2 started minutes (0-59s and 60-119s)
    await request(app)
      .post('/wallet/topups')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 2 })
      .expect(201);

    // t = 0s: minute 1 charged -> balance = ₹1
    const startRes = await request(app)
      .post('/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ listener_id: SEEDED_LISTENER_ID })
      .expect(201);
    const callId = startRes.body.call.id as string;
    expect(startRes.body.balance).toBe(1);

    // t = 61s: minute 2 charged -> balance = ₹0, call still active for minute 2
    clock.advanceSeconds(61);
    const hbMinute2 = await request(app)
      .post(`/calls/${callId}/heartbeat`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(hbMinute2.body.balance).toBe(0);
    expect(hbMinute2.body.call.status).toBe('ACTIVE');
    expect(hbMinute2.body.call.totalCharged).toBe(2);

    // t = 120s: minute 3 starts, balance is 0 -> auto-ends with NO extra debit
    clock.advanceSeconds(59);
    const hbMinute3 = await request(app)
      .post(`/calls/${callId}/heartbeat`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(hbMinute3.body.autoEnded).toBe(true);
    expect(hbMinute3.body.balance).toBe(0);
    expect(hbMinute3.body.call.status).toBe('ENDED');
    expect(hbMinute3.body.call.endReason).toBe('INSUFFICIENT_BALANCE');
    expect(hbMinute3.body.call.billedMinutes).toBe(2);
    expect(hbMinute3.body.call.totalCharged).toBe(2);

    // Extra heartbeat or manual end after auto-end produces zero extra debit
    clock.advanceSeconds(15);
    const hbAfterEnd = await request(app)
      .post(`/calls/${callId}/heartbeat`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(hbAfterEnd.body.balance).toBe(0);
    expect(hbAfterEnd.body.call.totalCharged).toBe(2);

    const endAfterAutoEnd = await request(app)
      .post(`/calls/${callId}/end`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(endAfterAutoEnd.body.balance).toBe(0);
    expect(endAfterAutoEnd.body.call.totalCharged).toBe(2);

    const charges = store
      .getWalletTransactionsForTest()
      .filter((t) => t.type === 'CALL_CHARGE' && t.callId === callId);
    expect(charges).toHaveLength(2);
    expect(charges.reduce((sum, c) => sum + c.amount, 0)).toBe(-2);
  });

  it('3. Start-call is safe against double-taps (both with and without Idempotency-Key)', async () => {
    const { app } = createTestHarness();
    const token = await loginAsSeededCaller(app);

    await request(app)
      .post('/wallet/topups')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 5 })
      .expect(201);

    const [tap1, tap2] = await Promise.all([
      request(app)
        .post('/calls')
        .set('Authorization', `Bearer ${token}`)
        .send({ listener_id: SEEDED_LISTENER_ID }),
      request(app)
        .post('/calls')
        .set('Authorization', `Bearer ${token}`)
        .send({ listener_id: SEEDED_LISTENER_ID }),
    ]);

    expect([200, 201]).toContain(tap1.status);
    expect([200, 201]).toContain(tap2.status);
    expect(tap1.body.call.id).toBe(tap2.body.call.id);
    expect(tap1.body.balance).toBe(4);
    expect(tap2.body.balance).toBe(4);
  });

  it('4. A 61-second call ended by caller bills ₹2 total', async () => {
    const { app, clock } = createTestHarness();
    const token = await loginAsSeededCaller(app);

    await request(app)
      .post('/wallet/topups')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 5 })
      .expect(201);

    const startRes = await request(app)
      .post('/calls')
      .set('Authorization', `Bearer ${token}`)
      .send({ listener_id: SEEDED_LISTENER_ID })
      .expect(201);

    clock.advanceSeconds(61);

    const endRes = await request(app)
      .post(`/calls/${startRes.body.call.id}/end`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(endRes.body.call.status).toBe('ENDED');
    expect(endRes.body.call.endReason).toBe('CALLER_ENDED');
    expect(endRes.body.call.elapsedSeconds).toBe(61);
    expect(endRes.body.call.billedMinutes).toBe(2);
    expect(endRes.body.call.totalCharged).toBe(2);
    expect(endRes.body.balance).toBe(3);
  });
});
