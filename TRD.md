# Technical Requirements Document (TRD)
## Time-Off Microservice — ReadyOn

**Version:** 1.0  
**Author:** Engineering  
**Status:** Approved for Implementation

---

## 1. Context & Problem Statement

ReadyOn provides a time-off management module that employees use to submit and track leave requests. However, the authoritative source of truth for employment data, including leave balances, is the customer's existing Human Capital Management (HCM) system (e.g., Workday, SAP SuccessFactors).

This creates a fundamental distributed systems challenge: **two systems must agree on a number that both can independently modify.**

### Why This Is Hard

- ReadyOn debits balance when a request is approved.
- The HCM can independently credit balance (work anniversaries, year-start resets, manual corrections by HR).
- Network failures between ReadyOn and HCM can leave the two systems in an inconsistent state.
- The HCM is not guaranteed to validate every request; ReadyOn must be defensively correct.
- Employees expect instant, accurate feedback. Eventual consistency is acceptable but must be bounded.

### Scope of This Document

This TRD covers the design and implementation of the **Time-Off Microservice**: the NestJS backend service that owns the lifecycle of time-off requests and maintains a locally-cached view of HCM balances.

---

## 2. Actors & User Stories

| Actor | Story |
|---|---|
| Employee | I want to see my accurate leave balance before submitting a request |
| Employee | I want instant feedback when I submit a request (approved/rejected) |
| Manager | I want to approve or reject pending requests knowing the balance is valid |
| System | I want the local balance to stay synchronized with the HCM at all times |
| HR Admin | I want to trigger a manual sync if I suspect drift |

---

## 3. Functional Requirements

### 3.1 Balance Management

- **FR-1:** The service shall maintain a local cache of leave balances per `(employeeId, locationId)` pair.
- **FR-2:** Before processing any request, the service shall fetch the current balance from the HCM real-time API to guard against drift.
- **FR-3:** The service shall run a periodic batch sync that overwrites local balances with the HCM's full corpus.
- **FR-4:** The service shall accept webhook push notifications from the HCM to update balances immediately upon external changes.

### 3.2 Time-Off Request Lifecycle

- **FR-5:** An employee may submit a request specifying `employeeId`, `locationId`, and `days`.
- **FR-6:** The service shall validate that the requested `days` does not exceed the current HCM balance (defensive check, even if HCM is expected to validate).
- **FR-7:** Upon submission, the service shall optimistically debit the local balance and submit the request to the HCM.
- **FR-8:** If the HCM rejects the request, the service shall roll back the local debit and return an error to the caller.
- **FR-9:** A manager may approve or reject a `PENDING` request.
- **FR-10:** Upon rejection, the service shall restore the debited balance.
- **FR-11:** Request statuses are: `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`.

### 3.3 Sync Strategies

| Strategy | Trigger | Latency | Use Case |
|---|---|---|---|
| Real-time check | Every request submission | ~100ms | Detect drift before debit |
| Webhook (push) | HCM pushes balance change | ~1s | Anniversary bonus, HR correction |
| Batch sync | Cron (configurable interval) | Minutes | Full reconciliation, catch missed events |
| Manual refresh | Admin API call | On-demand | Debugging, incident recovery |

---

## 4. Non-Functional Requirements

- **NFR-1 (Correctness):** Balance must never go negative as a result of this service's actions.
- **NFR-2 (Defensiveness):** The service must not rely solely on the HCM for balance validation. It must perform its own check.
- **NFR-3 (Idempotency):** Approving the same request twice must produce the same result without double-debit.
- **NFR-4 (Auditability):** Every sync operation must be logged with type, timestamp, and outcome.
- **NFR-5 (Resilience):** HCM downtime must not crash the service; failed sync attempts must be logged and retried.
- **NFR-6 (Observability):** Balance discrepancies between local state and HCM must be logged for alerting.

---

## 5. Key Challenges

### 5.1 Race Conditions
Two simultaneous requests from the same employee for the same location could both pass the balance check before either debit is committed.

**Mitigation:** Use a database-level row lock (pessimistic locking via `SELECT FOR UPDATE`) on the balance row during the debit transaction. SQLite serializes writes by default, providing natural protection; future migration to Postgres would require explicit locking.

