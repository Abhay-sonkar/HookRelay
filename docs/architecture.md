# Architecture

```mermaid
flowchart LR
  C[Client] --> A[API]
  A -->|events + outbox_messages| P[(PostgreSQL)]
  W[Worker] <-->|fan-out, claim, record| P
  W -->|signed POST| R[Receiver]
```

## Flow
1. The API stores the event and outbox row in one transaction, then returns 202.
2. Fan-out creates one delivery per matching active endpoint.
3. A delivery slot leases a due delivery, sends it outside any transaction, and records the
   attempt only if it still holds the lease token.

## Delivery states
queued -> processing -> delivered, retry_scheduled or dead_lettered. Replay: dead_lettered -> queued.

## Guarantees and non-goals
At-least-once. No exactly-once, no ordering.

## Decisions
See [decisions.md](decisions.md): PostgreSQL as the only store, constraints as the concurrency
boundary, idempotent ingestion, lease tokens and retry rules.

## Failure behaviour
- Worker crash: the lease expires and another worker resends.
- Database down: ingestion fails and `/health/ready` returns 503. The worker keeps retrying.
- Receiver down: backoff, then dead-letter.
