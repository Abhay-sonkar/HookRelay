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

## Guarantees
- An accepted event (202) is committed together with its outbox row.
- Delivery is at-least-once. Receivers must deduplicate by event ID.
- Retries with full jitter and Retry-After, then dead-letter and manual replay.

## Limits
Rate limiting is per API process. No roles, no network egress firewall, no independent security review.
No ordering guarantee. Not run in production.

## Demo stack (local only)
Put ENDPOINT_ENCRYPTION_KEY (64 hex characters) in `.env`, then:

    docker compose -f docker-compose.full.yml up --build

The API key is printed by the `setup` service. See [docs/architecture.md](docs/architecture.md), [docs/api.md](docs/api.md),
[docs/development.md](docs/development.md),
[docs/demo-script.md](docs/demo-script.md), [docs/threat-model.md](docs/threat-model.md)
and [docs/benchmarks.md](docs/benchmarks.md).

## Benchmarks

Light baseline on one laptop (Windows, Docker Desktop with 8 CPUs): API and worker
in dev mode, PostgreSQL in Docker, local test receiver.
Load: 5 events/s for 30 s (k6 2.4.0, `load-tests/ingestion.js`).

| Metric | Result |
|---|---|
| Events accepted (202) | 151 / 151 |
| Delivered on first attempt | 151 / 151 |
| API latency, median / p95 | 22 ms / 61 ms |
| Accepted to delivered, p50 / p95 / p99 | 0.63 s / 0.98 s / 1.22 s |

This was not a capacity test; throughput matched the offered load.

## Fan-out bottleneck (100 events/s for 60 s)
Single Windows laptop, PostgreSQL in Docker, local receiver, worker concurrency 10.

| | Before | After |
|---|---|---|
| Fan-out wait p95 | 35-59 s | 0.49 s |

Cause: fan-out ran several queries per event, 10 events per transaction.
Fix: one set-based SQL statement handling up to 100 events.
