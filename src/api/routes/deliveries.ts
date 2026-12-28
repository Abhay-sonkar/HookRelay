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
