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
