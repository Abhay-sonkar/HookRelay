import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { events } from '../../db/schema.js';

// Iterative, so the check itself cannot overflow the stack
function isStorable(root: unknown, maxDepth = 32): boolean {
  const stack: [unknown, number][] = [[root, 0]];
  while (stack.length > 0) {
    const [value, depth] = stack.pop()!;
    if (typeof value === 'string' && value.includes('\0')) return false;
    if (value === null || typeof value !== 'object') continue;
    if (depth >= maxDepth) return false;
    for (const [k, v] of Object.entries(value)) {
      if (k.includes('\0')) return false;
      stack.push([v, depth + 1]);
    }
  }
  return true;
}

export const eventBody = z.strictObject({
  type: z.string().min(1).max(100),
  occurredAt: z.iso.datetime({ offset: true }).optional(),
  data: z.record(z.string(), z.unknown()),
}).refine(isStorable, 'NUL characters or nesting deeper than 32 levels');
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
  const occurredAt = (body.occurredAt ? new Date(body.occurredAt) : new Date()).toISOString();
  const { rows } = await db.execute(sql`
    WITH inserted AS (
      INSERT INTO events (tenant_id, idempotency_key, payload_hash, event_type, payload, occurred_at)
      VALUES (${tenantId}, ${idempotencyKey}, ${payloadHash}, ${body.type},
        ${JSON.stringify(body.data)}::jsonb, ${occurredAt}::timestamptz)
      ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING id
    )
    INSERT INTO outbox_messages (tenant_id, event_id)
    SELECT ${tenantId}, id FROM inserted RETURNING event_id AS id
  `);
  const created = rows[0] as { id: string } | undefined;
  if (created) return { kind: 'created' as const, id: created.id };
  const [existing] = await db.select({ id: events.id, payloadHash: events.payloadHash }).from(events)
    .where(and(eq(events.tenantId, tenantId), eq(events.idempotencyKey, idempotencyKey)));
  return existing!.payloadHash === payloadHash
    ? { kind: 'duplicate' as const, id: existing!.id }
    : { kind: 'conflict' as const };
}
