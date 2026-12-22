import type { FastifyInstance } from 'fastify';

export type DbCheck = () => Promise<unknown>;

export function healthRoutes(app: FastifyInstance, checkDb: DbCheck) {
  // Liveness: is the process able to answer? Never touches dependencies.
  app.get('/health/live', async () => ({ status: 'ok' }));

  // Readiness: can this instance do real work right now?
  app.get('/health/ready', async (request, reply) => {
    try {
      await checkDb();
      return { status: 'ready' };
    } catch (err) {
      request.log.error({ err }, 'readiness check failed');
      return reply.code(503).send({ status: 'not_ready' });
    }
  });
}
