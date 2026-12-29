import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import Fastify, { type FastifyError, type FastifyServerOptions } from 'fastify';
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
  // Before the routes: log the real error, send the client a generic one
  app.setErrorHandler((err: FastifyError, request, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 500) request.log.error({ err }, 'request failed');
    return reply.code(status).send({ error: status >= 500 ? 'internal_error' : err.code ?? 'bad_request' });
  });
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
