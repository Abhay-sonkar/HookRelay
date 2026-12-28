import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { events, outboxMessages } from '../../db/schema.js';

export const eventBody = z.strictObject({
  type: z.string().min(1).max(100),
  occurredAt: z.iso.datetime({ offset: true }).optional(),
  data: z.record(z.string(), z.unknown()),
});
export type EventBody = z.infer<typeof eventBody>;

// Sort object keys so the same data in a different order gives the same hash
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export async function ingestEvent(
  db: NodePgDatabase, tenantId: string, idempotencyKey: string, body: EventBody,
) {
  const payloadHash = createHash('sha256').update(canonical(body)).digest('hex');

  return db.transaction(async (tx) => {
    const [created] = await tx.insert(events).values({
      tenantId,
      idempotencyKey,
      payloadHash,
      eventType: body.type,
      payload: body.data,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : new Date(),
    })
      .onConflictDoNothing({ target: [events.tenantId, events.idempotencyKey] })
      .returning({ id: events.id });

    if (created) {
      await tx.insert(outboxMessages).values({ tenantId, eventId: created.id });
      return { kind: 'created' as const, id: created.id };
    }

    const [existing] = await tx.select({ id: events.id, payloadHash: events.payloadHash })
      .from(events)
      .where(and(eq(events.tenantId, tenantId), eq(events.idempotencyKey, idempotencyKey)));
    return existing!.payloadHash === payloadHash
      ? { kind: 'duplicate' as const, id: existing!.id }
      : { kind: 'conflict' as const };
  });
}
