This file is a merged representation of a subset of the codebase, containing files not matching ignore patterns, combined into a single document by Repomix.

# File Summary

## Purpose
This file contains a packed representation of a subset of the repository's contents that is considered the most important context.
It is designed to be easily consumable by AI systems for analysis, code review,
or other automated processes.

## File Format
The content is organized as follows:
1. This summary section
2. Repository information
3. Directory structure
4. Repository files (if enabled)
5. Multiple file entries, each consisting of:
  a. A header with the file path (## File: path/to/file)
  b. The full contents of the file in a code block

## Usage Guidelines
- This file should be treated as read-only. Any changes should be made to the
  original repository files, not this packed version.
- When processing this file, use the file path to distinguish
  between different files in the repository.
- Be aware that this file may contain sensitive information. Handle it with
  the same level of security as you would the original repository.

## Notes
- Some files may have been excluded based on .gitignore rules and Repomix's configuration
- Binary files are not included in this packed representation. Please refer to the Repository Structure section for a complete list of file paths, including binary files
- Files matching these patterns are excluded: **/package-lock.json, **/pnpm-lock.yaml, dashboard/**
- Files matching patterns in .gitignore are excluded
- Files matching default ignore patterns are excluded
- Files are sorted by Git change count (files with more changes are at the bottom)

# Directory Structure
````
.github/
  workflows/
    ci.yml
docs/
  api.md
  architecture.md
  benchmarks.md
  decisions.md
  demo-script.md
  development.md
  failure-tests.md
  interview-notes.md
  resume.md
  schema.md
  threat-model.md
examples/
  event.json
load-tests/
  failure-storm.js
  ingestion.js
  queries.sql
src/
  api/
    routes/
      api-keys.ts
      deliveries.ts
      endpoints.ts
      events.ts
      health.ts
      metrics.ts
    app.ts
    rate-limit.ts
    server.ts
  config/
    env.ts
  db/
    migrations/
      meta/
        _journal.json
        0000_snapshot.json
        0001_snapshot.json
      0000_pink_lionheart.sql
      0001_brief_hellfire_club.sql
    client.ts
    migrate.ts
    schema.ts
    seed-demo.ts
    seed-endpoint.ts
    seed.ts
  modules/
    deliveries/
      retry.ts
    events/
      ingest.ts
    security/
      crypto.ts
      http-client.ts
      ssrf.ts
    tenants/
      api-keys.ts
      auth.ts
      require-tenant.ts
  workers/
    delivery.ts
    fanout.ts
  worker.ts
test-receiver/
  receiver.ts
  start.ts
tests/
  failure/
    worker.test.ts
  integration/
    constraints.test.ts
    db-url.ts
    deliveries-api.test.ts
    delivery.test.ts
    events-api.test.ts
    ingest.test.ts
    metrics.test.ts
    security.test.ts
    setup.ts
  unit/
    crypto.test.ts
    env.test.ts
    health.test.ts
    rate-limit.test.ts
    retry.test.ts
    ssrf.test.ts
.dockerignore
.env.example
.gitattributes
.gitignore
.nvmrc
docker-compose.full.yml
docker-compose.yml
Dockerfile
drizzle.config.ts
eslint.config.js
package.json
README.md
tsconfig.json
vitest.failure.config.ts
vitest.integration.config.ts
````

# Files

## File: docs/api.md
````markdown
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
````

## File: src/api/rate-limit.ts
````typescript
// Fixed one-minute window per tenant, held in this process's memory
export function createRateLimiter(perMinute: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; used: number }>();
  // Returns 0 if allowed, otherwise the seconds to wait
  return (tenantId: string): number => {
    const time = now();
    let window = windows.get(tenantId);
    if (!window || time - window.start >= 60_000) {
      window = { start: time, used: 0 };
      windows.set(tenantId, window);
    }
    if (window.used >= perMinute) return Math.ceil((window.start + 60_000 - time) / 1000);
    window.used++;
    return 0;
  };
}
````

## File: tests/integration/events-api.test.ts
````typescript
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import * as s from '../../src/db/schema.js';
import { generateApiKey } from '../../src/modules/tenants/api-keys.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const app = buildApp(async () => 1, {}, db, undefined, undefined, 3);
afterAll(async () => {
  await app.close();
  await pool.end();
});

async function makeTenant() {
  const { rawKey, ...stored } = generateApiKey();
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  await db.insert(s.apiKeys).values({ ...stored, tenantId: tenant!.id });
  const headers = { authorization: `Bearer ${rawKey}` };
  return {
    get: (url: string) => app.inject({ url: `/api/v1/events${url}`, headers }),
    send: (idem: string) => app.inject({
      method: 'POST', url: '/api/v1/events', payload: { type: 'a', data: { n: 1 } },
      headers: { ...headers, 'idempotency-key': idem },
    }),
  };
}

it('lists and reads only the caller’s events', async () => {
  const a = await makeTenant();
  const b = await makeTenant();
  const ids = [(await a.send('1')).json().id, (await a.send('2')).json().id];
  const first = (await a.get('?limit=1')).json();
  const second = (await a.get(`?limit=1&cursor=${first.nextCursor}`)).json();
  expect([first.items[0].id, second.items[0].id].sort()).toEqual(ids.sort());
  expect(second.nextCursor).toBeNull();
  expect((await a.get(`/${ids[0]}`)).json().data).toEqual({ n: 1 });
  expect((await b.get(`/${ids[0]}`)).statusCode).toBe(404);
  expect((await b.get('')).json().items).toEqual([]);
});

it('limits each tenant separately with 429 and Retry-After', async () => {
  const a = await makeTenant();
  const b = await makeTenant();
  for (const n of ['1', '2', '3']) expect((await a.send(n)).statusCode).toBe(202);
  const blocked = await a.send('4');
  expect(blocked.statusCode).toBe(429);
  expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  expect((await b.send('1')).statusCode).toBe(202);
});
````

## File: tests/unit/rate-limit.test.ts
````typescript
import { expect, it } from 'vitest';
import { createRateLimiter } from '../../src/api/rate-limit.js';

it('allows again after the window ends', () => {
  let time = 0;
  const take = createRateLimiter(1, () => time);
  expect(take('a')).toBe(0);
  expect(take('a')).toBe(60);
  time = 60_000;
  expect(take('a')).toBe(0);
});
````

## File: eslint.config.js
````javascript
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'dashboard/**', 'load-tests/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
````

## File: .github/workflows/ci.yml
````yaml
name: CI
on:
  push: { branches: [main] }
  pull_request:

jobs:
  backend:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:17-alpine
        env:
          POSTGRES_USER: hookrelay
          POSTGRES_PASSWORD: hookrelay
          POSTGRES_DB: hookrelay
        ports: ["5433:5432"]
        options: --health-cmd "pg_isready -U hookrelay" --health-interval 3s --health-retries 10
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm run build
      - run: npm run db:migrate
        env:
          DATABASE_URL: postgres://hookrelay:hookrelay@localhost:5433/hookrelay
      - run: npm test
      - run: npm run test:integration
      - run: npm run test:failure

  dashboard:
    runs-on: ubuntu-latest
    defaults:
      run: { working-directory: dashboard }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version-file: .nvmrc }
      - run: npm ci
      - run: npm run build
````

## File: docs/architecture.md
````markdown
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
````

## File: docs/benchmarks.md
````markdown
# Benchmarks
Only numbers measured on my machine. Comparisons between my runs, not capacity claims.

## Environment
CPU / RAM / OS:
Node / PostgreSQL / k6 versions:
Commit SHA:
Payload size:

## Slow receiver (3 s), 5 events/s for 30 s
| DELIVERY_CONCURRENCY | Delivered per second | p95 end-to-end (s) | API p95 (ms) |
|---|---|---|---|
| 1 | | | |
| 10 | | | |

## Failure storm (receiver fails for 30 s)
| Events | Delivered | Dead-lettered | Max attempts seen |
|---|---|---|---|
| | | | |

## What I found
````

## File: docs/demo-script.md
````markdown
# 3-minute demo
- 0:00 Problem: webhooks get lost when receivers fail. Show the diagram.
- 0:30 Start with RECEIVER_MODE=500. Send one event; show 202.
- 1:00 Dashboard: retry_scheduled, attempts growing with longer average waits.
- 1:30 Restart the receiver with 200. Show the delivery succeed with history kept.
- 2:10 Receiver logs: signatureValid=true. Explain HMAC in one sentence.
- 2:30 State at-least-once and one limitation.
````

## File: docs/development.md
````markdown
# Development
    npm ci
    copy .env.example .env       # then set ENDPOINT_ENCRYPTION_KEY
    docker compose up -d postgres
    npm run db:migrate
    npm run db:seed              # prints an API key once
    npm run db:seed:endpoint     # prints a signing secret once
    npm run dev:api
    npm run dev:worker
    npm run receiver -- SECRET 200

Dashboard: `cd dashboard`, `npm ci`, `npm run dev`, open http://localhost:5173

Checks: `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run test:failure`
````

## File: docs/failure-tests.md
````markdown
# Failure tests (npm run test:failure)
- Worker killed mid-request: lease expires, another worker resends. The receiver gets a duplicate.
- Two workers, 50 events, no failures: 50 requests, no duplicates.
- SIGTERM mid-request: request finishes, exit code 0. Skipped on Windows.
````

## File: docs/interview-notes.md
````markdown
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
````

## File: docs/resume.md
````markdown
# Resume bullet (claim only what you can explain)
Built HookRelay, a multi-tenant webhook delivery engine (TypeScript, Fastify, PostgreSQL) with a
transactional outbox, lease-based workers (SKIP LOCKED), HMAC signing, SSRF protection and
process-kill failure tests.

Add a performance number only after recording it in docs/benchmarks.md.
If you used AI help to write code, say so honestly when asked.
````

## File: docs/schema.md
````markdown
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
````

## File: docs/threat-model.md
````markdown
# Threat model: SSRF and tenant isolation

## Covered
- URL checks at creation and at every attempt (https, port, IP literals, internal names).
- Every resolved address is checked by the socket's own DNS lookup, which stops DNS rebinding.
- Redirects are not followed.
- Every id-based query filters by the tenant taken from the API key.

## Gaps
- No network egress firewall; these are application checks only.
- IP range list is best effort and not independently reviewed.
- A public proxy or service that forwards to internal hosts is not detected.
- Only event ingestion is rate limited, in process memory. All API keys of a tenant have full rights.
- ALLOW_PRIVATE_DESTINATIONS=true disables the guard (refused when NODE_ENV=production).
````

## File: examples/event.json
````json
{ "type": "order.paid", "data": { "orderId": "123", "amount": 499 } }
````

## File: load-tests/failure-storm.js
````javascript
// Start the receiver in "recover" mode first: it fails for 30 s, then succeeds.
import publish from './ingestion.js';

export const options = {
  scenarios: {
    storm: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 5),
      timeUnit: '1s',
      duration: __ENV.DURATION || '60s',
      preAllocatedVUs: 20,
      maxVUs: 200,
    },
  },
};

export default publish;
````

## File: load-tests/ingestion.js
````javascript
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  scenarios: {
    publish: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 5),
      timeUnit: '1s',
      duration: __ENV.DURATION || '30s',
      preAllocatedVUs: 20,
      maxVUs: 200,
    },
  },
};

export default function () {
  const res = http.post(
    `${__ENV.BASE_URL || 'http://localhost:3000'}/api/v1/events`,
    JSON.stringify({ type: 'load.test', data: { n: __ITER } }),
    {
      headers: {
        Authorization: `Bearer ${__ENV.API_KEY}`,
        'Idempotency-Key': `${Date.now()}-${__VU}-${__ITER}`,
        'Content-Type': 'application/json',
      },
    },
  );
  check(res, { 'accepted (202)': (r) => r.status === 202 });
}
````

## File: load-tests/queries.sql
````sql
\echo 'Backlog by status'
SELECT status, count(*) FROM deliveries GROUP BY status;

\echo 'Delivery throughput (successes per second)'
SELECT count(*) AS delivered,
       round((count(*) / nullif(extract(epoch FROM max(finished_at) - min(started_at)), 0))::numeric, 2) AS per_second
FROM delivery_attempts WHERE outcome = 'success';

\echo 'End-to-end latency in seconds: accepted to delivered'
SELECT percentile_cont(ARRAY[0.5, 0.95, 0.99]) WITHIN GROUP
       (ORDER BY extract(epoch FROM a.finished_at - e.received_at)) AS p50_p95_p99
FROM delivery_attempts a
JOIN deliveries d ON d.id = a.delivery_id
JOIN events e ON e.id = d.event_id
WHERE a.outcome = 'success';

\echo 'Attempts needed per delivery'
SELECT attempts_count, count(*) FROM deliveries GROUP BY 1 ORDER BY 1;

\echo 'Plan of the claim query (locks are rolled back)'
BEGIN;
EXPLAIN ANALYZE
SELECT * FROM deliveries
WHERE (status IN ('queued','retry_scheduled') AND next_attempt_at <= now())
   OR (status = 'processing' AND locked_until < now())
ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED;
ROLLBACK;
````

## File: src/api/routes/api-keys.ts
````typescript
import { and, desc, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { apiKeys } from '../../db/schema.js';
import { generateApiKey } from '../../modules/tenants/api-keys.js';
import { tenantAuth } from '../../modules/tenants/require-tenant.js';

const params = z.object({ id: z.uuid() });
const visible = {
  id: apiKeys.id, keyPrefix: apiKeys.keyPrefix,
  createdAt: apiKeys.createdAt, revokedAt: apiKeys.revokedAt,
};

export function apiKeyRoutes(app: FastifyInstance, db: NodePgDatabase) {
  const { onRequest, tenantOf, keyIdOf } = tenantAuth(db);

  app.post('/api/v1/api-keys', { onRequest }, async (request, reply) => {
    const { rawKey, ...stored } = generateApiKey();
    const [row] = await db.insert(apiKeys)
      .values({ ...stored, tenantId: tenantOf(request) }).returning(visible);
    return reply.code(201).send({ ...row, key: rawKey });
  });

  app.get('/api/v1/api-keys', { onRequest }, async (request) => ({
    items: await db.select(visible).from(apiKeys)
      .where(eq(apiKeys.tenantId, tenantOf(request)))
      .orderBy(desc(apiKeys.createdAt)),
  }));

  app.delete('/api/v1/api-keys/:id', { onRequest }, async (request, reply) => {
    const p = params.safeParse(request.params);
    if (!p.success) return reply.code(404).send({ error: 'not_found' });
    if (p.data.id === keyIdOf(request)) return reply.code(409).send({ error: 'key_in_use' });
    const [row] = await db.update(apiKeys).set({ revokedAt: sql`now()` })
      .where(and(eq(apiKeys.id, p.data.id), eq(apiKeys.tenantId, tenantOf(request))))
      .returning({ id: apiKeys.id });
    if (!row) return reply.code(404).send({ error: 'not_found' });
    request.log.info({ apiKeyId: row.id }, 'api key revoked');
    return reply.code(204).send();
  });
}
````

## File: src/api/routes/endpoints.ts
````typescript
import { randomBytes } from 'node:crypto';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { endpoints, tenants } from '../../db/schema.js';
import { encryptSecret } from '../../modules/security/crypto.js';
import { checkUrl } from '../../modules/security/ssrf.js';
import { tenantAuth } from '../../modules/tenants/require-tenant.js';

export type EndpointConfig = { encryptionKey: string; allowPrivate: boolean; maxEndpoints: number };

const fields = {
  url: z.string().max(2000),
  eventTypes: z.array(z.string().min(1).max(100)).max(50),
  timeoutMs: z.number().int().min(100).max(30_000),
};
const createBody = z.strictObject({
  url: fields.url,
  eventTypes: fields.eventTypes.default([]),
  timeoutMs: fields.timeoutMs.default(10_000),
});
const patchBody = z.strictObject({
  ...fields, status: z.enum(['active', 'paused']),
}).partial().refine((b) => Object.keys(b).length > 0, 'nothing to change');
const params = z.object({ id: z.uuid() });

// An explicit list, so the secret can never be returned by a read
const visible = {
  id: endpoints.id, url: endpoints.url, status: endpoints.status,
  eventTypes: endpoints.eventTypes, timeoutMs: endpoints.timeoutMs, createdAt: endpoints.createdAt,
};

export function endpointRoutes(app: FastifyInstance, db: NodePgDatabase, config: EndpointConfig) {
  const { onRequest, tenantOf } = tenantAuth(db);
  const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'not_found' });
  const unsafe = (reply: FastifyReply, reason: string) =>
    reply.code(422).send({ error: 'unsafe_url', reason });

  app.post('/api/v1/endpoints', { onRequest }, async (request, reply) => {
    const body = createBody.safeParse(request.body);
    if (!body.success) return reply.code(422).send({ error: 'invalid_body' });
    const problem = checkUrl(body.data.url, config.allowPrivate);
    if (problem) return unsafe(reply, problem);

    const tenantId = tenantOf(request);
    const secret = `whsec_${randomBytes(32).toString('hex')}`;
    const created = await db.transaction(async (tx) => {
      // Lock the tenant row so parallel requests cannot pass the limit together
      await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, tenantId))
        .for('no key update');
      const [total] = await tx.select({ n: count() }).from(endpoints)
        .where(eq(endpoints.tenantId, tenantId));
      if (total!.n >= config.maxEndpoints) return null;
      const [row] = await tx.insert(endpoints).values({
        ...body.data, tenantId, encryptedSecret: encryptSecret(secret, config.encryptionKey),
      }).returning(visible);
      return row!;
    });
    if (!created) return reply.code(409).send({ error: 'endpoint_limit_reached' });
    return reply.code(201).send({ ...created, secret });
  });

  app.get('/api/v1/endpoints', { onRequest }, async (request) => ({
    items: await db.select(visible).from(endpoints)
      .where(eq(endpoints.tenantId, tenantOf(request)))
      .orderBy(desc(endpoints.createdAt)),
  }));

  app.get('/api/v1/endpoints/:id', { onRequest }, async (request, reply) => {
    const p = params.safeParse(request.params);
    if (!p.success) return notFound(reply);
    const [row] = await db.select(visible).from(endpoints)
      .where(and(eq(endpoints.id, p.data.id), eq(endpoints.tenantId, tenantOf(request))));
    return row ?? notFound(reply);
  });

  app.patch('/api/v1/endpoints/:id', { onRequest }, async (request, reply) => {
    const p = params.safeParse(request.params);
    if (!p.success) return notFound(reply);
    const body = patchBody.safeParse(request.body);
    if (!body.success) return reply.code(422).send({ error: 'invalid_body' });
    const problem = body.data.url ? checkUrl(body.data.url, config.allowPrivate) : null;
    if (problem) return unsafe(reply, problem);
    const [row] = await db.update(endpoints).set({ ...body.data, updatedAt: sql`now()` })
      .where(and(eq(endpoints.id, p.data.id), eq(endpoints.tenantId, tenantOf(request))))
      .returning(visible);
    return row ?? notFound(reply);
  });
}
````

## File: src/api/routes/health.ts
````typescript
import type { FastifyInstance } from 'fastify';

export type DbCheck = () => Promise<unknown>;

export function healthRoutes(app: FastifyInstance, checkDb: DbCheck) {
  // Liveness: is the process able to answer? Never touches dependencies.
  app.get('/health/live', async () => ({ status: 'ok' }));

  // Readiness: can this instance do real work right now?
  app.get('/health/ready', async (request, reply) => {
    try {
      await checkDb();
      return { status: 'ready' };
    } catch (err) {
      request.log.error({ err }, 'readiness check failed');
      return reply.code(503).send({ status: 'not_ready' });
    }
  });
}
````

## File: src/api/routes/metrics.ts
````typescript
import { timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyInstance } from 'fastify';

export function metricsRoutes(app: FastifyInstance, db: NodePgDatabase, token: string) {
  const expected = Buffer.from(`Bearer ${token}`);

  app.get('/metrics', async (request, reply) => {
    const given = Buffer.from(request.headers.authorization ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const { rows } = await db.execute(sql`SELECT
      (SELECT count(*)::int FROM events) AS "eventsAccepted",
      (SELECT coalesce(extract(epoch FROM now() - min(created_at)), 0)::float
         FROM outbox_messages WHERE published_at IS NULL) AS "oldestUnpublishedSeconds",
      (SELECT count(*)::int FROM deliveries
         WHERE status IN ('queued','retry_scheduled') AND next_attempt_at <= now()) AS "deliveriesDue",
      (SELECT count(*)::int FROM deliveries WHERE status = 'dead_lettered') AS "deadLettered",
      (SELECT coalesce(json_object_agg(outcome, n), '{}') FROM
         (SELECT outcome, count(*) AS n FROM delivery_attempts GROUP BY outcome) t) AS "attemptsByOutcome"`);
    return rows[0];
  });
}
````

## File: src/db/migrations/meta/0000_snapshot.json
````json
{
  "id": "f09d0f14-96d9-469f-9ae1-7937cba715d0",
  "prevId": "00000000-0000-0000-0000-000000000000",
  "version": "7",
  "dialect": "postgresql",
  "tables": {
    "public.api_keys": {
      "name": "api_keys",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "key_prefix": {
          "name": "key_prefix",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "key_hash": {
          "name": "key_hash",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "last_used_at": {
          "name": "last_used_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        },
        "revoked_at": {
          "name": "revoked_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {
        "api_keys_prefix_idx": {
          "name": "api_keys_prefix_idx",
          "columns": [
            {
              "expression": "key_prefix",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "api_keys_tenant_id_tenants_id_fk": {
          "name": "api_keys_tenant_id_tenants_id_fk",
          "tableFrom": "api_keys",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {},
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    },
    "public.deliveries": {
      "name": "deliveries",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "event_id": {
          "name": "event_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "endpoint_id": {
          "name": "endpoint_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "status": {
          "name": "status",
          "type": "text",
          "primaryKey": false,
          "notNull": true,
          "default": "'queued'"
        },
        "next_attempt_at": {
          "name": "next_attempt_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        },
        "attempts_count": {
          "name": "attempts_count",
          "type": "integer",
          "primaryKey": false,
          "notNull": true,
          "default": 0
        },
        "locked_until": {
          "name": "locked_until",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        },
        "lock_token": {
          "name": "lock_token",
          "type": "uuid",
          "primaryKey": false,
          "notNull": false
        },
        "endpoint_url": {
          "name": "endpoint_url",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "timeout_ms": {
          "name": "timeout_ms",
          "type": "integer",
          "primaryKey": false,
          "notNull": true
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        },
        "updated_at": {
          "name": "updated_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {
        "deliveries_event_endpoint_uq": {
          "name": "deliveries_event_endpoint_uq",
          "columns": [
            {
              "expression": "event_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "endpoint_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": true,
          "concurrently": false,
          "method": "btree",
          "with": {}
        },
        "deliveries_due_idx": {
          "name": "deliveries_due_idx",
          "columns": [
            {
              "expression": "next_attempt_at",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "where": "\"deliveries\".\"status\" IN ('queued','retry_scheduled')",
          "concurrently": false,
          "method": "btree",
          "with": {}
        },
        "deliveries_lease_idx": {
          "name": "deliveries_lease_idx",
          "columns": [
            {
              "expression": "locked_until",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "where": "\"deliveries\".\"status\" = 'processing'",
          "concurrently": false,
          "method": "btree",
          "with": {}
        },
        "deliveries_tenant_created_idx": {
          "name": "deliveries_tenant_created_idx",
          "columns": [
            {
              "expression": "tenant_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "created_at",
              "isExpression": false,
              "asc": false,
              "nulls": "last"
            },
            {
              "expression": "id",
              "isExpression": false,
              "asc": false,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "deliveries_tenant_id_tenants_id_fk": {
          "name": "deliveries_tenant_id_tenants_id_fk",
          "tableFrom": "deliveries",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        },
        "deliveries_event_same_tenant_fk": {
          "name": "deliveries_event_same_tenant_fk",
          "tableFrom": "deliveries",
          "tableTo": "events",
          "columnsFrom": [
            "tenant_id",
            "event_id"
          ],
          "columnsTo": [
            "tenant_id",
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        },
        "deliveries_endpoint_same_tenant_fk": {
          "name": "deliveries_endpoint_same_tenant_fk",
          "tableFrom": "deliveries",
          "tableTo": "endpoints",
          "columnsFrom": [
            "tenant_id",
            "endpoint_id"
          ],
          "columnsTo": [
            "tenant_id",
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {},
      "policies": {},
      "checkConstraints": {
        "deliveries_attempts_nonneg": {
          "name": "deliveries_attempts_nonneg",
          "value": "\"deliveries\".\"attempts_count\" >= 0"
        },
        "deliveries_status_valid": {
          "name": "deliveries_status_valid",
          "value": "\"deliveries\".\"status\" IN\n    ('queued','processing','retry_scheduled','delivered','dead_lettered','cancelled')"
        }
      },
      "isRLSEnabled": false
    },
    "public.delivery_attempts": {
      "name": "delivery_attempts",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "delivery_id": {
          "name": "delivery_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "attempt_number": {
          "name": "attempt_number",
          "type": "integer",
          "primaryKey": false,
          "notNull": true
        },
        "started_at": {
          "name": "started_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true
        },
        "finished_at": {
          "name": "finished_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        },
        "status_code": {
          "name": "status_code",
          "type": "integer",
          "primaryKey": false,
          "notNull": false
        },
        "error_code": {
          "name": "error_code",
          "type": "text",
          "primaryKey": false,
          "notNull": false
        },
        "response_excerpt": {
          "name": "response_excerpt",
          "type": "text",
          "primaryKey": false,
          "notNull": false
        },
        "duration_ms": {
          "name": "duration_ms",
          "type": "integer",
          "primaryKey": false,
          "notNull": false
        },
        "outcome": {
          "name": "outcome",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        }
      },
      "indexes": {
        "attempts_delivery_num_uq": {
          "name": "attempts_delivery_num_uq",
          "columns": [
            {
              "expression": "delivery_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "attempt_number",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": true,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "delivery_attempts_delivery_id_deliveries_id_fk": {
          "name": "delivery_attempts_delivery_id_deliveries_id_fk",
          "tableFrom": "delivery_attempts",
          "tableTo": "deliveries",
          "columnsFrom": [
            "delivery_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {},
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    },
    "public.endpoints": {
      "name": "endpoints",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "url": {
          "name": "url",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "status": {
          "name": "status",
          "type": "text",
          "primaryKey": false,
          "notNull": true,
          "default": "'active'"
        },
        "event_types": {
          "name": "event_types",
          "type": "text[]",
          "primaryKey": false,
          "notNull": true,
          "default": "'{}'"
        },
        "encrypted_secret": {
          "name": "encrypted_secret",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "timeout_ms": {
          "name": "timeout_ms",
          "type": "integer",
          "primaryKey": false,
          "notNull": true,
          "default": 10000
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        },
        "updated_at": {
          "name": "updated_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {
        "endpoints_tenant_status_idx": {
          "name": "endpoints_tenant_status_idx",
          "columns": [
            {
              "expression": "tenant_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "status",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "endpoints_tenant_id_tenants_id_fk": {
          "name": "endpoints_tenant_id_tenants_id_fk",
          "tableFrom": "endpoints",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {
        "endpoints_tenant_id_uq": {
          "name": "endpoints_tenant_id_uq",
          "nullsNotDistinct": false,
          "columns": [
            "tenant_id",
            "id"
          ]
        }
      },
      "policies": {},
      "checkConstraints": {
        "endpoints_timeout_positive": {
          "name": "endpoints_timeout_positive",
          "value": "\"endpoints\".\"timeout_ms\" > 0"
        },
        "endpoints_status_valid": {
          "name": "endpoints_status_valid",
          "value": "\"endpoints\".\"status\" IN ('active','paused')"
        }
      },
      "isRLSEnabled": false
    },
    "public.events": {
      "name": "events",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "event_type": {
          "name": "event_type",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "payload": {
          "name": "payload",
          "type": "jsonb",
          "primaryKey": false,
          "notNull": true
        },
        "payload_hash": {
          "name": "payload_hash",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "idempotency_key": {
          "name": "idempotency_key",
          "type": "text",
          "primaryKey": false,
          "notNull": false
        },
        "occurred_at": {
          "name": "occurred_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true
        },
        "received_at": {
          "name": "received_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {
        "events_tenant_idem_uq": {
          "name": "events_tenant_idem_uq",
          "columns": [
            {
              "expression": "tenant_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "idempotency_key",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": true,
          "concurrently": false,
          "method": "btree",
          "with": {}
        },
        "events_tenant_received_idx": {
          "name": "events_tenant_received_idx",
          "columns": [
            {
              "expression": "tenant_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "received_at",
              "isExpression": false,
              "asc": false,
              "nulls": "last"
            },
            {
              "expression": "id",
              "isExpression": false,
              "asc": false,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "events_tenant_id_tenants_id_fk": {
          "name": "events_tenant_id_tenants_id_fk",
          "tableFrom": "events",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {
        "events_tenant_id_uq": {
          "name": "events_tenant_id_uq",
          "nullsNotDistinct": false,
          "columns": [
            "tenant_id",
            "id"
          ]
        }
      },
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    },
    "public.outbox_messages": {
      "name": "outbox_messages",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "event_id": {
          "name": "event_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        },
        "published_at": {
          "name": "published_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        }
      },
      "indexes": {
        "outbox_unpublished_idx": {
          "name": "outbox_unpublished_idx",
          "columns": [
            {
              "expression": "created_at",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "where": "\"outbox_messages\".\"published_at\" IS NULL",
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "outbox_messages_tenant_id_tenants_id_fk": {
          "name": "outbox_messages_tenant_id_tenants_id_fk",
          "tableFrom": "outbox_messages",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        },
        "outbox_event_same_tenant_fk": {
          "name": "outbox_event_same_tenant_fk",
          "tableFrom": "outbox_messages",
          "tableTo": "events",
          "columnsFrom": [
            "tenant_id",
            "event_id"
          ],
          "columnsTo": [
            "tenant_id",
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {
        "outbox_messages_event_id_unique": {
          "name": "outbox_messages_event_id_unique",
          "nullsNotDistinct": false,
          "columns": [
            "event_id"
          ]
        }
      },
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    },
    "public.tenants": {
      "name": "tenants",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "name": {
          "name": "name",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {},
      "foreignKeys": {},
      "compositePrimaryKeys": {},
      "uniqueConstraints": {},
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    }
  },
  "enums": {},
  "schemas": {},
  "sequences": {},
  "roles": {},
  "policies": {},
  "views": {},
  "_meta": {
    "columns": {},
    "schemas": {},
    "tables": {}
  }
}
````

## File: src/db/migrations/meta/0001_snapshot.json
````json
{
  "id": "a892d396-9c41-4c5d-9339-d207fbeaab0f",
  "prevId": "f09d0f14-96d9-469f-9ae1-7937cba715d0",
  "version": "7",
  "dialect": "postgresql",
  "tables": {
    "public.api_keys": {
      "name": "api_keys",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "key_prefix": {
          "name": "key_prefix",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "key_hash": {
          "name": "key_hash",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "last_used_at": {
          "name": "last_used_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        },
        "revoked_at": {
          "name": "revoked_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {
        "api_keys_prefix_idx": {
          "name": "api_keys_prefix_idx",
          "columns": [
            {
              "expression": "key_prefix",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "api_keys_tenant_id_tenants_id_fk": {
          "name": "api_keys_tenant_id_tenants_id_fk",
          "tableFrom": "api_keys",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {},
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    },
    "public.deliveries": {
      "name": "deliveries",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "event_id": {
          "name": "event_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "endpoint_id": {
          "name": "endpoint_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "status": {
          "name": "status",
          "type": "text",
          "primaryKey": false,
          "notNull": true,
          "default": "'queued'"
        },
        "next_attempt_at": {
          "name": "next_attempt_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        },
        "attempts_count": {
          "name": "attempts_count",
          "type": "integer",
          "primaryKey": false,
          "notNull": true,
          "default": 0
        },
        "run_attempts": {
          "name": "run_attempts",
          "type": "integer",
          "primaryKey": false,
          "notNull": true,
          "default": 0
        },
        "locked_until": {
          "name": "locked_until",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        },
        "lock_token": {
          "name": "lock_token",
          "type": "uuid",
          "primaryKey": false,
          "notNull": false
        },
        "endpoint_url": {
          "name": "endpoint_url",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "timeout_ms": {
          "name": "timeout_ms",
          "type": "integer",
          "primaryKey": false,
          "notNull": true
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        },
        "updated_at": {
          "name": "updated_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {
        "deliveries_event_endpoint_uq": {
          "name": "deliveries_event_endpoint_uq",
          "columns": [
            {
              "expression": "event_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "endpoint_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": true,
          "concurrently": false,
          "method": "btree",
          "with": {}
        },
        "deliveries_due_idx": {
          "name": "deliveries_due_idx",
          "columns": [
            {
              "expression": "next_attempt_at",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "where": "\"deliveries\".\"status\" IN ('queued','retry_scheduled')",
          "concurrently": false,
          "method": "btree",
          "with": {}
        },
        "deliveries_lease_idx": {
          "name": "deliveries_lease_idx",
          "columns": [
            {
              "expression": "locked_until",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "where": "\"deliveries\".\"status\" = 'processing'",
          "concurrently": false,
          "method": "btree",
          "with": {}
        },
        "deliveries_tenant_created_idx": {
          "name": "deliveries_tenant_created_idx",
          "columns": [
            {
              "expression": "tenant_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "created_at",
              "isExpression": false,
              "asc": false,
              "nulls": "last"
            },
            {
              "expression": "id",
              "isExpression": false,
              "asc": false,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "deliveries_tenant_id_tenants_id_fk": {
          "name": "deliveries_tenant_id_tenants_id_fk",
          "tableFrom": "deliveries",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        },
        "deliveries_event_same_tenant_fk": {
          "name": "deliveries_event_same_tenant_fk",
          "tableFrom": "deliveries",
          "tableTo": "events",
          "columnsFrom": [
            "tenant_id",
            "event_id"
          ],
          "columnsTo": [
            "tenant_id",
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        },
        "deliveries_endpoint_same_tenant_fk": {
          "name": "deliveries_endpoint_same_tenant_fk",
          "tableFrom": "deliveries",
          "tableTo": "endpoints",
          "columnsFrom": [
            "tenant_id",
            "endpoint_id"
          ],
          "columnsTo": [
            "tenant_id",
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {},
      "policies": {},
      "checkConstraints": {
        "deliveries_attempts_nonneg": {
          "name": "deliveries_attempts_nonneg",
          "value": "\"deliveries\".\"attempts_count\" >= 0"
        },
        "deliveries_status_valid": {
          "name": "deliveries_status_valid",
          "value": "\"deliveries\".\"status\" IN\n    ('queued','processing','retry_scheduled','delivered','dead_lettered','cancelled')"
        }
      },
      "isRLSEnabled": false
    },
    "public.delivery_attempts": {
      "name": "delivery_attempts",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "delivery_id": {
          "name": "delivery_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "attempt_number": {
          "name": "attempt_number",
          "type": "integer",
          "primaryKey": false,
          "notNull": true
        },
        "started_at": {
          "name": "started_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true
        },
        "finished_at": {
          "name": "finished_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        },
        "status_code": {
          "name": "status_code",
          "type": "integer",
          "primaryKey": false,
          "notNull": false
        },
        "error_code": {
          "name": "error_code",
          "type": "text",
          "primaryKey": false,
          "notNull": false
        },
        "response_excerpt": {
          "name": "response_excerpt",
          "type": "text",
          "primaryKey": false,
          "notNull": false
        },
        "duration_ms": {
          "name": "duration_ms",
          "type": "integer",
          "primaryKey": false,
          "notNull": false
        },
        "outcome": {
          "name": "outcome",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        }
      },
      "indexes": {
        "attempts_delivery_num_uq": {
          "name": "attempts_delivery_num_uq",
          "columns": [
            {
              "expression": "delivery_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "attempt_number",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": true,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "delivery_attempts_delivery_id_deliveries_id_fk": {
          "name": "delivery_attempts_delivery_id_deliveries_id_fk",
          "tableFrom": "delivery_attempts",
          "tableTo": "deliveries",
          "columnsFrom": [
            "delivery_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {},
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    },
    "public.endpoints": {
      "name": "endpoints",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "url": {
          "name": "url",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "status": {
          "name": "status",
          "type": "text",
          "primaryKey": false,
          "notNull": true,
          "default": "'active'"
        },
        "event_types": {
          "name": "event_types",
          "type": "text[]",
          "primaryKey": false,
          "notNull": true,
          "default": "'{}'"
        },
        "encrypted_secret": {
          "name": "encrypted_secret",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "timeout_ms": {
          "name": "timeout_ms",
          "type": "integer",
          "primaryKey": false,
          "notNull": true,
          "default": 10000
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        },
        "updated_at": {
          "name": "updated_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {
        "endpoints_tenant_status_idx": {
          "name": "endpoints_tenant_status_idx",
          "columns": [
            {
              "expression": "tenant_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "status",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "endpoints_tenant_id_tenants_id_fk": {
          "name": "endpoints_tenant_id_tenants_id_fk",
          "tableFrom": "endpoints",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {
        "endpoints_tenant_id_uq": {
          "name": "endpoints_tenant_id_uq",
          "nullsNotDistinct": false,
          "columns": [
            "tenant_id",
            "id"
          ]
        }
      },
      "policies": {},
      "checkConstraints": {
        "endpoints_timeout_positive": {
          "name": "endpoints_timeout_positive",
          "value": "\"endpoints\".\"timeout_ms\" > 0"
        },
        "endpoints_status_valid": {
          "name": "endpoints_status_valid",
          "value": "\"endpoints\".\"status\" IN ('active','paused')"
        }
      },
      "isRLSEnabled": false
    },
    "public.events": {
      "name": "events",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "event_type": {
          "name": "event_type",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "payload": {
          "name": "payload",
          "type": "jsonb",
          "primaryKey": false,
          "notNull": true
        },
        "payload_hash": {
          "name": "payload_hash",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "idempotency_key": {
          "name": "idempotency_key",
          "type": "text",
          "primaryKey": false,
          "notNull": false
        },
        "occurred_at": {
          "name": "occurred_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true
        },
        "received_at": {
          "name": "received_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {
        "events_tenant_idem_uq": {
          "name": "events_tenant_idem_uq",
          "columns": [
            {
              "expression": "tenant_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "idempotency_key",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": true,
          "concurrently": false,
          "method": "btree",
          "with": {}
        },
        "events_tenant_received_idx": {
          "name": "events_tenant_received_idx",
          "columns": [
            {
              "expression": "tenant_id",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            },
            {
              "expression": "received_at",
              "isExpression": false,
              "asc": false,
              "nulls": "last"
            },
            {
              "expression": "id",
              "isExpression": false,
              "asc": false,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "events_tenant_id_tenants_id_fk": {
          "name": "events_tenant_id_tenants_id_fk",
          "tableFrom": "events",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {
        "events_tenant_id_uq": {
          "name": "events_tenant_id_uq",
          "nullsNotDistinct": false,
          "columns": [
            "tenant_id",
            "id"
          ]
        }
      },
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    },
    "public.outbox_messages": {
      "name": "outbox_messages",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "tenant_id": {
          "name": "tenant_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "event_id": {
          "name": "event_id",
          "type": "uuid",
          "primaryKey": false,
          "notNull": true
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        },
        "published_at": {
          "name": "published_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": false
        }
      },
      "indexes": {
        "outbox_unpublished_idx": {
          "name": "outbox_unpublished_idx",
          "columns": [
            {
              "expression": "created_at",
              "isExpression": false,
              "asc": true,
              "nulls": "last"
            }
          ],
          "isUnique": false,
          "where": "\"outbox_messages\".\"published_at\" IS NULL",
          "concurrently": false,
          "method": "btree",
          "with": {}
        }
      },
      "foreignKeys": {
        "outbox_messages_tenant_id_tenants_id_fk": {
          "name": "outbox_messages_tenant_id_tenants_id_fk",
          "tableFrom": "outbox_messages",
          "tableTo": "tenants",
          "columnsFrom": [
            "tenant_id"
          ],
          "columnsTo": [
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        },
        "outbox_event_same_tenant_fk": {
          "name": "outbox_event_same_tenant_fk",
          "tableFrom": "outbox_messages",
          "tableTo": "events",
          "columnsFrom": [
            "tenant_id",
            "event_id"
          ],
          "columnsTo": [
            "tenant_id",
            "id"
          ],
          "onDelete": "no action",
          "onUpdate": "no action"
        }
      },
      "compositePrimaryKeys": {},
      "uniqueConstraints": {
        "outbox_messages_event_id_unique": {
          "name": "outbox_messages_event_id_unique",
          "nullsNotDistinct": false,
          "columns": [
            "event_id"
          ]
        }
      },
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    },
    "public.tenants": {
      "name": "tenants",
      "schema": "",
      "columns": {
        "id": {
          "name": "id",
          "type": "uuid",
          "primaryKey": true,
          "notNull": true,
          "default": "gen_random_uuid()"
        },
        "name": {
          "name": "name",
          "type": "text",
          "primaryKey": false,
          "notNull": true
        },
        "created_at": {
          "name": "created_at",
          "type": "timestamp with time zone",
          "primaryKey": false,
          "notNull": true,
          "default": "now()"
        }
      },
      "indexes": {},
      "foreignKeys": {},
      "compositePrimaryKeys": {},
      "uniqueConstraints": {},
      "policies": {},
      "checkConstraints": {},
      "isRLSEnabled": false
    }
  },
  "enums": {},
  "schemas": {},
  "sequences": {},
  "roles": {},
  "policies": {},
  "views": {},
  "_meta": {
    "columns": {},
    "schemas": {},
    "tables": {}
  }
}
````

## File: src/db/migrations/0000_pink_lionheart.sql
````sql
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"lock_token" uuid,
	"endpoint_url" text NOT NULL,
	"timeout_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deliveries_attempts_nonneg" CHECK ("deliveries"."attempts_count" >= 0),
	CONSTRAINT "deliveries_status_valid" CHECK ("deliveries"."status" IN
    ('queued','processing','retry_scheduled','delivered','dead_lettered','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "delivery_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"attempt_number" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"status_code" integer,
	"error_code" text,
	"response_excerpt" text,
	"duration_ms" integer,
	"outcome" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"url" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"event_types" text[] DEFAULT '{}' NOT NULL,
	"encrypted_secret" text NOT NULL,
	"timeout_ms" integer DEFAULT 10000 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "endpoints_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "endpoints_timeout_positive" CHECK ("endpoints"."timeout_ms" > 0),
	CONSTRAINT "endpoints_status_valid" CHECK ("endpoints"."status" IN ('active','paused'))
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"idempotency_key" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_tenant_id_uq" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "outbox_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "outbox_messages_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_event_same_tenant_fk" FOREIGN KEY ("tenant_id","event_id") REFERENCES "public"."events"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_endpoint_same_tenant_fk" FOREIGN KEY ("tenant_id","endpoint_id") REFERENCES "public"."endpoints"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "endpoints" ADD CONSTRAINT "endpoints_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_messages" ADD CONSTRAINT "outbox_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_messages" ADD CONSTRAINT "outbox_event_same_tenant_fk" FOREIGN KEY ("tenant_id","event_id") REFERENCES "public"."events"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_keys_prefix_idx" ON "api_keys" USING btree ("key_prefix");--> statement-breakpoint
CREATE UNIQUE INDEX "deliveries_event_endpoint_uq" ON "deliveries" USING btree ("event_id","endpoint_id");--> statement-breakpoint
CREATE INDEX "deliveries_due_idx" ON "deliveries" USING btree ("next_attempt_at") WHERE "deliveries"."status" IN ('queued','retry_scheduled');--> statement-breakpoint
CREATE INDEX "deliveries_lease_idx" ON "deliveries" USING btree ("locked_until") WHERE "deliveries"."status" = 'processing';--> statement-breakpoint
CREATE INDEX "deliveries_tenant_created_idx" ON "deliveries" USING btree ("tenant_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "attempts_delivery_num_uq" ON "delivery_attempts" USING btree ("delivery_id","attempt_number");--> statement-breakpoint
CREATE INDEX "endpoints_tenant_status_idx" ON "endpoints" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "events_tenant_idem_uq" ON "events" USING btree ("tenant_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "events_tenant_received_idx" ON "events" USING btree ("tenant_id","received_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "outbox_unpublished_idx" ON "outbox_messages" USING btree ("created_at") WHERE "outbox_messages"."published_at" IS NULL;
````

## File: src/db/migrations/0001_brief_hellfire_club.sql
````sql
ALTER TABLE "deliveries" ADD COLUMN "run_attempts" integer DEFAULT 0 NOT NULL;
````

## File: src/db/migrate.ts
````typescript
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../config/env.js';
import { createPool } from './client.js';

const pool = createPool(loadEnv().DATABASE_URL);
await migrate(drizzle(pool), { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
await pool.end();
console.log('migrations applied');
````

## File: src/db/seed-demo.ts
````typescript
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnv } from '../config/env.js';
import { encryptSecret } from '../modules/security/crypto.js';
import { generateApiKey } from '../modules/tenants/api-keys.js';
import { createPool } from './client.js';
import { apiKeys, endpoints, tenants } from './schema.js';

// Demo stack only: the secret is public on purpose, so the demo receiver can verify
const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('Demo data is for local use only');

const pool = createPool(env.DATABASE_URL);
const db = drizzle(pool);
if ((await db.select().from(tenants).limit(1)).length === 0) {
  const { rawKey, ...stored } = generateApiKey();
  await db.transaction(async (tx) => {
    const [tenant] = await tx.insert(tenants).values({ name: 'Demo' }).returning();
    await tx.insert(apiKeys).values({ ...stored, tenantId: tenant!.id });
    await tx.insert(endpoints).values({
      tenantId: tenant!.id,
      url: 'http://receiver:4000/webhook',
      encryptedSecret: encryptSecret('whsec_demo_only', env.ENDPOINT_ENCRYPTION_KEY),
    });
  });
  console.log(`Demo API key: ${rawKey}`);
} else {
  console.log('Demo data already exists');
}
await pool.end();
````

## File: src/db/seed-endpoint.ts
````typescript
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnv } from '../config/env.js';
import { encryptSecret } from '../modules/security/crypto.js';
import { createPool } from './client.js';
import { endpoints, tenants } from './schema.js';

const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('Seeding is for local development only');

const pool = createPool(env.DATABASE_URL);
const db = drizzle(pool);
try {
  const [tenant] = await db.select().from(tenants).limit(1);
  if (!tenant) throw new Error('Run npm run db:seed first');
  const secret = `whsec_${randomBytes(32).toString('hex')}`;
  await db.insert(endpoints).values({
    tenantId: tenant.id,
    url: process.argv[2] ?? 'http://localhost:4000/webhook',
    encryptedSecret: encryptSecret(secret, env.ENDPOINT_ENCRYPTION_KEY),
  });
  console.log(`Endpoint secret (shown once): ${secret}`);
} finally {
  await pool.end();
}
````

## File: src/modules/events/ingest.ts
````typescript
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { events, outboxMessages } from '../../db/schema.js';

export const eventBody = z.strictObject({
  type: z.string().min(1).max(100),
  occurredAt: z.iso.datetime({ offset: true }).optional(),
  data: z.record(z.string(), z.unknown()),
});
export type EventBody = z.infer<typeof eventBody>;

// Sort object keys so the same data in a different order gives the same hash
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export async function ingestEvent(
  db: NodePgDatabase, tenantId: string, idempotencyKey: string, body: EventBody,
) {
  const payloadHash = createHash('sha256').update(canonical(body)).digest('hex');

  return db.transaction(async (tx) => {
    const [created] = await tx.insert(events).values({
      tenantId,
      idempotencyKey,
      payloadHash,
      eventType: body.type,
      payload: body.data,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : new Date(),
    })
      .onConflictDoNothing({ target: [events.tenantId, events.idempotencyKey] })
      .returning({ id: events.id });

    if (created) {
      await tx.insert(outboxMessages).values({ tenantId, eventId: created.id });
      return { kind: 'created' as const, id: created.id };
    }

    const [existing] = await tx.select({ id: events.id, payloadHash: events.payloadHash })
      .from(events)
      .where(and(eq(events.tenantId, tenantId), eq(events.idempotencyKey, idempotencyKey)));
    return existing!.payloadHash === payloadHash
      ? { kind: 'duplicate' as const, id: existing!.id }
      : { kind: 'conflict' as const };
  });
}
````

## File: src/modules/security/crypto.ts
````typescript
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// AES-256-GCM. Stored as iv.tag.ciphertext, all base64.
export function encryptSecret(plain: string, keyHex: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

export function decryptSecret(stored: string, keyHex: string): string {
  const [iv, tag, data] = stored.split('.').map((p) => Buffer.from(p, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv!, { authTagLength: 16 });
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(data!), decipher.final()]).toString('utf8');
}

export function sign(secret: string, timestamp: number, body: string): string {
  return 'v1=' + createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

// What a receiver should do: reject old timestamps, then compare in constant time
export function verify(
  secret: string, timestamp: number, body: string, signature: string,
  now = Math.floor(Date.now() / 1000),
): boolean {
  if (!Number.isInteger(timestamp) || Math.abs(now - timestamp) > 300) return false;
  const expected = Buffer.from(sign(secret, timestamp, body));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
````

## File: src/modules/security/ssrf.ts
````typescript
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const v4Blocked = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) v4Blocked.addSubnet(ip, bits, 'ipv4');

// IPv6: allow only global unicast, then remove special ranges inside it
const v6Global = new BlockList();
v6Global.addSubnet('2000::', 3, 'ipv6');
const v6Special = new BlockList();
for (const [ip, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) v6Special.addSubnet(ip, bits, 'ipv6');

export function isPublicIp(ip: string): boolean {
  if (isIP(ip) === 4) return !v4Blocked.check(ip, 'ipv4');
  if (isIP(ip) === 6) return v6Global.check(ip, 'ipv6') && !v6Special.check(ip, 'ipv6');
  return false;
}

// Returns why a URL is unsafe, or null if it may be used
export function checkUrl(raw: string, allowPrivate = false): string | null {
  let url: URL;
  try {
    url = new URL(raw); // also turns 2130706433 and 127.1 into 127.0.0.1
  } catch {
    return 'not a valid URL';
  }
  if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) return 'must use https';
  if (url.username || url.password || url.hash) return 'no credentials or fragments';
  if (allowPrivate) return null;
  if (!['', '8443'].includes(url.port)) return 'port not allowed';
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(host)) return isPublicIp(host) ? null : 'address is not public';
  if (!host.includes('.') || /\.(localhost|local|internal)$/.test(host)) return 'hostname is not public';
  return null;
}

export class BlockedDestination extends Error {
  code = 'BLOCKED_DESTINATION';
}

type Resolve = (
  host: string, options: { all: true },
  callback: (err: Error | null, addresses: LookupAddress[]) => void,
) => void;

// Used by the socket itself: what is validated here is exactly what gets connected to
export function guardedLookup(resolve: Resolve = dnsLookup): LookupFunction {
  return (host, options, callback) => {
    resolve(host, { all: true }, (err, addresses) => {
      if (err) return callback(err, '', 4);
      if (addresses.length === 0 || !addresses.every((a) => isPublicIp(a.address))) {
        return callback(new BlockedDestination(`blocked address for ${host}`), '', 4);
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
}

export function isBlocked(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === 'BLOCKED_DESTINATION') return true;
  }
  return false;
}
````

## File: src/modules/tenants/api-keys.ts
````typescript
import { createHash, randomBytes } from 'node:crypto';

export function generateApiKey() {
  const rawKey = `hr_live_${randomBytes(32).toString('hex')}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, 12),
    keyHash: createHash('sha256').update(rawKey).digest('hex'),
  };
}
````

## File: src/workers/fanout.ts
````typescript
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { deliveries, endpoints, events, outboxMessages } from '../db/schema.js';

// Turns outbox rows into one delivery per matching endpoint. Returns rows handled.
export function fanOut(db: NodePgDatabase): Promise<number> {
  return db.transaction(async (tx) => {
    const batch = await tx.select().from(outboxMessages)
      .where(isNull(outboxMessages.publishedAt))
      .orderBy(asc(outboxMessages.createdAt))
      .limit(10)
      .for('update', { skipLocked: true });

    for (const message of batch) {
      const [event] = await tx.select().from(events).where(eq(events.id, message.eventId));
      const targets = await tx.select().from(endpoints).where(and(
        eq(endpoints.tenantId, message.tenantId),
        eq(endpoints.status, 'active'),
        // An empty list means "send me everything"
        sql`(cardinality(${endpoints.eventTypes}) = 0 OR ${event!.eventType} = ANY(${endpoints.eventTypes}))`,
      ));
      if (targets.length > 0) {
        await tx.insert(deliveries).values(targets.map((e) => ({
          tenantId: message.tenantId,
          eventId: message.eventId,
          endpointId: e.id,
          endpointUrl: e.url,
          timeoutMs: e.timeoutMs,
        }))).onConflictDoNothing({ target: [deliveries.eventId, deliveries.endpointId] });
      }
      await tx.update(outboxMessages).set({ publishedAt: sql`now()` })
        .where(eq(outboxMessages.id, message.id));
    }
    return batch.length;
  });
}
````

## File: tests/failure/worker.test.ts
````typescript
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as s from '../../src/db/schema.js';
import { encryptSecret } from '../../src/modules/security/crypto.js';
import { createReceiver } from '../../test-receiver/receiver.js';
import { TEST_DATABASE_URL } from '../integration/db-url.js';

const KEY = 'a'.repeat(64);
const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
let workers: ChildProcess[] = [];
let servers: ReturnType<typeof createReceiver>[] = [];

beforeEach(() => pool.query('TRUNCATE tenants CASCADE'));
afterEach(async () => {
  await Promise.all(workers.map(async (w) => {
    if (w.exitCode !== null || w.signalCode !== null) return;
    w.kill('SIGKILL');
    await once(w, 'exit');
  }));
  servers.forEach((srv) => { srv.closeAllConnections(); srv.close(); });
  workers = [];
  servers = [];
});
afterAll(() => pool.end());

function startWorker(concurrency = 1) {
  const worker = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      DATABASE_URL: TEST_DATABASE_URL,
      ENDPOINT_ENCRYPTION_KEY: KEY,
      ALLOW_PRIVATE_DESTINATIONS: 'true',
      DELIVERY_CONCURRENCY: String(concurrency),
    },
  });
  workers.push(worker);
  return worker;
}

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 40_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await sleep(100);
  }
}

// Returns the list of delivery ids the receiver was sent
async function setup(mode: () => string, events: number) {
  const received: string[] = [];
  const server = createReceiver('secret', mode);
  server.on('request', (req) => received.push(String(req.headers['x-hookrelay-delivery'])));
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, done));
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const tenantId = tenant!.id;
  await db.insert(s.endpoints).values({
    tenantId,
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    encryptedSecret: encryptSecret('secret', KEY),
  });
  for (let i = 0; i < events; i++) {
    const [event] = await db.insert(s.events).values({
      tenantId, eventType: 'a', payload: { i }, payloadHash: 'h', occurredAt: new Date(),
    }).returning();
    await db.insert(s.outboxMessages).values({ tenantId, eventId: event!.id });
  }
  return received;
}

const delivered = async () => (await db.select().from(s.deliveries))
  .filter((d) => d.status === 'delivered').length;

describe('real worker processes', () => {
  it('recovers after a crash, and the receiver sees a duplicate', async () => {
    let mode = 'hang';
    const received = await setup(() => mode, 1);
    const first = startWorker();
    await until(() => received.length === 1);
    first.kill('SIGKILL');
    await once(first, 'exit');
    const [stuck] = await db.select().from(s.deliveries);
    expect(stuck!.status).toBe('processing');

    mode = '200';
    // Expire the lease now instead of waiting for it
    await pool.query("UPDATE deliveries SET locked_until = now() - interval '1 second'");
    startWorker();
    await until(async () => (await delivered()) === 1);
    expect(received).toEqual([stuck!.id, stuck!.id]);
  });

  it('two workers deliver 50 events exactly once when nothing fails', async () => {
    const received = await setup(() => '200', 50);
    startWorker(5);
    startWorker(5);
    await until(async () => (await delivered()) === 50);
    expect(received).toHaveLength(50);
    expect(new Set(received).size).toBe(50);
  });

  // Windows cannot send a catchable SIGTERM to a child process
  it.skipIf(process.platform === 'win32')('finishes the current request on SIGTERM', async () => {
    const received = await setup(() => 'slow', 1);
    const worker = startWorker();
    await until(() => received.length === 1);
    worker.kill('SIGTERM');
    const [code] = await once(worker, 'exit');
    expect(code).toBe(0);
    expect(await delivered()).toBe(1);
  });
});
````

## File: tests/integration/constraints.test.ts
````typescript
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import * as s from '../../src/db/schema.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
afterAll(() => pool.end());

const eventRow = (tenantId: string, idempotencyKey: string | null) => ({
  tenantId, idempotencyKey,
  eventType: 'order.created', payload: {}, payloadHash: 'h', occurredAt: new Date(),
});

async function makeFixture() {
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const tenantId = tenant!.id;
  const [event] = await db.insert(s.events).values(eventRow(tenantId, randomUUID())).returning();
  const [endpoint] = await db.insert(s.endpoints)
    .values({ tenantId, url: 'https://example.com', encryptedSecret: 'x' }).returning();
  const delivery = {
    tenantId, eventId: event!.id, endpointId: endpoint!.id,
    endpointUrl: endpoint!.url, timeoutMs: endpoint!.timeoutMs,
  };
  return { tenantId, delivery };
}

// Assert the exact constraint, so a test cannot pass because of some other error
const violates = (query: PromiseLike<unknown>, constraint: string) =>
  expect(Promise.resolve(query)).rejects.toMatchObject({ cause: { constraint } });

describe('database constraints', () => {
  it('rejects a repeated idempotency key for one tenant', async () => {
    const { tenantId } = await makeFixture();
    await db.insert(s.events).values(eventRow(tenantId, 'k1'));
    await violates(db.insert(s.events).values(eventRow(tenantId, 'k1')), 'events_tenant_idem_uq');
  });

  it('allows many events without an idempotency key', async () => {
    const { tenantId } = await makeFixture();
    await db.insert(s.events).values([eventRow(tenantId, null), eventRow(tenantId, null)]);
  });

  it('rejects a second delivery for the same event and endpoint', async () => {
    const { delivery } = await makeFixture();
    await db.insert(s.deliveries).values(delivery);
    await violates(db.insert(s.deliveries).values(delivery), 'deliveries_event_endpoint_uq');
  });

  it('rejects negative attempts_count', async () => {
    const { delivery } = await makeFixture();
    await violates(
      db.insert(s.deliveries).values({ ...delivery, attemptsCount: -1 }),
      'deliveries_attempts_nonneg',
    );
  });

  it('rejects an unknown status', async () => {
    const { delivery } = await makeFixture();
    await violates(
      db.insert(s.deliveries).values({ ...delivery, status: 'done' }),
      'deliveries_status_valid',
    );
  });

  it('rejects a repeated attempt number', async () => {
    const { delivery } = await makeFixture();
    const [row] = await db.insert(s.deliveries).values(delivery).returning();
    const attempt = { deliveryId: row!.id, attemptNumber: 1, startedAt: new Date(), outcome: 'failed' };
    await db.insert(s.deliveryAttempts).values(attempt);
    await violates(db.insert(s.deliveryAttempts).values(attempt), 'attempts_delivery_num_uq');
  });

  it('rejects a delivery that points at another tenant’s endpoint', async () => {
    const a = await makeFixture();
    const b = await makeFixture();
    await violates(
      db.insert(s.deliveries).values({ ...a.delivery, endpointId: b.delivery.endpointId }),
      'deliveries_endpoint_same_tenant_fk',
    );
  });
});
````

## File: tests/integration/db-url.ts
````typescript
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://hookrelay:hookrelay@localhost:5433/hookrelay_test';
````

## File: tests/integration/deliveries-api.test.ts
````typescript
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import * as s from '../../src/db/schema.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const app = buildApp(async () => 1, {}, db);
afterAll(async () => {
  await app.close();
  await pool.end();
});

async function makeTenant(statuses: string[]) {
  const key = `hr_live_${randomBytes(32).toString('hex')}`;
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const tenantId = tenant!.id;
  await db.insert(s.apiKeys).values({
    tenantId, keyPrefix: key.slice(0, 12), keyHash: createHash('sha256').update(key).digest('hex'),
  });
  const [endpoint] = await db.insert(s.endpoints)
    .values({ tenantId, url: 'http://localhost:1', encryptedSecret: 'x' }).returning();
  const ids: string[] = [];
  for (const status of statuses) {
    const [event] = await db.insert(s.events).values({
      tenantId, eventType: 'a', payload: {}, payloadHash: 'h',
      idempotencyKey: randomUUID(), occurredAt: new Date(),
    }).returning();
    const [row] = await db.insert(s.deliveries).values({
      tenantId, eventId: event!.id, endpointId: endpoint!.id, status,
      endpointUrl: endpoint!.url, timeoutMs: 1000,
    }).returning();
    ids.push(row!.id);
  }
  const call = (method: 'GET' | 'POST', url: string) =>
    app.inject({ method, url: `/api/v1/deliveries${url}`, headers: { authorization: `Bearer ${key}` } });
  return { ids, call };
}

describe('deliveries API', () => {
  it('pages through rows without gaps or repeats', async () => {
    const { ids, call } = await makeTenant(Array(5).fill('delivered'));
    const seen: string[] = [];
    let cursor = '';
    do {
      const page = (await call('GET', `?limit=2${cursor && `&cursor=${cursor}`}`)).json();
      seen.push(...page.items.map((i: { id: string }) => i.id));
      cursor = page.nextCursor ?? '';
    } while (cursor);
    expect(seen.sort()).toEqual(ids.sort());
  });

  it('replays only dead-lettered deliveries', async () => {
    const { ids, call } = await makeTenant(['dead_lettered', 'delivered']);
    expect((await call('POST', `/${ids[0]}/replay`)).statusCode).toBe(202);
    expect((await call('POST', `/${ids[0]}/replay`)).statusCode).toBe(409);
    expect((await call('POST', `/${ids[1]}/replay`)).statusCode).toBe(409);
  });

  it('hides another tenant’s deliveries', async () => {
    const a = await makeTenant(['dead_lettered']);
    const b = await makeTenant([]);
    expect((await b.call('GET', '')).json().items).toEqual([]);
    expect((await b.call('GET', `/${a.ids[0]}/attempts`)).statusCode).toBe(404);
    expect((await b.call('POST', `/${a.ids[0]}/replay`)).statusCode).toBe(404);
  });
});
````

## File: tests/integration/ingest.test.ts
````typescript
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { count, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import * as s from '../../src/db/schema.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const app = buildApp(async () => 1, {}, db);
afterAll(async () => {
  await app.close();
  await pool.end();
});

async function makeTenant(revokedAt: Date | null = null) {
  const key = `hr_live_${randomBytes(32).toString('hex')}`;
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  await db.insert(s.apiKeys).values({
    tenantId: tenant!.id,
    keyPrefix: key.slice(0, 12),
    keyHash: createHash('sha256').update(key).digest('hex'),
    revokedAt,
  });
  return { id: tenant!.id, key };
}

const body = { type: 'order.paid', data: { orderId: '1', amount: 5 } };
const send = (key: string, idem: string, payload: object = body) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/events',
    headers: { authorization: `Bearer ${key}`, 'idempotency-key': idem },
    payload,
  });

async function totals(tenantId: string) {
  const [e] = await db.select({ n: count() }).from(s.events).where(eq(s.events.tenantId, tenantId));
  const [o] = await db.select({ n: count() }).from(s.outboxMessages)
    .where(eq(s.outboxMessages.tenantId, tenantId));
  return [e!.n, o!.n];
}

describe('POST /api/v1/events', () => {
  it('rejects unknown and revoked keys', async () => {
    const revoked = await makeTenant(new Date());
    expect((await send('wrong', 'a')).statusCode).toBe(401);
    expect((await send(revoked.key, 'a')).statusCode).toBe(401);
  });

  it('rejects a bad body (422) and a huge body (413)', async () => {
    const t = await makeTenant();
    expect((await send(t.key, 'a', { ...body, tenantId: randomUUID() })).statusCode).toBe(422);
    const huge = { ...body, data: { x: 'a'.repeat(300_000) } };
    expect((await send(t.key, 'b', huge)).statusCode).toBe(413);
    expect(await totals(t.id)).toEqual([0, 0]);
  });

  it('returns the original for a retry and 409 for different data', async () => {
    const t = await makeTenant();
    const first = await send(t.key, 'a');
    const reordered = { data: { amount: 5, orderId: '1' }, type: 'order.paid' };
    const retry = await send(t.key, 'a', reordered);
    expect(first.statusCode).toBe(202);
    expect(retry.json()).toEqual({ id: first.json().id, duplicate: true });
    expect((await send(t.key, 'a', { ...body, type: 'other' })).statusCode).toBe(409);
    expect(await totals(t.id)).toEqual([1, 1]);
  });

  it('creates exactly one event from 20 simultaneous requests', async () => {
    const t = await makeTenant();
    const results = await Promise.all(Array.from({ length: 20 }, () => send(t.key, 'same')));
    expect(results.every((r) => r.statusCode === 202)).toBe(true);
    expect(results.filter((r) => !r.json().duplicate)).toHaveLength(1);
    expect(await totals(t.id)).toEqual([1, 1]);
  });

  it('keeps idempotency keys separate per tenant', async () => {
    const [a, b] = [await makeTenant(), await makeTenant()];
    expect((await send(a.key, 'a')).json().duplicate).toBe(false);
    expect((await send(b.key, 'a')).json().duplicate).toBe(false);
  });

  it('saves nothing if the outbox insert fails', async () => {
    const t = await makeTenant();
    await pool.query(`CREATE FUNCTION fail_outbox() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$`);
    await pool.query(`CREATE TRIGGER fail_outbox BEFORE INSERT ON outbox_messages
      FOR EACH ROW EXECUTE FUNCTION fail_outbox()`);
    try {
      expect((await send(t.key, 'a')).statusCode).toBe(500);
      expect(await totals(t.id)).toEqual([0, 0]);
    } finally {
      await pool.query('DROP TRIGGER fail_outbox ON outbox_messages; DROP FUNCTION fail_outbox()');
    }
  });
});
````

## File: tests/integration/metrics.test.ts
````typescript
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const token = 'test-metrics-token';
const app = buildApp(async () => 1, {}, drizzle(pool), undefined, token);
afterAll(async () => {
  await app.close();
  await pool.end();
});

it('requires the token and returns counts', async () => {
  expect((await app.inject('/metrics')).statusCode).toBe(401);
  const res = await app.inject({ url: '/metrics', headers: { authorization: `Bearer ${token}` } });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toHaveProperty('deadLettered');
});
````

## File: tests/integration/security.test.ts
````typescript
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { Agent, request } from 'undici';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import * as s from '../../src/db/schema.js';
import { guardedLookup, isBlocked } from '../../src/modules/security/ssrf.js';
import { generateApiKey } from '../../src/modules/tenants/api-keys.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const app = buildApp(async () => 1, {}, db, {
  encryptionKey: 'a'.repeat(64), allowPrivate: false, maxEndpoints: 2,
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

async function makeTenant() {
  const { rawKey, ...stored } = generateApiKey();
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const [key] = await db.insert(s.apiKeys).values({ ...stored, tenantId: tenant!.id }).returning();
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url: `/api/v1${url}`, payload, headers: { authorization: `Bearer ${rawKey}` } });
  return { call, keyId: key!.id };
}
const url = 'https://example.com/hook';

describe('endpoint and key APIs', () => {
  it('shows the secret once and stores it encrypted', async () => {
    const t = await makeTenant();
    const created = (await t.call('POST', '/endpoints', { url })).json();
    expect(created.secret).toMatch(/^whsec_/);
    const read = (await t.call('GET', `/endpoints/${created.id}`)).body;
    expect(read).not.toContain('secret');
    const { rows } = await pool.query('SELECT encrypted_secret FROM endpoints WHERE id = $1', [created.id]);
    expect(rows[0].encrypted_secret).not.toContain(created.secret);
  });

  it('rejects unsafe URLs, a tenantId in the body, and going over the limit', async () => {
    const t = await makeTenant();
    const bad = { url: 'https://169.254.169.254/' };
    expect((await t.call('POST', '/endpoints', bad)).statusCode).toBe(422);
    expect((await t.call('POST', '/endpoints', { url, tenantId: 'x' })).statusCode).toBe(422);
    const all = await Promise.all([1, 2, 3, 4].map(() => t.call('POST', '/endpoints', { url })));
    expect(all.filter((r) => r.statusCode === 201)).toHaveLength(2);
  });

  it('hides tenant A from tenant B', async () => {
    const a = await makeTenant();
    const b = await makeTenant();
    const { id } = (await a.call('POST', '/endpoints', { url })).json();
    expect((await b.call('GET', `/endpoints/${id}`)).statusCode).toBe(404);
    expect((await b.call('PATCH', `/endpoints/${id}`, { status: 'paused' })).statusCode).toBe(404);
    expect((await b.call('DELETE', `/api-keys/${a.keyId}`)).statusCode).toBe(404);
    expect((await a.call('GET', `/endpoints/${id}`)).json().status).toBe('active');
  });

  it('will not revoke the key in use, but revokes another', async () => {
    const t = await makeTenant();
    expect((await t.call('DELETE', `/api-keys/${t.keyId}`)).statusCode).toBe(409);
    const other = (await t.call('POST', '/api-keys')).json();
    expect((await t.call('DELETE', `/api-keys/${other.id}`)).statusCode).toBe(204);
    const res = await app.inject({ url: '/api/v1/endpoints', headers: { authorization: `Bearer ${other.key}` } });
    expect(res.statusCode).toBe(401);
  });
});

it('the real HTTP client refuses a name that resolves to loopback', async () => {
  const agent = new Agent({ connect: { lookup: guardedLookup() } });
  const error = await request('http://localhost:9/', { dispatcher: agent }).catch((e) => e);
  expect(isBlocked(error)).toBe(true);
  await agent.close();
});
````

## File: tests/integration/setup.ts
````typescript
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { TEST_DATABASE_URL } from './db-url.js';

// Creates a fresh test database and runs the real migrations before the tests.
export default async function setup() {
  const url = new URL(TEST_DATABASE_URL);
  const name = url.pathname.slice(1);
  if (!/^\w+_test$/.test(name)) throw new Error('Test database name must end in _test');

  url.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
  await migrate(drizzle(pool), { migrationsFolder: './src/db/migrations' });
  await pool.end();
}
````

## File: tests/unit/crypto.test.ts
````typescript
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, sign, verify } from '../../src/modules/security/crypto.js';

const key = 'a'.repeat(64);

describe('crypto', () => {
  it('round-trips a secret', () => {
    expect(decryptSecret(encryptSecret('s', key), key)).toBe('s');
  });
  it('refuses the wrong key', () => {
    expect(() => decryptSecret(encryptSecret('s', key), 'b'.repeat(64))).toThrow();
  });
  it('rejects a changed body or an old timestamp', () => {
    const sig = sign('s', 1000, '{"a":1}');
    expect(verify('s', 1000, '{"a":1}', sig, 1000)).toBe(true);
    expect(verify('s', 1000, '{"a": 1}', sig, 1000)).toBe(false);
    expect(verify('s', 1000, '{"a":1}', sig, 2000)).toBe(false);
  });
});
````

## File: tests/unit/health.test.ts
````typescript
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';

describe('health endpoints', () => {
  it('is ready when the database answers', async () => {
    const app = buildApp(async () => 1);
    const res = await app.inject('/health/ready');
    expect(res.statusCode).toBe(200);
  });
  it('stays live but not ready when the database is down', async () => {
    const app = buildApp(async () => {
      throw new Error('db down');
    });
    expect((await app.inject('/health/live')).statusCode).toBe(200);
    expect((await app.inject('/health/ready')).statusCode).toBe(503);
  });
});
````

## File: tests/unit/retry.test.ts
````typescript
import { describe, expect, it } from 'vitest';
import { backoffMs, classify, decide, parseRetryAfter } from '../../src/modules/deliveries/retry.js';

const config = { maxAttempts: 8, baseMs: 1000, capMs: 10_000, retryAfterCapMs: 60_000 };

describe('retry rules', () => {
  it.each([
    [200, 'success'], [204, 'success'], [null, 'retry'], [408, 'retry'], [425, 'retry'],
    [429, 'retry'], [500, 'retry'], [503, 'retry'], [301, 'fail'], [400, 'fail'], [404, 'fail'],
  ])('classifies %s as %s', (status, kind) => expect(classify(status)).toBe(kind));

  it('parses seconds and HTTP dates, ignores junk', () => {
    const now = Date.parse('Tue, 22 Dec 2026 10:00:00 GMT');
    expect(parseRetryAfter('120', now)).toBe(120_000);
    expect(parseRetryAfter('Tue, 22 Dec 2026 10:01:00 GMT', now)).toBe(60_000);
    expect(parseRetryAfter('soon', now)).toBeNull();
    expect(parseRetryAfter('-5', now)).toBeNull();
  });

  it('doubles the ceiling and respects the cap', () => {
    expect([1, 2, 3, 10].map((n) => backoffMs(n, config, 0.5))).toEqual([500, 1000, 2000, 5000]);
  });

  it('caps a huge Retry-After', () => {
    const result = { statusCode: 429, retryAfter: '999999' };
    expect(decide(result, 1, config, 0, 0.5).delayMs).toBe(60_000);
  });
});
````

## File: tests/unit/ssrf.test.ts
````typescript
import { describe, expect, it } from 'vitest';
import { checkUrl, guardedLookup, isBlocked, isPublicIp } from '../../src/modules/security/ssrf.js';

describe('SSRF guard', () => {
  it.each([
    '127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '2002:7f00:1::',
  ])('blocks %s', (ip) => expect(isPublicIp(ip)).toBe(false));

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows %s', (ip) =>
    expect(isPublicIp(ip)).toBe(true));

  it.each([
    'http://example.com', 'https://u:p@example.com', 'https://example.com:22', 'https://localhost',
    'https://db.internal', 'https://2130706433/', 'https://127.1/', 'https://[::1]/',
    'https://[::ffff:127.0.0.1]/',
  ])('rejects %s', (url) => expect(checkUrl(url)).not.toBeNull());

  it('accepts a normal https URL', () => {
    expect(checkUrl('https://example.com/hook')).toBeNull();
  });

  // A fake resolver plays the attacker's DNS server
  it.each([
    [['10.0.0.1']], [['8.8.8.8', '127.0.0.1']], [['169.254.169.254']],
  ])('refuses a name resolving to %j', (ips) => {
    const lookup = guardedLookup((_h, _o, done) =>
      done(null, ips.map((address) => ({ address, family: 4 }))));
    let error: unknown;
    lookup('evil.example', {}, (err) => { error = err; });
    expect(isBlocked(error)).toBe(true);
  });
});
````

## File: .gitattributes
````
* text=auto eol=lf
````

## File: docker-compose.full.yml
````yaml
# Local demo only. Private destinations are allowed: never run this on a public host.
name: hookrelay-demo

x-app: &app
  build: .
  environment:
    NODE_ENV: development
    DATABASE_URL: postgres://hookrelay:hookrelay@postgres:5432/hookrelay
    ENDPOINT_ENCRYPTION_KEY: ${ENDPOINT_ENCRYPTION_KEY:?put ENDPOINT_ENCRYPTION_KEY in .env}
    ALLOW_PRIVATE_DESTINATIONS: "true"

services:
  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: hookrelay
      POSTGRES_PASSWORD: hookrelay
      POSTGRES_DB: hookrelay
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U hookrelay -d hookrelay"]
      interval: 3s
      retries: 10
  setup:
    <<: *app
    command: ["sh", "-c", "node dist/db/migrate.js && node dist/db/seed-demo.js"]
    depends_on:
      postgres: { condition: service_healthy }
  api:
    <<: *app
    ports: ["127.0.0.1:3000:3000"]
    depends_on:
      setup: { condition: service_completed_successfully }
  worker:
    <<: *app
    command: ["node", "dist/worker.js"]
    depends_on:
      setup: { condition: service_completed_successfully }
  receiver:
    build: { context: ., target: build }
    command: ["npx", "tsx", "test-receiver/start.ts", "whsec_demo_only", "${RECEIVER_MODE:-200}"]
````

## File: drizzle.config.ts
````typescript
import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL! },
});
````

## File: tsconfig.json
````json
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "rootDir": "src",
    "outDir": "dist",
    "strict": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
````

## File: vitest.failure.config.ts
````typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/failure/**/*.test.ts'],
    globalSetup: 'tests/integration/setup.ts',
    fileParallelism: false,
    testTimeout: 60_000,
  },
});
````

