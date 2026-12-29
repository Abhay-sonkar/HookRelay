import { setTimeout as sleep } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pino } from 'pino';
import { loadEnv } from './config/env.js';
import { createPool } from './db/client.js';
import { claim, deliver } from './workers/delivery.js';
import { fanOut } from './workers/fanout.js';

const env = loadEnv();
const log = pino({ level: env.LOG_LEVEL });
const pool = createPool(env.DATABASE_URL, env.DB_POOL_MAX);
const db = drizzle(pool);
const stop = new AbortController();
const retry = {
  allowPrivate: env.ALLOW_PRIVATE_DESTINATIONS,
  maxAttempts: env.DELIVERY_MAX_ATTEMPTS,
  baseMs: env.DELIVERY_RETRY_BASE_MS,
  capMs: env.DELIVERY_RETRY_CAP_MS,
  retryAfterCapMs: env.DELIVERY_RETRY_AFTER_CAP_MS,
};

process.once('SIGTERM', () => stop.abort());
process.once('SIGINT', () => stop.abort());

// Repeats a step until shutdown, resting only when there is nothing to do
async function loop(step: () => Promise<boolean>) {
  while (!stop.signal.aborted) {
    let busy = false;
    try {
      busy = await step();
    } catch (err) {
      log.error({ err }, 'worker error');
    }
    if (!busy) await sleep(500, undefined, { signal: stop.signal }).catch(() => {});
  }
}

async function deliverNext() {
  const delivery = await claim(db, env.DELIVERY_MAX_ATTEMPTS);
  if (!delivery) return false;
  const result = await deliver(db, env.ENDPOINT_ENCRYPTION_KEY, delivery, retry);
  log.info({
    tenant_id: delivery.tenantId,
    event_id: delivery.eventId,
    delivery_id: delivery.id,
    attempt_number: delivery.attemptsCount,
    result,
  }, 'delivery attempt finished');
  return true;
}

log.info('worker started');

// One fan-out loop plus independent delivery slots: a slow receiver blocks only its slot
await Promise.all([
  loop(async () => (await fanOut(db)) > 0),
  ...Array.from({ length: env.DELIVERY_CONCURRENCY }, () => loop(deliverNext)),
]);

await pool.end();
log.info('worker stopped');
