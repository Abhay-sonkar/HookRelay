import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';

// Swagger UI at /docs. Skipped when the spec file is not there.
export async function registerDocs(app: FastifyInstance) {
  const path = resolve('docs/openapi.json');
  if (!existsSync(path)) return;
  const { default: swagger } = await import('@fastify/swagger');
  const { default: swaggerUi } = await import('@fastify/swagger-ui');
  await app.register(swagger, { mode: 'static', specification: { path, baseDir: resolve('docs') } });
  await app.register(swaggerUi, { routePrefix: '/docs' });
}
