# Pulse Backend

A compact, production-structured Node.js + TypeScript backend for **Pulse** — a paid audio-call application where callers spend wallet credits to talk to listeners at **₹1 per started minute**, backed by **Neon PostgreSQL**.

---

## 1. What This Backend Does

Pulse is a **server-authoritative** billing and call-state service. Media is mocked (no WebRTC/audio vendor); the client displays only what the server returns.

It implements **only the necessary API surface**:

| Method & Path | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /health` | Public | Verifies server and Neon PostgreSQL connectivity |
| `POST /auth/otp/request` | Public | Generates a 6-digit mock OTP (logged + returned in `devCode` in non-prod) |
| `POST /auth/otp/verify` | Public | Verifies OTP and issues a Bearer JWT + initial wallet state |
| `GET /wallet` | Bearer | Returns the caller's current INR balance |
| `POST /wallet/topups` | Bearer | Credits the caller's wallet (supports `Idempotency-Key`) |
| `GET /listeners` | Bearer | Returns available seeded listeners (e.g., `"Asha"`) |
| `POST /calls` | Bearer | Starts a call to a listener (double-tap safe, debits minute 1 on connect) |
| `POST /calls/:id/heartbeat` | Bearer | Processes ~15s heartbeat, bills started minutes, auto-ends at ₹0 balance |
| `POST /calls/:id/end` | Bearer | Ends the call cleanly and returns final duration and charges |

---

## 2. Why It Is Designed This Way

### Why Server-Authoritative Billing & Clock?
Clients cannot be trusted with clock elapsed time or balance calculations. On every `heartbeat` or `end`, the server computes `elapsedSeconds = floor((serverNow - startedAt) / 1000)` and `startedMinute = floor(elapsedSeconds / 60) + 1`:
- `0s – 59s` → Minute `1` → **₹1**
- `60s – 119s` → Minute `2` → **₹2** (`61s` bills `₹2`)
- Two heartbeats inside the same minute (even concurrently) see `startedMinute <= billedMinutes` and incur **₹0 extra**.

### Why Debit First Minute on Connect (vs. Hold)?
When `POST /calls` succeeds, **minute 1 (₹1) is debited immediately** from the wallet:
- **Simple ledger math**: Every `CALL_CHARGE` ledger row maps 1:1 to an exact `minute_index` (`1, 2, 3, ...`), eliminating stale-hold reconciliation if a client drops offline.
- **Fair full-minute usage**: If a caller tops up ₹2, minute 1 is debited at `t = 0s` (`balance = ₹1`), minute 2 is debited at `t = 60s` (`balance = ₹0`), and the caller stays connected through the full minute 2 they paid for. When minute 3 begins (`t = 120s`) with `balance = ₹0`, the call **auto-ends (`INSUFFICIENT_BALANCE`) with zero extra debit**.

### Why Neon PostgreSQL + Row Locking + Unique Ledger Constraints?
Concurrent mobile requests (double-taps or overlapping heartbeats) are protected at **three layers**:
1. **Transactional Row Locks (`SELECT ... FOR UPDATE`)**: Every wallet/call mutation acquires locks in a fixed order (`wallets` → `calls`) to prevent race conditions and deadlocks.
2. **Database Uniqueness Guarantees**:
   - `idx_calls_one_active_per_caller`: Partial unique index (`WHERE status = 'ACTIVE'`) guarantees a caller can never have two simultaneous active calls.
   - `idx_wallet_tx_call_minute_unique`: Partial unique index on `(call_id, minute_index)` makes double-charging any minute physically impossible in Postgres.
3. **Double-Tap Safety**: `POST /calls` honors `Idempotency-Key` headers *and* idempotently returns the existing `ACTIVE` call if the caller taps Call twice for the same listener.

### Why `DataStore` Abstraction (`PostgresDataStore` + `MemoryDataStore`)?
- In production/dev, the server runs against **Neon PostgreSQL** via `pg` (`PostgresDataStore`).
- In automated tests, `MemoryDataStore` (with a serialized transaction lock queue) + `FakeClock` lets the full Express API suite run deterministically in milliseconds with zero network dependency and no `sleep(61s)`.

---

## 3. Company-Level Folder Structure

```text
pulse-backend/
├── .env.example                    # Environment variable template (Neon DATABASE_URL, JWT_SECRET)
├── .gitignore                      # Ignores node_modules, dist, .env, coverage
├── package.json                    # Scripts and dependencies
├── tsconfig.json                   # Strict TypeScript compiler configuration
├── README.md                       # Project documentation (What, Why, How-To)
├── NOTES.md                        # Architecture notes & manual fixes
├── sql/
│   ├── 001_initial_schema.sql      # Neon PostgreSQL tables, checks, and unique partial indexes
│   └── 002_seed.sql                # Idempotent seed (+910000000001 at ₹0, listener "Asha")
├── src/
│   ├── server.ts                   # Composition root: loads config, pings Neon, starts/stops HTTP server
│   ├── app.ts                      # Express app factory (security headers, JSON parser, DI wiring, error handler)
│   ├── config/
│   │   └── env.ts                  # Zod-validated environment configuration
│   ├── db/
│   │   ├── pool.ts                 # Neon PostgreSQL connection pool (SSL enabled) & health check
│   │   ├── migrate.ts              # Idempotent SQL migration runner
│   │   └── seed.ts                 # Seed runner
│   ├── shared/
│   │   ├── clock.ts                # Clock interface & SystemClock
│   │   ├── errors.ts               # Typed AppError hierarchy mapped to HTTP status codes
│   │   └── types.ts                # Domain record types
│   ├── middleware/
│   │   ├── auth.middleware.ts      # Bearer JWT verification
│   │   ├── validate.middleware.ts  # Zod body & route param validation
│   │   └── error.middleware.ts     # Centralized error responder
│   ├── repositories/
│   │   ├── interfaces.ts           # DataStore & TransactionContext contracts
│   │   ├── postgres.repository.ts  # Neon PostgreSQL transactional implementation
│   │   └── memory.repository.ts    # Serialized in-memory transactional store for tests
│   ├── services/
│   │   ├── auth.service.ts         # Mock OTP request/verify & JWT signing
│   │   ├── wallet.service.ts       # Wallet balance & atomic top-ups
│   │   ├── listener.service.ts     # Listener listing
│   │   └── call.service.ts         # Call start, heartbeat billing, auto-end, manual end
│   ├── controllers/
│   │   ├── health.controller.ts
│   │   ├── auth.controller.ts
│   │   ├── wallet.controller.ts
│   │   ├── listener.controller.ts
│   │   └── call.controller.ts
│   └── routes/
│       ├── index.ts                # Root router
│       ├── auth.routes.ts
│       ├── wallet.routes.ts
│       ├── listener.routes.ts
│       └── call.routes.ts
└── tests/
    ├── helpers/
    │   └── test-app.ts             # Supertest harness with FakeClock & seeded MemoryDataStore
    ├── billing.test.ts             # Required billing & concurrency unit/integration tests
    └── api.e2e.test.ts             # Full login -> top-up -> call -> end API flow test