## File: vitest.integration.config.ts
````typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.ts'],
    globalSetup: 'tests/integration/setup.ts',
    fileParallelism: false,
  },
});
````

## File: src/api/routes/deliveries.ts
````typescript
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { deliveries, deliveryAttempts } from '../../db/schema.js';
import { tenantAuth } from '../../modules/tenants/require-tenant.js';

const params = z.object({ id: z.uuid() });
const query = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.uuid().optional(),
  status: z.enum(['queued', 'processing', 'retry_scheduled', 'delivered', 'dead_lettered']).optional(),
});
const replayBody = z.strictObject({ reason: z.string().max(200).optional() }).optional();
const publicFields = {
  id: deliveries.id,
  eventId: deliveries.eventId,
  endpointId: deliveries.endpointId,
  status: deliveries.status,
  attemptsCount: deliveries.attemptsCount,
  nextAttemptAt: deliveries.nextAttemptAt,
  createdAt: deliveries.createdAt,
};

export function deliveryRoutes(app: FastifyInstance, db: NodePgDatabase) {
  const { onRequest, tenantOf } = tenantAuth(db);
  const owned = (id: string, tenantId: string) =>
    and(eq(deliveries.id, id), eq(deliveries.tenantId, tenantId));

  app.get('/api/v1/deliveries', { onRequest }, async (request, reply) => {
    const q = query.safeParse(request.query);
    if (!q.success) return reply.code(422).send({ error: 'invalid_query' });
    const { limit, cursor, status } = q.data;
    const tenantId = tenantOf(request);
    // Keyset pagination. The database reads the cursor row, so no precision is lost.
    const afterCursor = cursor
      ? sql`(${deliveries.createdAt}, ${deliveries.id}) <
          (SELECT created_at, id FROM deliveries WHERE id = ${cursor} AND tenant_id = ${tenantId})`
      : undefined;
    const rows = await db.select(publicFields).from(deliveries)
      .where(and(
        eq(deliveries.tenantId, tenantId),
        status ? eq(deliveries.status, status) : undefined,
        afterCursor,
      ))
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  });

  app.get('/api/v1/deliveries/:id', { onRequest }, async (request, reply) => {
    const p = params.safeParse(request.params);
    const [row] = p.success
      ? await db.select(publicFields).from(deliveries).where(owned(p.data.id, tenantOf(request)))
      : [];
    return row ?? reply.code(404).send({ error: 'not_found' });
  });

  app.get('/api/v1/deliveries/:id/attempts', { onRequest }, async (request, reply) => {
    const p = params.safeParse(request.params);
    const [found] = p.success
      ? await db.select({ id: deliveries.id }).from(deliveries).where(owned(p.data.id, tenantOf(request)))
      : [];
    if (!found) return reply.code(404).send({ error: 'not_found' });
    const items = await db.select().from(deliveryAttempts)
      .where(eq(deliveryAttempts.deliveryId, found.id))
      .orderBy(asc(deliveryAttempts.attemptNumber));
    return { items };
  });

  app.post('/api/v1/deliveries/:id/replay', { onRequest }, async (request, reply) => {
    const p = params.safeParse(request.params);
    if (!p.success) return reply.code(404).send({ error: 'not_found' });
    const body = replayBody.safeParse(request.body ?? undefined);
    if (!body.success) return reply.code(422).send({ error: 'invalid_body' });
    const where = owned(p.data.id, tenantOf(request));
    // One conditional UPDATE, so two replays at once cannot both succeed
    const [replayed] = await db.update(deliveries)
      .set({ status: 'queued', runAttempts: 0, nextAttemptAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(where, eq(deliveries.status, 'dead_lettered')))
      .returning({ id: deliveries.id });
    if (replayed) {
      request.log.info({ deliveryId: replayed.id, reason: body.data?.reason }, 'delivery replayed');
      return reply.code(202).send({ id: replayed.id, status: 'queued' });
    }
    const [exists] = await db.select({ id: deliveries.id }).from(deliveries).where(where);
    return exists
      ? reply.code(409).send({ error: 'not_dead_lettered' })
      : reply.code(404).send({ error: 'not_found' });
  });
}
````

## File: src/api/routes/events.ts
````typescript
import { and, desc, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { events } from '../../db/schema.js';
import { createRateLimiter } from '../rate-limit.js';
import { eventBody, ingestEvent } from '../../modules/events/ingest.js';
import { tenantAuth } from '../../modules/tenants/require-tenant.js';

const params = z.object({ id: z.uuid() });
const query = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.uuid().optional(),
});
const summary = {
  id: events.id, type: events.eventType,
  occurredAt: events.occurredAt, receivedAt: events.receivedAt,
};

