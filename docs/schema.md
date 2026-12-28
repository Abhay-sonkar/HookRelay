# Schema

| Table | Holds |
|---|---|
| tenants | Owner of all other data |
| api_keys | Key prefix and SHA-256 hash, never the raw key |
| endpoints | Where a tenant wants webhooks sent |
| events | Accepted events |
| outbox_messages | Events still waiting for fan-out |
| deliveries | One event going to one endpoint |
| delivery_attempts | History of each HTTP try |

## Constraints and why
- Unique (tenant_id, idempotency_key): a retried request cannot create a second event.
- Unique outbox event_id: one outbox row per event.
- Unique (event_id, endpoint_id): running fan-out twice cannot duplicate a delivery.
- Unique (delivery_id, attempt_number): history cannot be double-written.
- Composite foreign keys with tenant_id: rows cannot link across tenants.
- Checks on status, attempts and timeout: invalid values are rejected.
- No cascade deletes: history does not disappear by accident.
