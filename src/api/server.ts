import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnv } from '../config/env.js';
import { createPool } from '../db/client.js';
import { buildApp } from './app.js';
import { registerDocs } from './docs.js';

const env = loadEnv();
const pool = createPool(env.DATABASE_URL, env.DB_POOL_MAX);
const app = buildApp(() => pool.query('SELECT 1'), { logger: { level: env.LOG_LEVEL } }, drizzle(pool), {
  encryptionKey: env.ENDPOINT_ENCRYPTION_KEY,
  allowPrivate: env.ALLOW_PRIVATE_DESTINATIONS,
  maxEndpoints: env.MAX_ENDPOINTS_PER_TENANT,
}, env.METRICS_TOKEN, env.RATE_LIMIT_PER_MINUTE);

if (env.NODE_ENV !== 'production') await registerDocs(app);

async function shutdown(signal: string) {
  app.log.info({ signal }, 'shutting down');
  await app.close(); // stop taking requests, finish in-flight ones
  await pool.end(); // then release database connections
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: env.PORT, host: '0.0.0.0' });