export function eventRoutes(app: FastifyInstance, db: NodePgDatabase, perMinute = 600) {
  const takeToken = createRateLimiter(perMinute);
  const { onRequest, tenantOf } = tenantAuth(db);

  app.post('/api/v1/events', {
    bodyLimit: 256 * 1024,
    // Runs before the body is read, so strangers cannot make us parse anything
    // Authenticate first, then count the request against that tenant
    onRequest: [onRequest, async (request, reply) => {
      const wait = takeToken(tenantOf(request));
      if (wait) return reply.code(429).header('retry-after', wait).send({ error: 'rate_limited' });
    }],
  }, async (request, reply) => {
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 1 || key.length > 255) {
      return reply.code(422).send({ error: 'idempotency_key_required' });
    }
    const body = eventBody.safeParse(request.body);
    if (!body.success) {
      return reply.code(422).send({ error: 'invalid_body', issues: body.error.issues });
    }

    const result = await ingestEvent(db, tenantOf(request), key, body.data);
    if (result.kind === 'conflict') {
      return reply.code(409).send({ error: 'idempotency_key_reused' });
    }
    request.log.info({ tenant_id: tenantOf(request), event_id: result.id }, 'event accepted');
    return reply.code(202).send({ id: result.id, duplicate: result.kind === 'duplicate' });
  });

  app.get('/api/v1/events', { onRequest }, async (request, reply) => {
    const q = query.safeParse(request.query);
    if (!q.success) return reply.code(422).send({ error: 'invalid_query' });
    const { limit, cursor } = q.data;
    const tenantId = tenantOf(request);
    const afterCursor = cursor
      ? sql`(${events.receivedAt}, ${events.id}) <
          (SELECT received_at, id FROM events WHERE id = ${cursor} AND tenant_id = ${tenantId})`
      : undefined;
    const rows = await db.select(summary).from(events)
      .where(and(eq(events.tenantId, tenantId), afterCursor))
      .orderBy(desc(events.receivedAt), desc(events.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  });

  app.get('/api/v1/events/:id', { onRequest }, async (request, reply) => {
    const p = params.safeParse(request.params);
    const [row] = p.success
      ? await db.select({ ...summary, data: events.payload }).from(events)
        .where(and(eq(events.id, p.data.id), eq(events.tenantId, tenantOf(request))))
      : [];
    return row ?? reply.code(404).send({ error: 'not_found' });
  });
}
````

## File: src/db/migrations/meta/_journal.json
````json
{
  "version": "7",
  "dialect": "postgresql",
  "entries": [
    {
      "idx": 0,
      "version": "7",
      "when": 1797883256955,
      "tag": "0000_pink_lionheart",
      "breakpoints": true
    },
    {
      "idx": 1,
      "version": "7",
      "when": 1797883956311,
      "tag": "0001_brief_hellfire_club",
      "breakpoints": true
    }
  ]
}
````

## File: src/db/client.ts
````typescript
import pg from 'pg';

export function createPool(connectionString: string, max = 10): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 2000,
    idleTimeoutMillis: 30_000,
    query_timeout: 5000,
  });
  // An idle client can fail (e.g. Postgres restarts). Without this, Node crashes.
  pool.on('error', (err) => console.error('idle postgres client error', err.message));
  return pool;
}
````

