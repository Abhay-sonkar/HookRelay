# Decisions

## Database constraints are the concurrency boundary
"Check, then insert" in application code races: two requests can both pass the check.
Unique constraints are enforced atomically by PostgreSQL, whatever the number of processes.
Partial indexes contain only rows that still need work, so they stay small as history grows.

## Idempotent ingestion
INSERT ... ON CONFLICT DO NOTHING inside one transaction with the outbox row.
The payload hash uses canonical JSON (sorted keys) of the parsed body, not the raw bytes.
Keys currently live as long as their event. Retention is undecided.

## Delivery
At-least-once: a crash after sending but before recording causes a resend.
A lease token stops a stale worker overwriting a newer result.
Fixed 30 s retry, 5 attempts, then dead_lettered. Backoff and failure classes come later.

## Retries (replaces the fixed 30 s / 5 attempts)
Retry 408, 425, 429, 5xx, timeouts and network errors. Other 3xx and 4xx are dead-lettered.
Full jitter backoff, Retry-After honoured up to a cap, 8 attempts per run.
Replay resets run_attempts only, so attempt history and numbering continue.
Replays are only logged; there is no audit table.