### 5.2 Partial Failures (HCM Submit After Local Debit)
The local balance is debited optimistically. If the subsequent HCM call fails due to a network timeout:
- We cannot know if the HCM processed the request or not.
- Rolling back immediately risks double-spend if the HCM did process it.

**Mitigation:** Mark the request as `PENDING_HCM_CONFIRMATION` and schedule a retry with idempotency key. If the HCM cannot be reached after N retries, escalate to manual review. For this implementation, an idempotency key is sent with every HCM submission.

### 5.3 Balance Drift (HCM Changes Without Notification)
The HCM may credit balances without sending a webhook (e.g., bulk year-start reset via a batch job that predates the webhook integration).

**Mitigation:** Periodic batch sync reconciles the full corpus. The sync interval is configurable; shorter intervals reduce drift window at the cost of HCM API load.

### 5.4 HCM Validation Not Guaranteed
The problem statement explicitly states HCM validation is not always guaranteed. ReadyOn must not trust the HCM to catch overdrafts.

**Mitigation:** FR-6 mandates a local defensive check. The service reads the fresh HCM balance (FR-2) and performs its own comparison before debiting. Both checks must pass.

### 5.5 Invalid Dimension Combinations
HCM may return an error for `(employeeId, locationId)` pairs that do not exist in its system.

**Mitigation:** The HCM error is surfaced to the caller as a `422 Unprocessable Entity`. The local database is not mutated.

---

## 6. Proposed Solution

### 6.1 Architecture

```
┌─────────────────────────────────────────────────────────┐
│                  time-off-service (NestJS)               │
│                                                         │
│  ┌─────────────────┐  ┌──────────────┐  ┌───────────┐  │
│  │ TimeOffController│  │BalanceModule │  │ SyncModule│  │
│  └────────┬────────┘  └──────┬───────┘  └─────┬─────┘  │
│           │                  │                 │         │
│  ┌────────▼──────────────────▼─────────────────▼──────┐ │
│  │              TimeOffService / BalanceService        │ │
│  └────────────────────────┬────────────────────────────┘ │
│                           │                              │
│  ┌────────────────────────▼────────────────────────────┐ │
│  │                  SQLite (TypeORM)                   │ │
│  └─────────────────────────────────────────────────────┘ │
└─────────────────────────────┬───────────────────────────┘
                              │ HTTP
                ┌─────────────▼─────────────┐
                │       HCM System           │
                │  (mock in test/dev)        │
                └───────────────────────────┘
```

### 6.2 Data Model

```sql
-- Employees (seed data; in production, synced from HCM)
employees (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  location_id TEXT NOT NULL
)

-- Local balance cache, per employee per location
time_off_balances (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id    TEXT NOT NULL,
  location_id    TEXT NOT NULL,
  balance        REAL NOT NULL DEFAULT 0,
  last_synced_at DATETIME,
  UNIQUE (employee_id, location_id)
)

-- Request lifecycle
time_off_requests (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id    TEXT NOT NULL,
  location_id    TEXT NOT NULL,
  days           REAL NOT NULL,
  status         TEXT NOT NULL DEFAULT 'PENDING',
  idempotency_key TEXT,
  created_at     DATETIME DEFAULT CURRENT_TIMESTAMP,
  resolved_at    DATETIME
)

-- Audit log for all sync operations
sync_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  type          TEXT NOT NULL,  -- 'REALTIME' | 'BATCH' | 'WEBHOOK'
  triggered_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
  status        TEXT NOT NULL,  -- 'SUCCESS' | 'FAILURE' | 'PARTIAL'
  details       TEXT            -- JSON blob
)
```

### 6.3 Request Submission Flow

```
POST /time-off/requests
  1. Validate input (days > 0, employee/location exist)
  2. Fetch fresh balance from HCM real-time API
  3. Local defensive check: balance >= days (FR-6)
  4. BEGIN TRANSACTION
     a. Debit local balance
     b. Save request with status PENDING
  5. COMMIT
  6. Submit to HCM (with idempotency key)
  7. IF HCM error:
     a. Rollback local balance
     b. Set request CANCELLED
     c. Return 422 to caller
  8. Return 201 with request details
```

### 6.4 Batch Sync Flow

```
POST /time-off/sync/batch (or cron trigger)
  1. GET /hcm/batch → array of { employeeId, locationId, balance }
  2. FOR EACH record:
     a. UPSERT into time_off_balances
     b. Log discrepancy if |hcm_balance - local_balance| > threshold
  3. Write sync_log entry (SUCCESS / PARTIAL)
```

