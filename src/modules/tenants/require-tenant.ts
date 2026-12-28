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
