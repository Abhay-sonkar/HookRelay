import { timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyInstance } from 'fastify';

export function metricsRoutes(app: FastifyInstance, db: NodePgDatabase, token: string) {
  const expected = Buffer.from(`Bearer ${token}`);

  app.get('/metrics', async (request, reply) => {
    const given = Buffer.from(request.headers.authorization ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const { rows } = await db.execute(sql`SELECT
      (SELECT count(*)::int FROM events) AS "eventsAccepted",
      (SELECT coalesce(extract(epoch FROM now() - min(created_at)), 0)::float
         FROM outbox_messages WHERE published_at IS NULL) AS "oldestUnpublishedSeconds",
      (SELECT count(*)::int FROM deliveries
         WHERE status IN ('queued','retry_scheduled') AND next_attempt_at <= now()) AS "deliveriesDue",
      (SELECT count(*)::int FROM deliveries WHERE status = 'dead_lettered') AS "deadLettered",
      (SELECT coalesce(json_object_agg(outcome, n), '{}') FROM
         (SELECT outcome, count(*) AS n FROM delivery_attempts GROUP BY outcome) t) AS "attemptsByOutcome"`);
    return rows[0];
  });
}