## File: src/db/schema.ts
````typescript
import { sql } from 'drizzle-orm';
import {
  pgTable, uuid, text, timestamp, jsonb, integer,
  uniqueIndex, index, unique, check, foreignKey,
} from 'drizzle-orm/pg-core';

const tz = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid('id').primaryKey().defaultRandom();
const tenantId = () => uuid('tenant_id').notNull().references(() => tenants.id);
const createdAt = () => tz('created_at').notNull().defaultNow();

export const tenants = pgTable('tenants', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const apiKeys = pgTable('api_keys', {
  id: id(),
  tenantId: tenantId(),
  keyPrefix: text('key_prefix').notNull(),
  keyHash: text('key_hash').notNull(),
  lastUsedAt: tz('last_used_at'),
  revokedAt: tz('revoked_at'),
  createdAt: createdAt(),
}, (t) => [index('api_keys_prefix_idx').on(t.keyPrefix)]);

export const endpoints = pgTable('endpoints', {
  id: id(),
  tenantId: tenantId(),
  url: text('url').notNull(),
  status: text('status').notNull().default('active'),
  eventTypes: text('event_types').array().notNull().default(sql`'{}'`),
  encryptedSecret: text('encrypted_secret').notNull(),
  timeoutMs: integer('timeout_ms').notNull().default(10000),
  createdAt: createdAt(),
  updatedAt: tz('updated_at').notNull().defaultNow(),
}, (t) => [
  unique('endpoints_tenant_id_uq').on(t.tenantId, t.id),
  index('endpoints_tenant_status_idx').on(t.tenantId, t.status),
  check('endpoints_timeout_positive', sql`${t.timeoutMs} > 0`),
  check('endpoints_status_valid', sql`${t.status} IN ('active','paused')`),
]);

export const events = pgTable('events', {
  id: id(),
  tenantId: tenantId(),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').notNull(),
  payloadHash: text('payload_hash').notNull(),
  idempotencyKey: text('idempotency_key'),
  occurredAt: tz('occurred_at').notNull(),
  receivedAt: tz('received_at').notNull().defaultNow(),
}, (t) => [
  unique('events_tenant_id_uq').on(t.tenantId, t.id),
  // NULL keys never conflict in Postgres, which is what we want
  uniqueIndex('events_tenant_idem_uq').on(t.tenantId, t.idempotencyKey),
  index('events_tenant_received_idx').on(t.tenantId, t.receivedAt.desc(), t.id.desc()),
]);

export const outboxMessages = pgTable('outbox_messages', {
  id: id(),
  tenantId: tenantId(),
  eventId: uuid('event_id').notNull().unique(),
  createdAt: createdAt(),
  publishedAt: tz('published_at'),
}, (t) => [
  foreignKey({
    name: 'outbox_event_same_tenant_fk',
    columns: [t.tenantId, t.eventId],
    foreignColumns: [events.tenantId, events.id],
  }),
  index('outbox_unpublished_idx').on(t.createdAt).where(sql`${t.publishedAt} IS NULL`),
]);

export const deliveries = pgTable('deliveries', {
  id: id(),
  tenantId: tenantId(),
  eventId: uuid('event_id').notNull(),
  endpointId: uuid('endpoint_id').notNull(),
  status: text('status').notNull().default('queued'),
  nextAttemptAt: tz('next_attempt_at').notNull().defaultNow(),
  attemptsCount: integer('attempts_count').notNull().default(0),
  runAttempts: integer('run_attempts').notNull().default(0), // resets on replay
  lockedUntil: tz('locked_until'),
  lockToken: uuid('lock_token'),
  endpointUrl: text('endpoint_url').notNull(), // snapshot at fan-out time
  timeoutMs: integer('timeout_ms').notNull(), // snapshot at fan-out time
  createdAt: createdAt(),
  updatedAt: tz('updated_at').notNull().defaultNow(),
}, (t) => [
  // Composite keys: a delivery cannot mix two tenants' data
  foreignKey({
    name: 'deliveries_event_same_tenant_fk',
    columns: [t.tenantId, t.eventId],
    foreignColumns: [events.tenantId, events.id],
  }),
  foreignKey({
    name: 'deliveries_endpoint_same_tenant_fk',
    columns: [t.tenantId, t.endpointId],
    foreignColumns: [endpoints.tenantId, endpoints.id],
  }),
  uniqueIndex('deliveries_event_endpoint_uq').on(t.eventId, t.endpointId),
  index('deliveries_due_idx').on(t.nextAttemptAt)
    .where(sql`${t.status} IN ('queued','retry_scheduled')`),
  index('deliveries_lease_idx').on(t.lockedUntil).where(sql`${t.status} = 'processing'`),
  index('deliveries_tenant_created_idx').on(t.tenantId, t.createdAt.desc(), t.id.desc()),
  check('deliveries_attempts_nonneg', sql`${t.attemptsCount} >= 0`),
  check('deliveries_status_valid', sql`${t.status} IN
    ('queued','processing','retry_scheduled','delivered','dead_lettered','cancelled')`),
]);

export const deliveryAttempts = pgTable('delivery_attempts', {
  id: id(),
  deliveryId: uuid('delivery_id').notNull().references(() => deliveries.id),
  attemptNumber: integer('attempt_number').notNull(),
  startedAt: tz('started_at').notNull(),
  finishedAt: tz('finished_at'),
  statusCode: integer('status_code'),
  errorCode: text('error_code'),
  responseExcerpt: text('response_excerpt'),
  durationMs: integer('duration_ms'),
  outcome: text('outcome').notNull(),
}, (t) => [
  uniqueIndex('attempts_delivery_num_uq').on(t.deliveryId, t.attemptNumber),
]);
````

## File: src/db/seed.ts
````typescript
import { drizzle } from 'drizzle-orm/node-postgres';
import { generateApiKey } from '../modules/tenants/api-keys.js';
import { loadEnv } from '../config/env.js';
import { createPool } from './client.js';
import { apiKeys, tenants } from './schema.js';

const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('Seeding is for local development only');

const pool = createPool(env.DATABASE_URL);
const db = drizzle(pool);
const { rawKey, keyPrefix, keyHash } = generateApiKey();

try {
  const seeded = await db.transaction(async (tx) => {
    if ((await tx.select().from(tenants).limit(1)).length > 0) return false;
    const [tenant] = await tx.insert(tenants).values({ name: 'Local tenant' }).returning();
    await tx.insert(apiKeys).values({
      tenantId: tenant!.id,
      keyPrefix,
      keyHash,
    });
    return true;
  });
  // Print only after the commit, so we never show a key that was rolled back
  console.log(seeded ? `API key (shown once): ${rawKey}` : 'Database is not empty, nothing seeded.');
} finally {
  await pool.end();
}
````

## File: src/modules/deliveries/retry.ts
````typescript
export type RetryConfig = {
  maxAttempts: number;
  baseMs: number;
  capMs: number;
  retryAfterCapMs: number;
};

export type Result = { statusCode: number | null; retryAfter: string | null; excerpt?: string };

// No status code means a timeout or network error, which is worth retrying
export function classify(statusCode: number | null): 'success' | 'retry' | 'fail' {
  if (statusCode === null) return 'retry';
  if (statusCode >= 200 && statusCode < 300) return 'success';
  if (statusCode >= 500 || [408, 425, 429].includes(statusCode)) return 'retry';
  return 'fail';
}

// Accepts seconds ("120") or a standard HTTP date. Anything else is ignored.
export function parseRetryAfter(value: string | null, nowMs: number): number | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  if (!/^\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - nowMs);
}

