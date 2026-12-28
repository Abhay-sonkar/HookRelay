import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnv } from '../config/env.js';
import { encryptSecret } from '../modules/security/crypto.js';
import { generateApiKey } from '../modules/tenants/api-keys.js';
import { createPool } from './client.js';
import { apiKeys, endpoints, tenants } from './schema.js';

// Demo stack only: the secret is public on purpose, so the demo receiver can verify
const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('Demo data is for local use only');

const pool = createPool(env.DATABASE_URL);
const db = drizzle(pool);
if ((await db.select().from(tenants).limit(1)).length === 0) {
  const { rawKey, ...stored } = generateApiKey();
  await db.transaction(async (tx) => {
    const [tenant] = await tx.insert(tenants).values({ name: 'Demo' }).returning();
    await tx.insert(apiKeys).values({ ...stored, tenantId: tenant!.id });
    await tx.insert(endpoints).values({
      tenantId: tenant!.id,
      url: 'http://receiver:4000/webhook',
      encryptedSecret: encryptSecret('whsec_demo_only', env.ENDPOINT_ENCRYPTION_KEY),
    });
  });
  console.log(`Demo API key: ${rawKey}`);
} else {
  console.log('Demo data already exists');
}
await pool.end();
