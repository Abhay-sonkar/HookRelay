import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { deliveries, endpoints, events, outboxMessages } from '../db/schema.js';

// Turns outbox rows into one delivery per matching endpoint. Returns rows handled.
export function fanOut(db: NodePgDatabase): Promise<number> {
  return db.transaction(async (tx) => {
    const batch = await tx.select().from(outboxMessages)
      .where(isNull(outboxMessages.publishedAt))
      .orderBy(asc(outboxMessages.createdAt))
      .limit(10)
      .for('update', { skipLocked: true });

    for (const message of batch) {
      const [event] = await tx.select().from(events).where(eq(events.id, message.eventId));
      const targets = await tx.select().from(endpoints).where(and(
        eq(endpoints.tenantId, message.tenantId),
        eq(endpoints.status, 'active'),
        // An empty list means "send me everything"
        sql`(cardinality(${endpoints.eventTypes}) = 0 OR ${event!.eventType} = ANY(${endpoints.eventTypes}))`,
      ));
      if (targets.length > 0) {
        await tx.insert(deliveries).values(targets.map((e) => ({
          tenantId: message.tenantId,
          eventId: message.eventId,
          endpointId: e.id,
          endpointUrl: e.url,
          timeoutMs: e.timeoutMs,
        }))).onConflictDoNothing({ target: [deliveries.eventId, deliveries.endpointId] });
      }
      await tx.update(outboxMessages).set({ publishedAt: sql`now()` })
        .where(eq(outboxMessages.id, message.id));
    }
    return batch.length;
  });
}
