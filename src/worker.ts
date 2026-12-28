import { setTimeout as sleep } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';
import { loadEnv } from './config/env.js';
import { createPool } from './db/client.js';
import { claim, deliver } from './workers/delivery.js';
import { fanOut } from './workers/fanout.js';

const env = loadEnv();
const pool = createPool(env.DATABASE_URL);
const db = drizzle(pool);
const stop = new AbortController();
const retry = {
  maxAttempts: env.DELIVERY_MAX_ATTEMPTS,
  baseMs: env.DELIVERY_RETRY_BASE_MS,
  capMs: env.DELIVERY_RETRY_CAP_MS,
  retryAfterCapMs: env.DELIVERY_RETRY_AFTER_CAP_MS,
};

process.once('SIGTERM', () => stop.abort());
process.once('SIGINT', () => stop.abort());

console.log('worker started');

while (!stop.signal.aborted) {
  let busy = false;
  try {
    busy = (await fanOut(db)) > 0;
    const delivery = await claim(db);
    if (delivery) {
      busy = true;
      const result = await deliver(db, env.ENDPOINT_ENCRYPTION_KEY, delivery, retry);
      console.log(`delivery ${delivery.id}: ${result}`);
    }
  } catch (err) {
    console.error('worker error:', (err as Error).message);
    busy = false;
  }
  if (!busy) await sleep(1000, undefined, { signal: stop.signal }).catch(() => {});
}

await pool.end();
console.log('worker stopped');
