# API
All `/api` routes need `Authorization: Bearer <key>`. Lists take `limit` and `cursor`.

| Method and path | Notes |
|---|---|
| POST /api/v1/events | Needs Idempotency-Key. 202, 409, 413, 422, 429 |
| GET /api/v1/events, /events/:id | |
| POST, GET /api/v1/endpoints | Secret returned once |
| GET, PATCH /api/v1/endpoints/:id | |
| GET /api/v1/deliveries, /deliveries/:id | `status` filter on the list |
| GET /api/v1/deliveries/:id/attempts | |
| POST /api/v1/deliveries/:id/replay | Dead-lettered only |
| POST, GET /api/v1/api-keys | Key returned once |
| DELETE /api/v1/api-keys/:id | Not the key in use |
| GET /health/live, /health/ready | |
| GET /metrics | Separate metrics token |