// Full jitter: a random wait between 0 and the exponential ceiling
export function backoffMs(attempt: number, config: RetryConfig, random: number): number {
  return Math.floor(random * Math.min(config.capMs, config.baseMs * 2 ** (attempt - 1)));
}

// Time and randomness are inputs, so tests are exact
export function decide(
  result: Result, runAttempt: number, config: RetryConfig, nowMs: number, random: number,
) {
  const kind = classify(result.statusCode);
  if (kind === 'success') return { status: 'delivered' as const, delayMs: 0 };
  if (kind === 'fail' || runAttempt >= config.maxAttempts) {
    return { status: 'dead_lettered' as const, delayMs: 0 };
  }
  const asked = parseRetryAfter(result.retryAfter, nowMs);
  return {
    status: 'retry_scheduled' as const,
    delayMs: asked === null
      ? backoffMs(runAttempt, config, random)
      : Math.min(asked, config.retryAfterCapMs),
  };
}
````

## File: src/modules/security/http-client.ts
````typescript
import { Agent, request } from 'undici';
import { BlockedDestination, checkUrl, guardedLookup } from './ssrf.js';

const guarded = new Agent({ connect: { lookup: guardedLookup() } });
const open = new Agent(); // local development only

// undici's request() does not follow redirects
export async function postWebhook(
  url: string, headers: Record<string, string>, body: string,
  timeoutMs: number, allowPrivate: boolean,
) {
  // IP literals skip DNS lookup, so they must be checked here
  const problem = checkUrl(url, allowPrivate);
  if (problem) throw new BlockedDestination(problem);
  const response = await request(url, {
    method: 'POST', headers, body,
    dispatcher: allowPrivate ? open : guarded,
    signal: AbortSignal.timeout(timeoutMs),
  });
  // Keep a short excerpt for debugging. A broken body must not undo a received status.
  let excerpt = '';
  try {
    for await (const chunk of response.body) {
      excerpt += String(chunk);
      if (excerpt.length >= 500) break;
    }
  } catch { /* status already received */ }
  const retryAfter = response.headers['retry-after'];
  return {
    statusCode: response.statusCode,
    excerpt: excerpt.slice(0, 500).replaceAll('\0', ''), // Postgres text rejects NUL
    retryAfter: typeof retryAfter === 'string' ? retryAfter : null,
  };
}
````

