import { createHash, randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnv } from '../config/env.js';
import { createPool } from './client.js';
import { apiKeys, tenants } from './schema.js';

const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('Seeding is for local development only');

const pool = createPool(env.DATABASE_URL);
const db = drizzle(pool);
const rawKey = `hr_live_${randomBytes(32).toString('hex')}`;

try {
  const seeded = await db.transaction(async (tx) => {
    if ((await tx.select().from(tenants).limit(1)).length > 0) return false;
    const [tenant] = await tx.insert(tenants).values({ name: 'Local tenant' }).returning();
    await tx.insert(apiKeys).values({
      tenantId: tenant!.id,
      keyPrefix: rawKey.slice(0, 12),
      keyHash: createHash('sha256').update(rawKey).digest('hex'),
    });
    return true;
  });
  // Print only after the commit, so we never show a key that was rolled back
  console.log(seeded ? `API key (shown once): ${rawKey}` : 'Database is not empty, nothing seeded.');
} finally {
  await pool.end();
}
