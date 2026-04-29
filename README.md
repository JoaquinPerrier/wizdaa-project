# Time-Off Microservice — ReadyOn Take-Home Exercise

A NestJS microservice that manages the lifecycle of employee time-off requests and maintains balance integrity against an HCM (Human Capital Management) system such as Workday or SAP.

---

## Repository Structure

```
wizdaa-exercise/
├── apps/
│   ├── time-off-service/        # Main microservice (NestJS + SQLite)
│   └── hcm-mock/                # Standalone mock HCM server (NestJS)
├── TRD.md                       # Technical Requirements Document
└── README.md
```

---

## Architecture Overview

```
Employee / Manager
       │
       ▼ REST
┌──────────────────────┐
│   time-off-service   │◄──── Webhook (push) ────┐
│   (NestJS + SQLite)  │                          │
│                      │──── real-time GET ──────►│
│                      │──── POST /hcm/time-off ─►│  HCM System
│                      │◄─── GET /hcm/batch ──────│  (mock)
└──────────────────────┘
```

### Key Design Decisions

- **Double-check defensive pattern:** Before debiting locally, the service fetches the fresh HCM balance and validates it locally. Neither check is skipped.
- **Optimistic local debit + HCM submit + rollback on failure:** Ensures local state stays consistent even when the HCM rejects or is unreachable.
- **Three sync strategies:** real-time (per request), webhook (HCM push), and batch cron (full reconciliation).
- **SQLite with TypeORM:** Zero-config, file-based, easy to reset between tests. `synchronize: true` handles migrations automatically.

---

## Prerequisites

- Node.js ≥ 18
- npm ≥ 9

---

## Getting Started

### 1. Install dependencies

```bash
# Install for the time-off service
cd apps/time-off-service
npm install

# Install for the HCM mock
cd ../hcm-mock
npm install
```

### 2. Start the HCM Mock server

```bash
cd apps/hcm-mock
npm run start:dev
# Runs on http://localhost:3001
```

### 3. Start the Time-Off Service

```bash
cd apps/time-off-service
npm run start:dev
# Runs on http://localhost:3000
```

---

## Environment Variables

### time-off-service

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port for the service |
| `HCM_BASE_URL` | `http://localhost:3001` | Base URL of the HCM server |
| `DB_PATH` | `time-off.sqlite` | SQLite database file path (use `:memory:` for tests) |
| `SYNC_CRON_INTERVAL` | (every 10 min) | Cron expression for batch sync |

### hcm-mock

| Variable | Default | Description |
|---|---|---|
| `HCM_PORT` | `3001` | HTTP port for the mock server |

---

## API Reference

### time-off-service (port 3000)

| Method | Path | Description |
|---|---|---|
| `POST` | `/time-off/requests` | Submit a time-off request |
| `GET` | `/time-off/requests/:id` | Get a request by ID |
| `PATCH` | `/time-off/requests/:id/approve` | Manager approves a request |
| `PATCH` | `/time-off/requests/:id/reject` | Manager rejects a request |
| `GET` | `/time-off/balance/:employeeId/:locationId` | Get local balance |
| `POST` | `/time-off/balance/refresh` | Force real-time sync from HCM |
| `POST` | `/time-off/sync/batch` | Trigger full batch sync |
| `POST` | `/time-off/webhook` | Receive HCM balance push webhook |

#### Example: Create a Request

```bash
curl -X POST http://localhost:3000/time-off/requests \
  -H "Content-Type: application/json" \
  -d '{"employeeId": "emp-1", "locationId": "loc-us", "days": 2}'
```

#### Example: Approve a Request

```bash
curl -X PATCH http://localhost:3000/time-off/requests/1/approve
```

### hcm-mock (port 3001)

| Method | Path | Description |
|---|---|---|
| `GET` | `/hcm/balance/:employeeId/:locationId` | Get current balance |
| `POST` | `/hcm/time-off` | Submit and debit balance |
| `GET` | `/hcm/batch` | Full corpus of all balances |
| `POST` | `/hcm/admin/set-balance` | Override a balance (test helper) |
| `POST` | `/hcm/admin/trigger-bonus` | Simulate anniversary bonus (test helper) |
| `POST` | `/hcm/admin/chaos` | Enable/disable chaos mode |
| `POST` | `/hcm/admin/reset` | Reset to seed data |

#### Seed Data (HCM Mock)

| Employee | Location | Initial Balance |
|---|---|---|
| emp-1 | loc-us | 10 days |
| emp-2 | loc-us | 5 days |
| emp-3 | loc-eu | 15 days |
| emp-1 | loc-eu | 8 days |

---

## Running Tests

### Unit Tests

```bash
cd apps/time-off-service
npm test
```

### Unit Tests with Coverage

```bash
cd apps/time-off-service
npm run test:cov
```

### E2E Tests

The E2E tests automatically spin up an embedded HCM mock server — no separate process is needed.

```bash
cd apps/time-off-service
npm run test:e2e
```

---

## Test Coverage

> **Coverage strategy:** Business logic services are covered by unit tests (98–100% statements). Controllers and modules are covered by E2E tests. The two suites together provide comprehensive regression protection.

### Unit Test Coverage (business logic only)

| File | Stmts | Branch | Funcs | Lines |
|---|---|---|---|---|
| `balance/balance.service.ts` | 100% | 100% | 100% | 100% |
| `sync/sync.service.ts` | 100% | 100% | 100% | 100% |
| `time-off/time-off.service.ts` | 98% | 75% | 100% | 98% |

### Unit Test Suite (29 tests across 3 spec files)

| File | Tests | Scenarios |
|---|---|---|
| `balance/balance.service.spec.ts` | 9 | getLocalBalance, refreshFromHcm, debitBalance, creditBalance, upsertBalance |
| `time-off/time-off.service.spec.ts` | 12 | Happy path, insufficient balance, HCM unreachable, HCM rejection rollback, approve, reject, idempotency |
| `sync/sync.service.spec.ts` | 8 | Batch success, batch partial, batch failure, realtime success/failure, webhook success/failure |

### E2E Test Suite (14 tests, 12 scenarios)

| Scenario | Description |
|---|---|
| 1 | Happy path: employee requests days, HCM accepts, balance debited |
| 2 | Insufficient balance detected locally (HCM reports low balance) |
| 3 | Balance drained externally — stale local cache, fresh HCM check catches it |
| 4 | Invalid employee/location combination rejected by HCM |
| 5 | Manager approves PENDING request → APPROVED |
| 6 | Manager rejects PENDING request → REJECTED, balance restored |
| 7 | Batch sync overwrites local balances with HCM corpus |
| 8 | Work anniversary bonus in HCM detected by next batch sync |
| 9 | Webhook from HCM updates local balance immediately |
| 10 | Double approval returns 409 Conflict (idempotency) |
| 11 | Input validation: missing fields, zero days → 400 Bad Request |
| 12 | Concurrent requests cannot together exceed available balance |

---

## Technical Requirements Document

See [TRD.md](./TRD.md) for the full engineering spec, including:

- Problem statement and challenges
- Proposed solution and data model
- Alternatives considered (Saga, 2PC, Event Sourcing)
- Trade-off analysis
- Future work (queues, retry policies, distributed locking)
