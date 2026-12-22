# Architecture

API -> PostgreSQL <- Worker

## Decisions
- PostgreSQL is the only state store (no Redis in V1): one transaction can cover data and queue.
- API and worker are separate processes sharing one codebase, so each can restart or scale alone.

## Delivery guarantee (target, not yet built)
At-least-once. Receivers must handle duplicates. Exactly-once is not claimed.
