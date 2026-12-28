import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnv } from '../config/env.js';
import { encryptSecret } from '../modules/security/crypto.js';
import { createPool } from './client.js';
import { endpoints, tenants } from './schema.js';

const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('Seeding is for local development only');

const pool = createPool(env.DATABASE_URL);
const db = drizzle(pool);
try {
  const [tenant] = await db.select().from(tenants).limit(1);
  if (!tenant) throw new Error('Run npm run db:seed first');
  const secret = `whsec_${randomBytes(32).toString('hex')}`;
  await db.insert(endpoints).values({
    tenantId: tenant.id,
    url: process.argv[2] ?? 'http://localhost:4000/webhook',
    encryptedSecret: encryptSecret(secret, env.ENDPOINT_ENCRYPTION_KEY),
  });
  console.log(`Endpoint secret (shown once): ${secret}`);
} finally {
  await pool.end();
}
