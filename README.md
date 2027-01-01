# HookRelay

A webhook delivery engine built with TypeScript, Fastify and PostgreSQL.

```mermaid
flowchart LR
  C[Client] -->|event + API key| A[API]
  A -->|event + outbox, one transaction| P[(PostgreSQL)]
  W[Worker] <-->|fan-out, lease, record| P
  W -->|signed POST| R[Receiver]
  D[Inspector UI] --> A
```

<!-- Paste your uploaded GitHub MP4 attachment URL (under 10 MB) on its own line below -->
[Demo Video (2 min)](https://your-demo-video-link-here)

## What's built
- **Transactional delivery pipeline:** Multi-tenant API with idempotent ingestion, transactional outbox, and `FOR UPDATE SKIP LOCKED` worker leases with lock tokens.
- **Signed requests & encrypted secrets:** Outbound webhooks signed with HMAC-SHA256 using per-endpoint secrets encrypted at rest with AES-256-GCM.
- **Socket-level SSRF protection:** URL validation on creation and delivery, redirects disabled, and IP checks inside the socket's DNS lookup to block DNS rebinding.
- **Verified under failure:** Covered by unit tests, PostgreSQL integration tests, and multi-process `SIGKILL` crash-recovery tests.

## Guarantees
- An accepted event (202) is committed together with its outbox row.
- Delivery is at-least-once. Receivers must deduplicate by event ID.
- Retries with full jitter and Retry-After, then dead-letter and manual replay.

## Demo stack (local only)
Intentionally run locally via Docker Compose rather than hosted as a public sandbox to avoid operating an open outbound webhook relay.

Put ENDPOINT_ENCRYPTION_KEY (64 hex characters) in `.env`, then:

    docker compose -f docker-compose.full.yml up --build

The API key is printed by the `setup` service. See [docs/architecture.md](docs/architecture.md), [docs/api.md](docs/api.md),
[docs/development.md](docs/development.md),
[docs/demo-script.md](docs/demo-script.md), [docs/threat-model.md](docs/threat-model.md)
and [docs/benchmarks.md](docs/benchmarks.md).

## Benchmarks
Single Windows laptop, PostgreSQL in Docker, local receiver, worker concurrency 10, k6 constant arrival rate (`load-tests/ingestion.js`), 60 s runs. Not a production capacity claim.

| At 100 events/s | Before | After |
|---|---|---|
| Fan-out wait p95 | 35–59 s (growing backlog) | 0.48–0.49 s |
| Delivery wait p95 | 0.8 s | 0.6–0.7 s |

Cause: fan-out ran several queries per event, 10 events per transaction.
Fix: one set-based PostgreSQL CTE handling up to 100 events.

See [docs/benchmarks.md](docs/benchmarks.md) for the full 25, 50, and 100 events/s runs.

## Limits
Rate limiting is per API process. No roles, no network egress firewall, no independent security review.
No ordering guarantee. Not run in production.
