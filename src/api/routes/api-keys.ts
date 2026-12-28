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