## File: src/modules/tenants/auth.ts
````typescript
import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { apiKeys } from '../../db/schema.js';

// Returns the key's id and tenant, or null.
export async function findApiKey(db: NodePgDatabase, header: string | undefined) {
  const rawKey = header?.match(/^Bearer (hr_live_[0-9a-f]{64})$/)?.[1];
  if (!rawKey) return null;

  const hash = createHash('sha256').update(rawKey).digest();
  // The prefix narrows the search. Several keys may share it, so compare each.
  const rows = await db.select().from(apiKeys)
    .where(and(eq(apiKeys.keyPrefix, rawKey.slice(0, 12)), isNull(apiKeys.revokedAt)));
  const match = rows.find((row) => timingSafeEqual(Buffer.from(row.keyHash, 'hex'), hash));
  return match ? { id: match.id, tenantId: match.tenantId } : null;
}
````

## File: src/modules/tenants/require-tenant.ts
````typescript
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { findApiKey } from './auth.js';

export function tenantAuth(db: NodePgDatabase) {
  const keys = new WeakMap<FastifyRequest, { id: string; tenantId: string }>();
  return {
    onRequest: async (request: FastifyRequest, reply: FastifyReply) => {
      const key = await findApiKey(db, request.headers.authorization);
      if (!key) return reply.code(401).send({ error: 'invalid_api_key' });
      keys.set(request, key);
    },
    tenantOf: (request: FastifyRequest) => keys.get(request)!.tenantId,
    keyIdOf: (request: FastifyRequest) => keys.get(request)!.id,
  };
}
````

