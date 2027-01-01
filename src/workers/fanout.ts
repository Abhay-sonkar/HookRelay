import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

// Turns up to batchSize outbox rows into deliveries in one atomic statement.
// An endpoint with an empty event_types list receives every event.
export async function fanOut(db: NodePgDatabase, batchSize = 100): Promise<number> {
  const { rows } = await db.execute(sql`
    WITH claimed AS (
      SELECT id, tenant_id, event_id FROM outbox_messages WHERE published_at IS NULL
      ORDER BY created_at LIMIT ${batchSize} FOR UPDATE SKIP LOCKED
    ),
    inserted AS (
      INSERT INTO deliveries (tenant_id, event_id, endpoint_id, endpoint_url, timeout_ms)
      SELECT c.tenant_id, c.event_id, ep.id, ep.url, ep.timeout_ms
      FROM claimed c
      JOIN events e ON e.id = c.event_id AND e.tenant_id = c.tenant_id
      JOIN endpoints ep ON ep.tenant_id = c.tenant_id AND ep.status = 'active'
       AND (cardinality(ep.event_types) = 0 OR e.event_type = ANY(ep.event_types))
      ON CONFLICT (event_id, endpoint_id) DO NOTHING
    )
    UPDATE outbox_messages o SET published_at = now() FROM claimed c WHERE o.id = c.id
    RETURNING o.id
  `);
  return rows.length;
}
