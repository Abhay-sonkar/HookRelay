import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnv } from '../config/env.js';
import { createPool } from '../db/client.js';
import { buildApp } from './app.js';

const env = loadEnv();
const pool = createPool(env.DATABASE_URL);
const app = buildApp(() => pool.query('SELECT 1'), { logger: { level: env.LOG_LEVEL } }, drizzle(pool));

async function shutdown(signal: string) {
  app.log.info({ signal }, 'shutting down');
  await app.close(); // stop taking requests, finish in-flight ones
  await pool.end(); // then release database connections
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: env.PORT, host: '0.0.0.0' });