## File: test-receiver/start.ts
````typescript
import { createReceiver } from './receiver.js';

const [secret, mode = '200'] = process.argv.slice(2);
if (!secret) throw new Error('Usage: npm run receiver -- <secret> [200|500|429|hang|slow|recover]');
createReceiver(secret, mode, console.log).listen(4000, () => console.log(`receiver on :4000, mode ${mode}`));
````

## File: tests/unit/env.test.ts
````typescript
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const DATABASE_URL = 'postgres://u:p@localhost:5433/db';
const base = { DATABASE_URL, ENDPOINT_ENCRYPTION_KEY: 'a'.repeat(64) };

describe('loadEnv', () => {
  it('applies defaults', () => {
    expect(loadEnv(base).PORT).toBe(3000);
  });
  it('fails fast without DATABASE_URL', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });
  it('rejects a non-postgres URL', () => {
    expect(() => loadEnv({ ...base, DATABASE_URL: 'http://example.com' })).toThrow();
  });
});
````

## File: .dockerignore
````
node_modules
dist
.env
.git
dashboard
````

## File: .gitignore
````
node_modules/
dist/
.env
*.log
HookRelay Handbook modified.pdf
````

## File: .nvmrc
````
22
````

## File: Dockerfile
````dockerfile
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY test-receiver ./test-receiver
RUN npm run build && cp -r src/db/migrations dist/db/migrations

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER node
CMD ["node", "dist/api/server.js"]
````

## File: src/api/server.ts
````typescript
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnv } from '../config/env.js';
import { createPool } from '../db/client.js';
import { buildApp } from './app.js';

const env = loadEnv();
const pool = createPool(env.DATABASE_URL, env.DB_POOL_MAX);
const app = buildApp(() => pool.query('SELECT 1'), { logger: { level: env.LOG_LEVEL } }, drizzle(pool), {
  encryptionKey: env.ENDPOINT_ENCRYPTION_KEY,
  allowPrivate: env.ALLOW_PRIVATE_DESTINATIONS,
  maxEndpoints: env.MAX_ENDPOINTS_PER_TENANT,
}, env.METRICS_TOKEN, env.RATE_LIMIT_PER_MINUTE);

async function shutdown(signal: string) {
  app.log.info({ signal }, 'shutting down');
  await app.close(); // stop taking requests, finish in-flight ones
  await pool.end(); // then release database connections
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: env.PORT, host: '0.0.0.0' });
````

## File: tests/integration/delivery.test.ts
````typescript
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import * as s from '../../src/db/schema.js';
import { encryptSecret } from '../../src/modules/security/crypto.js';
import { claim, deliver } from '../../src/workers/delivery.js';
import { fanOut } from '../../src/workers/fanout.js';
import { createReceiver } from '../../test-receiver/receiver.js';
import { TEST_DATABASE_URL } from './db-url.js';

const KEY = 'a'.repeat(64);
const CONFIG = { allowPrivate: true, maxAttempts: 3, baseMs: 0, capMs: 0, retryAfterCapMs: 3_600_000 };
const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const servers: ReturnType<typeof createReceiver>[] = [];

beforeEach(() => pool.query('TRUNCATE tenants CASCADE'));
afterAll(async () => {
  servers.forEach((srv) => { srv.closeAllConnections(); srv.close(); });
  await pool.end();
});

async function setup(mode: string | (() => string), eventTypes: string[] = []) {
  const server = createReceiver('secret', mode);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, done));
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const tenantId = tenant!.id;
  await db.insert(s.endpoints).values({
    tenantId,
    eventTypes,
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    encryptedSecret: encryptSecret('secret', KEY),
    timeoutMs: 500,
  });
  const [event] = await db.insert(s.events).values({
    tenantId, eventType: 'order.paid', payload: { n: 1 }, payloadHash: 'h',
    idempotencyKey: randomUUID(), occurredAt: new Date(),
  }).returning();
  await db.insert(s.outboxMessages).values({ tenantId, eventId: event!.id });
}

const all = () => db.select().from(s.deliveries);
const runOne = async () => deliver(db, KEY, (await claim(db))!, CONFIG);

