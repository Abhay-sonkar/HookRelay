import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { apiKeys } from '../../db/schema.js';

// Returns the key's id and tenant, or null.
export async function findApiKey(db: NodePgDatabase, header: string | undefined) {
  const rawKey = header?.match(/^Bearer (hr_live_[0-9a-f]{64})$/)?.[1];
  if (!rawKey) return null;

  const hash = createHash('sha256').update(rawKey).digest();
  // The prefix narrows the search. Several keys may share it, so compare each.
  const rows = await db.select().from(apiKeys)
    .where(and(eq(apiKeys.keyPrefix, rawKey.slice(0, 12)), isNull(apiKeys.revokedAt)));
  const match = rows.find((row) => timingSafeEqual(Buffer.from(row.keyHash, 'hex'), hash));
  return match ? { id: match.id, tenantId: match.tenantId } : null;
}
