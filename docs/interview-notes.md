# Questions to answer without reading
| Question | Look at |
|---|---|
| How is a duplicate event prevented? | src/modules/events/ingest.ts |
| Why an outbox? | same file, the transaction |
| How do two workers avoid one delivery? | src/workers/delivery.ts, claim |
| What stops a stale worker? | deliver, lock_token condition |
| When is a webhook sent twice? | tests/failure/worker.test.ts |
| Which errors are retried? | src/modules/deliveries/retry.ts |
| How is SSRF blocked? | src/modules/security/ssrf.ts |
| How are tenants isolated? | src/api/routes |
| What would you improve? | README, Limits |