describe('fan-out and delivery', () => {
  it('creates one delivery even with two fan-outs at once', async () => {
    await setup('200');
    await Promise.all([fanOut(db), fanOut(db)]);
    expect(await all()).toHaveLength(1);
  });

  it('skips endpoints that did not ask for the event type', async () => {
    await setup('200', ['user.created']);
    await fanOut(db);
    expect(await all()).toHaveLength(0);
  });

  it('gives a delivery to only one of two workers', async () => {
    await setup('200');
    await fanOut(db);
    const claims = await Promise.all([claim(db), claim(db)]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it.each([
    ['200', 'delivered', 200, null],
    ['500', 'retry_scheduled', 500, null],
    ['hang', 'retry_scheduled', null, 'timeout'],
  ])('records a %s receiver', async (mode, status, statusCode, errorCode) => {
    await setup(mode);
    await fanOut(db);
    expect(await runOne()).toBe(status);
    const [attempt] = await db.select().from(s.deliveryAttempts);
    expect(attempt).toMatchObject({ statusCode, errorCode, attemptNumber: 1 });
  });

  it('ignores a worker that lost its lease', async () => {
    await setup('200');
    await fanOut(db);
    const old = (await claim(db))!;
    await pool.query("UPDATE deliveries SET locked_until = now() - interval '1 second'");
    const fresh = (await claim(db))!;
    expect(await deliver(db, KEY, old, CONFIG)).toBe('stale');
    expect(await deliver(db, KEY, fresh, CONFIG)).toBe('delivered');
  });

  it('recovers from 500 then 200 and keeps both attempts', async () => {
    let mode = '500';
    await setup(() => mode);
    await fanOut(db);
    expect(await runOne()).toBe('retry_scheduled');
    mode = '200';
    expect(await runOne()).toBe('delivered');
    expect(await db.select().from(s.deliveryAttempts)).toHaveLength(2);
  });

  it('waits as long as Retry-After asks', async () => {
    await setup('429');
    await fanOut(db);
    await runOne();
    // Measured inside Postgres, so clock differences do not matter
    const { rows } = await pool.query(
      'SELECT EXTRACT(EPOCH FROM next_attempt_at - updated_at)::int AS wait FROM deliveries');
    expect(rows[0].wait).toBe(120);
  });

  it('dead-letters a 400 at once', async () => {
    await setup('400');
    await fanOut(db);
    expect(await runOne()).toBe('dead_lettered');
    expect(await claim(db)).toBeNull();
  });

  it('dead-letters when the retry budget is used up', async () => {
    await setup('500');
    await fanOut(db);
    expect(await runOne()).toBe('retry_scheduled');
    expect(await runOne()).toBe('retry_scheduled');
    expect(await runOne()).toBe('dead_lettered');
    expect(await db.select().from(s.deliveryAttempts)).toHaveLength(3);
  });

  it('does not follow a redirect', async () => {
    await setup('302');
    await fanOut(db);
    expect(await runOne()).toBe('dead_lettered');
  });

  it('dead-letters a private destination without calling it', async () => {
    let calls = 0;
    await setup(() => { calls++; return '200'; });
    await fanOut(db);
    const claimed = (await claim(db))!;
    expect(await deliver(db, KEY, claimed, { ...CONFIG, allowPrivate: false })).toBe('dead_lettered');
    const [attempt] = await db.select().from(s.deliveryAttempts);
    expect(attempt!.errorCode).toBe('BLOCKED_DESTINATION');
    expect(calls).toBe(0);
  });
});
````

## File: docker-compose.yml
````yaml
x-app: &app
  build: .
  environment:
    DATABASE_URL: postgres://hookrelay:hookrelay@postgres:5432/hookrelay
    ENDPOINT_ENCRYPTION_KEY: ${ENDPOINT_ENCRYPTION_KEY:-}
  depends_on:
    postgres:
      condition: service_healthy

services:
  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: hookrelay
      POSTGRES_PASSWORD: hookrelay # local development only
      POSTGRES_DB: hookrelay
    ports:
      - "127.0.0.1:5433:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U hookrelay -d hookrelay"]
      interval: 3s
      retries: 10

  api:
    build: .
    env_file: .env
    <<: *app
    ports:
      - "127.0.0.1:3000:3000"

  worker:
    build: .
    env_file: .env
    <<: *app
    command: ["node", "dist/worker.js"]

volumes:
  pgdata:
````

## File: docs/decisions.md
````markdown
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
````

## File: src/api/app.ts
````typescript
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { apiKeyRoutes } from './routes/api-keys.js';
import { endpointRoutes, type EndpointConfig } from './routes/endpoints.js';
import { deliveryRoutes } from './routes/deliveries.js';
import { eventRoutes } from './routes/events.js';
import { metricsRoutes } from './routes/metrics.js';
import { healthRoutes, type DbCheck } from './routes/health.js';

export function buildApp(checkDb: DbCheck, options: FastifyServerOptions = {}, db?: NodePgDatabase,
  endpointConfig?: EndpointConfig,
  metricsToken?: string,
  eventsPerMinute?: number,
) {
  const app = Fastify(options);
  healthRoutes(app, checkDb);
  if (db) {
    eventRoutes(app, db, eventsPerMinute);
    deliveryRoutes(app, db);
    if (metricsToken) metricsRoutes(app, db, metricsToken);
    apiKeyRoutes(app, db);
    if (endpointConfig) endpointRoutes(app, db, endpointConfig);
  }
  return app;
}
````

## File: src/config/env.ts
````typescript
import { z } from 'zod';

const schema = z.object({
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(600),
  DELIVERY_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(1),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  METRICS_TOKEN: z.string().min(16).or(z.literal('').transform(() => undefined)).optional(),
  ALLOW_PRIVATE_DESTINATIONS: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  MAX_ENDPOINTS_PER_TENANT: z.coerce.number().int().min(1).default(20),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  ENDPOINT_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters'),
  DELIVERY_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(8),
  DELIVERY_RETRY_BASE_MS: z.coerce.number().int().min(0).default(1000),
  DELIVERY_RETRY_CAP_MS: z.coerce.number().int().min(0).default(300_000),
  DELIVERY_RETRY_AFTER_CAP_MS: z.coerce.number().int().min(0).default(3_600_000),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  if (result.data.ALLOW_PRIVATE_DESTINATIONS && result.data.NODE_ENV === 'production') {
    throw new Error('ALLOW_PRIVATE_DESTINATIONS cannot be true in production');
  }
  return result.data;
}
````

## File: src/workers/delivery.ts
````typescript
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { deliveries, deliveryAttempts, endpoints, events } from '../db/schema.js';
import { classify, decide, type Result, type RetryConfig } from '../modules/deliveries/retry.js';
import { postWebhook } from '../modules/security/http-client.js';
import { isBlocked } from '../modules/security/ssrf.js';
import { decryptSecret, sign } from '../modules/security/crypto.js';

const after = (seconds: number) => sql`now() + make_interval(secs => ${seconds})`;

// Short transaction: pick one due delivery and lease it
export function claim(db: NodePgDatabase) {
  return db.transaction(async (tx) => {
    const [due] = await tx.select().from(deliveries)
      .where(or(
        and(inArray(deliveries.status, ['queued', 'retry_scheduled']), lte(deliveries.nextAttemptAt, sql`now()`)),
        and(eq(deliveries.status, 'processing'), lt(deliveries.lockedUntil, sql`now()`)),
      ))
      .orderBy(asc(deliveries.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!due) return null;

    const [leased] = await tx.update(deliveries).set({
      status: 'processing',
      lockToken: randomUUID(),
      lockedUntil: after(Math.ceil(due.timeoutMs / 1000) + 30),
      updatedAt: sql`now()`,
    }).where(eq(deliveries.id, due.id)).returning();
    return leased!;
  });
}

type Claimed = NonNullable<Awaited<ReturnType<typeof claim>>>;

async function send(
  db: NodePgDatabase, key: string, d: Claimed, allowPrivate: boolean,
): Promise<Result> {
  const [event] = await db.select().from(events).where(eq(events.id, d.eventId));
  const [endpoint] = await db.select().from(endpoints).where(eq(endpoints.id, d.endpointId));
  const body = JSON.stringify({
    id: event!.id, type: event!.eventType, occurredAt: event!.occurredAt, data: event!.payload,
  });
  const timestamp = Math.floor(Date.now() / 1000);
  return postWebhook(d.endpointUrl, {
    'content-type': 'application/json',
    'x-hookrelay-delivery': d.id,
    'x-hookrelay-timestamp': String(timestamp),
    'x-hookrelay-signature': sign(decryptSecret(endpoint!.encryptedSecret, key), timestamp, body),
  }, body, d.timeoutMs, allowPrivate);
}

export async function deliver(db: NodePgDatabase, key: string, d: Claimed,
  config: RetryConfig & { allowPrivate: boolean },
) {
  const startedAt = new Date();
  let result: Result = { statusCode: null, retryAfter: null };
  let errorCode: string | null = null;
  try {
    result = await send(db, key, d, config.allowPrivate);
  } catch (err) {
    errorCode = isBlocked(err) ? 'BLOCKED_DESTINATION'
      : (err as Error).name === 'TimeoutError' ? 'timeout' : 'request_failed';
  }
  const finishedAt = new Date();
  const { statusCode } = result;
  const attemptNumber = d.attemptsCount + 1;
  const { status, delayMs } = errorCode === 'BLOCKED_DESTINATION'
    ? { status: 'dead_lettered' as const, delayMs: 0 } // never retried
    : decide(result, d.runAttempts + 1, config, finishedAt.getTime(), Math.random());

  return db.transaction(async (tx) => {
    const updated = await tx.update(deliveries).set({
      status,
      attemptsCount: attemptNumber,
      runAttempts: d.runAttempts + 1,
      nextAttemptAt: after(delayMs / 1000),
      lockToken: null,
      lockedUntil: null,
      updatedAt: sql`now()`,
    }).where(and(eq(deliveries.id, d.id), eq(deliveries.lockToken, d.lockToken!)))
      .returning({ id: deliveries.id });
    if (updated.length === 0) return 'stale' as const; // another worker owns it now

    await tx.insert(deliveryAttempts).values({
      deliveryId: d.id, attemptNumber, startedAt, finishedAt, statusCode, errorCode,
      responseExcerpt: result.excerpt || null,
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      outcome: classify(statusCode) === 'success' ? 'success' : 'failure',
    });
    return status;
  });
}
````

## File: src/worker.ts
````typescript
import { setTimeout as sleep } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import { loadEnv } from './config/env.js';
import { createPool } from './db/client.js';
import { claim, deliver } from './workers/delivery.js';
import { fanOut } from './workers/fanout.js';

const env = loadEnv();
const log = pino({ level: env.LOG_LEVEL });
const pool = createPool(env.DATABASE_URL, env.DB_POOL_MAX);
const db = drizzle(pool);
const stop = new AbortController();
const retry = {
  allowPrivate: env.ALLOW_PRIVATE_DESTINATIONS,
  maxAttempts: env.DELIVERY_MAX_ATTEMPTS,
  baseMs: env.DELIVERY_RETRY_BASE_MS,
  capMs: env.DELIVERY_RETRY_CAP_MS,
  retryAfterCapMs: env.DELIVERY_RETRY_AFTER_CAP_MS,
};

process.once('SIGTERM', () => stop.abort());
process.once('SIGINT', () => stop.abort());

// Repeats a step until shutdown, resting only when there is nothing to do
async function loop(step: () => Promise<boolean>) {
  while (!stop.signal.aborted) {
    let busy = false;
    try {
      busy = await step();
    } catch (err) {
      log.error({ err }, 'worker error');
    }
    if (!busy) await sleep(500, undefined, { signal: stop.signal }).catch(() => {});
  }
}

async function deliverNext() {
  const delivery = await claim(db);
  if (!delivery) return false;
  const result = await deliver(db, env.ENDPOINT_ENCRYPTION_KEY, delivery, retry);
  log.info({
    tenant_id: delivery.tenantId,
    event_id: delivery.eventId,
    delivery_id: delivery.id,
    attempt_number: delivery.attemptsCount + 1,
    result,
  }, 'delivery attempt finished');
  return true;
}

log.info('worker started');

// One fan-out loop plus independent delivery slots: a slow receiver blocks only its slot
await Promise.all([
  loop(async () => (await fanOut(db)) > 0),
  ...Array.from({ length: env.DELIVERY_CONCURRENCY }, () => loop(deliverNext)),
]);

await pool.end();
log.info('worker stopped');
````

## File: test-receiver/receiver.ts
````typescript
import { createServer } from 'node:http';
import { verify } from '../src/modules/security/crypto.js';

// mode: a status code, "hang" (never answer), "slow" (200 after 3 s)
// or "recover" (500 for 30 s after the first request, then 200)
export function createReceiver(secret: string, mode: string | (() => string), log: (line: string) => void = () => {}) {
  let firstAt = 0;
  return createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const valid = verify(
        secret,
        Number(req.headers['x-hookrelay-timestamp']),
        body,
        String(req.headers['x-hookrelay-signature']),
      );
      log(`signatureValid=${valid} body=${body}`);
      let current = typeof mode === 'function' ? mode() : mode;
      firstAt ||= Date.now();
      if (current === 'recover') current = Date.now() - firstAt < 30_000 ? '500' : '200';
      if (current === 'hang') return;
      const status = !valid ? 401 : current === 'slow' ? 200 : Number(current);
      const headers: Record<string, string> = {};
      if (status === 429) headers['retry-after'] = '120';
      if (status === 302) headers.location = 'http://169.254.169.254/';
      setTimeout(() => res.writeHead(status, headers).end(`receiver replied ${status}`), current === 'slow' ? 3000 : 0);
    });
  });
}
````

## File: .env.example
````
NODE_ENV=development
PORT=3000
LOG_LEVEL=info
DATABASE_URL=postgres://hookrelay:hookrelay@localhost:5433/hookrelay
# 64 hex characters, generate your own
ENDPOINT_ENCRYPTION_KEY=
DELIVERY_MAX_ATTEMPTS=8
DELIVERY_RETRY_BASE_MS=1000
DELIVERY_RETRY_CAP_MS=300000
DELIVERY_RETRY_AFTER_CAP_MS=3600000
# Local development only: lets webhooks reach localhost
ALLOW_PRIVATE_DESTINATIONS=true
MAX_ENDPOINTS_PER_TENANT=20
# Worker tuning and metrics
DELIVERY_CONCURRENCY=1
DB_POOL_MAX=10
# at least 16 characters; empty disables /metrics
METRICS_TOKEN=
# events accepted per tenant per minute, per API process
RATE_LIMIT_PER_MINUTE=600
````

## File: package.json
````json
{
  "name": "hookrelay",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "dev:api": "tsx watch --env-file=.env src/api/server.ts",
    "dev:worker": "tsx watch --env-file=.env src/worker.ts",
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run tests/unit",
    "db:generate": "drizzle-kit generate",
    "db:migrate": "drizzle-kit migrate",
    "db:seed": "tsx --env-file=.env src/db/seed.ts",
    "test:integration": "vitest run --config vitest.integration.config.ts",
    "db:seed:endpoint": "tsx --env-file=.env src/db/seed-endpoint.ts",
    "receiver": "tsx test-receiver/start.ts",
    "test:failure": "vitest run --config vitest.failure.config.ts",
    "lint": "eslint ."
  },
  "dependencies": {
    "drizzle-orm": "^0.45.4",
    "fastify": "^5.12.10",
    "pg": "^8.23.1",
    "pino": "^10.4.0",
    "undici": "^7.30.5",
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "@eslint/js": "^9.39.5",
    "@types/node": "^22.20.8",
    "@types/pg": "^8.23.1",
    "drizzle-kit": "^0.31.11",
    "eslint": "^9.39.5",
    "tsx": "^4.23.16",
    "typescript": "^5.9.3",
    "typescript-eslint": "^8.77.0",
    "vitest": "^3.2.7"
  }
}
````

## File: README.md
````markdown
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
````
