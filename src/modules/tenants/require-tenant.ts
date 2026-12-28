import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { findTenantId } from './auth.js';

export function tenantAuth(db: NodePgDatabase) {
  const tenants = new WeakMap<FastifyRequest, string>();
  return {
    onRequest: async (request: FastifyRequest, reply: FastifyReply) => {
      const tenantId = await findTenantId(db, request.headers.authorization);
      if (!tenantId) return reply.code(401).send({ error: 'invalid_api_key' });
      tenants.set(request, tenantId);
    },
    tenantOf: (request: FastifyRequest) => tenants.get(request)!,
  };
}
