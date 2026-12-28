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