```

---

## 4. How To Setup & Run

### Prerequisites
- **Node.js 20+** (tested on Node v26.14.0)
- A **Neon PostgreSQL** project ([console.neon.tech](https://console.neon.tech))

### Step 1: Install Dependencies
```bash
npm install
```

### Step 2: Configure Environment
Copy `.env.example` to `.env` and paste your Neon connection string:
```bash
cp .env.example .env
```
Edit `.env`:
```env
NODE_ENV=development
PORT=3000
DATABASE_URL=postgresql://YOUR_USER:YOUR_PASSWORD@ep-your-project.aws.neon.tech/neondb?sslmode=require
JWT_SECRET=replace-with-a-strong-random-secret-at-least-32-chars
EXPOSE_DEV_OTP=true
OTP_TTL_SECONDS=300
```

### Step 3: Migrate & Seed Neon Database
```bash
npm run db:setup
```
*(Runs `src/db/migrate.ts` to apply `sql/001_initial_schema.sql`, then `src/db/seed.ts` to apply `sql/002_seed.sql`.)*

### Step 4: Start the Server
Development mode (auto-reload):
```bash
npm run dev
```
Production build & run:
```bash
npm run build
npm start
```

---

## 5. Seeded Test Accounts & Data

Running `npm run db:seed` (or `npm run db:setup`) idempotently creates:

- **Seeded Caller**
  - Phone: `+910000000001`
  - User ID: `00000000-0000-4000-8000-000000000001`
  - Starting Wallet Balance: **₹0** (`INR`)
- **Seeded Listener**
  - Name: `Asha`
  - Listener ID: `11111111-1111-4111-8111-111111111111`
  - Rate: **₹1 / minute**

---

## 6. How To Use the API (Step-by-Step Walkthrough)

### 1. Request OTP (Mock SMS)
```bash
curl -X POST http://localhost:3000/auth/otp/request \
  -H "Content-Type: application/json" \
  -d '{"phone":"+910000000001"}'
```
Response (dev mode returns `devCode` and logs it to the server console):
```json
{
  "phone": "+910000000001",
  "expiresAt": "2026-12-05T06:30:00.000Z",
  "message": "OTP generated (mock SMS)",
  "devCode": "482910"
}
```

### 2. Verify OTP & Get Token
```bash
curl -X POST http://localhost:3000/auth/otp/verify \
  -H "Content-Type: application/json" \
  -d '{"phone":"+910000000001","code":"482910"}'
```
Response includes `token` (use as `Authorization: Bearer <token>`) and initial `wallet.balance: 0`.

### 3. Check Wallet Balance
```bash
curl http://localhost:3000/wallet \
  -H "Authorization: Bearer <TOKEN>"
```

### 4. Top Up Wallet (Example: ₹5)
```bash
curl -X POST http://localhost:3000/wallet/topups \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: topup-1" \
  -d '{"amount":5}'
```
Response:
```json
{
  "balance": 5,
  "currency": "INR",
  "idempotent": false,
  "transaction": {
    "id": "...",
    "type": "TOPUP",
    "amount": 5,
    "balanceAfter": 5,
    "createdAt": "..."
  }
}
```

### 5. Get Seeded Listener (`Asha`)
```bash
curl http://localhost:3000/listeners \
  -H "Authorization: Bearer <TOKEN>"
```

### 6. Start a Call
```bash
curl -X POST http://localhost:3000/calls \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: call-tap-1" \
  -d '{"listener_id":"11111111-1111-4111-8111-111111111111"}'
```
Debits minute 1 (`₹1`) immediately -> `balance: 4`.

### 7. Send Heartbeat (~every 15s while connected)
```bash
curl -X POST http://localhost:3000/calls/<CALL_ID>/heartbeat \
  -H "Authorization: Bearer <TOKEN>"
```
Returns updated `call.elapsedSeconds`, `call.totalCharged`, `call.status` (`ACTIVE` or `ENDED`), and `balance`.

### 8. End Call
```bash
curl -X POST http://localhost:3000/calls/<CALL_ID>/end \
  -H "Authorization: Bearer <TOKEN>"
```

---

## 7. How To Run Tests & Checks

```bash
# Run the Vitest suite (billing rules, concurrency, auto-end at zero, full E2E flow)
npm test

# TypeScript static typecheck
npm run typecheck

# Compile production build to dist/
npm run build
```
