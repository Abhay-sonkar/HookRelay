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
