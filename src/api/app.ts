import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { deliveryRoutes } from './routes/deliveries.js';
import { eventRoutes } from './routes/events.js';
import { healthRoutes, type DbCheck } from './routes/health.js';

export function buildApp(checkDb: DbCheck, options: FastifyServerOptions = {}, db?: NodePgDatabase) {
  const app = Fastify(options);
  healthRoutes(app, checkDb);
  if (db) {
    eventRoutes(app, db);
    deliveryRoutes(app, db);
  }
  return app;
}
