import Fastify, { type FastifyServerOptions } from 'fastify';
import { healthRoutes, type DbCheck } from './routes/health.js';

export function buildApp(checkDb: DbCheck, options: FastifyServerOptions = {}) {
  const app = Fastify(options);
  healthRoutes(app, checkDb);
  return app;
}
