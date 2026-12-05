# Engineering Notes — Pulse Backend

## Key Design Decisions

1. **Debit First Minute on Connect (vs. Hold)**
   - Chose immediate debit of minute 1 (`₹1`) inside the `POST /calls` database transaction rather than placing a temporary hold.
   - This keeps `wallets.balance` and `wallet_transactions` strictly append-only and consistent at every point in time without needing background hold-expiry sweeps if a client crashes.
   - When a caller runs out of balance (`balance = 0`), they finish the minute they already paid for; as soon as the next minute begins (`startedMinute > billedMinutes`) and `balance < ratePerMinute`, the server transitions the call to `ENDED` (`endReason = 'INSUFFICIENT_BALANCE'`) with zero extra debit.

2. **Database-Enforced Invariants in Neon PostgreSQL**
   - Consistent lock ordering (`wallets` row `FOR UPDATE`, then `calls` row `FOR UPDATE`) prevents deadlocks across `startCall`, `heartbeat`, and `endCall`.
   - Partial unique index `idx_calls_one_active_per_caller` prevents concurrent double-tap call creation at the SQL level.
   - Partial unique index `idx_wallet_tx_call_minute_unique` on `(call_id, minute_index)` guarantees each started minute can never be billed twice.

3. **Double-Tap Safety**
   - `POST /calls` supports an `Idempotency-Key` header *and* detects an already-`ACTIVE` call to the same `listener_id`, returning the active call idempotently instead of failing or charging twice.

4. **Repository + Clock Abstraction for Fast, Deterministic Testing**
   - `DataStore` abstracts Neon (`PostgresDataStore`) from a serialized-mutex `MemoryDataStore`, and `Clock` abstracts `new Date()` so tests simulate `61s` and `120s` boundaries instantaneously without `sleep()`.

## One Issue Caught & Fixed During Implementation

- **Express TypeScript Definitions Version Mismatch**: The initial `package.json` paired `"express": "^4.21.2"` with `"@types/express": "^5.0.0"`, which introduces Express v5 type signatures incompatible with Express 4 middleware/handlers. Caught and pinned `"@types/express": "^4.17.21"` before installation so `tsc --noEmit` stays strictly typed against Express 4.
