import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyInstance } from 'fastify';
import { eventBody, ingestEvent } from '../../modules/events/ingest.js';
import { findTenantId } from '../../modules/tenants/auth.js';

export function eventRoutes(app: FastifyInstance, db: NodePgDatabase) {
  const tenants = new WeakMap<object, string>();

  app.post('/api/v1/events', {
    bodyLimit: 256 * 1024,
    // Runs before the body is read, so strangers cannot make us parse anything
    onRequest: async (request, reply) => {
      const tenantId = await findTenantId(db, request.headers.authorization);
      if (!tenantId) return reply.code(401).send({ error: 'invalid_api_key' });
      tenants.set(request, tenantId);
    },
  }, async (request, reply) => {
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 1 || key.length > 255) {
      return reply.code(422).send({ error: 'idempotency_key_required' });
    }
    const body = eventBody.safeParse(request.body);
    if (!body.success) {
      return reply.code(422).send({ error: 'invalid_body', issues: body.error.issues });
    }

    const result = await ingestEvent(db, tenants.get(request)!, key, body.data);
    if (result.kind === 'conflict') {
      return reply.code(409).send({ error: 'idempotency_key_reused' });
    }
    return reply.code(202).send({ id: result.id, duplicate: result.kind === 'duplicate' });
  });
}