---

## 7. API Contract

### time-off-service

| Method | Path | Description | Success | Error |
|---|---|---|---|---|
| POST | `/time-off/requests` | Submit a request | 201 | 422, 400 |
| GET | `/time-off/requests/:id` | Get request by ID | 200 | 404 |
| GET | `/time-off/balance/:employeeId/:locationId` | Get local balance | 200 | 404 |
| POST | `/time-off/balance/refresh` | Force real-time sync for one employee | 200 | 502 |
| PATCH | `/time-off/requests/:id/approve` | Manager approves | 200 | 404, 409 |
| PATCH | `/time-off/requests/:id/reject` | Manager rejects | 200 | 404, 409 |
| POST | `/time-off/sync/batch` | Trigger full batch sync | 200 | 502 |
| POST | `/time-off/webhook` | Receive HCM balance push | 200 | 400 |

### HCM Mock (for development and testing)

| Method | Path | Description |
|---|---|---|
| GET | `/hcm/balance/:employeeId/:locationId` | Get current balance |
| POST | `/hcm/time-off` | Submit and debit balance |
| GET | `/hcm/batch` | Full corpus of all balances |
| POST | `/hcm/admin/set-balance` | Test helper: override a balance |
| POST | `/hcm/admin/trigger-bonus` | Test helper: add anniversary bonus |
| POST | `/hcm/admin/chaos` | Enable/disable chaos mode |

---

## 8. Alternatives Considered

### 8.1 Saga Pattern (Choreography)
**What it is:** Each step in the request lifecycle publishes an event; downstream services react and compensate on failure.

**Pros:** Fully decoupled; each service owns its step.

**Cons:** Requires a message broker (Kafka, RabbitMQ); significantly higher operational complexity; overkill for a two-system integration.

**Decision:** Rejected. The orchestration approach in Section 6.3 provides equivalent correctness guarantees with far less infrastructure.

### 8.2 Distributed Transactions (2PC / XA)
**What it is:** A two-phase commit coordinator ensures both ReadyOn and the HCM commit atomically.

**Pros:** Strong consistency.

**Cons:** The HCM is a third-party system and does not expose a prepare/commit protocol. 2PC is also notoriously slow and can block indefinitely if the coordinator fails.

**Decision:** Rejected. Not feasible with external HCM systems.

### 8.3 Event Sourcing
**What it is:** The balance is never stored directly; it is derived by replaying all request events.

**Pros:** Perfect audit trail; balance is always derivable.

**Cons:** Requires the HCM to also be an event source (it is not). Reconciliation with the HCM batch endpoint becomes complex.

**Decision:** Rejected for this scope. A traditional CRUD model with an explicit sync log provides sufficient auditability.

### 8.4 Pessimistic Locking on Every Balance Read
**What it is:** Lock the balance row for every read, not just writes.

**Pros:** Maximum consistency.

**Cons:** Serializes all reads, killing throughput for reporting/dashboards.

**Decision:** Rejected. Optimistic local check + HCM real-time fetch before debit provides the necessary consistency without locking reads.

---

## 9. Trade-offs

| Decision | Choice | Rationale |
|---|---|---|
| Database | SQLite | Specified by requirements; zero-config, file-based, easy to reset between tests |
| Consistency model | Eventual (bounded) | The HCM is the source of truth; local state converges via sync |
| Balance check | Double (local + HCM) | Defensive correctness per FR-6 |
| Sync trigger | Pull (cron + on-demand) | HCM push is unreliable; pull is always the fallback |
| Idempotency | Per-request key sent to HCM | Prevents double-debit on network retry |

---

## 10. Future Work

- **Queue-based retry:** Use Bull/BullMQ to retry failed HCM submissions with exponential backoff.
- **Dead-letter queue:** Requests that exceed retry limits enter a manual review queue with HR notification.
- **Distributed locking:** When scaling to multiple instances, use Redis-based locks (Redlock) to serialize balance debits.
- **Postgres migration:** Drop SQLite, add `SELECT FOR UPDATE` and advisory locks for true concurrent workloads.
- **OpenAPI spec:** Auto-generate from NestJS decorators; publish to internal API gateway.
- **Metrics:** Expose Prometheus metrics for sync lag, HCM error rate, balance drift histogram.
