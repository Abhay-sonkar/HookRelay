import { setTimeout as sleep } from 'node:timers/promises';
import { loadEnv } from './config/env.js';
import { createPool } from './db/client.js';

const env = loadEnv();
const pool = createPool(env.DATABASE_URL);
const stop = new AbortController();

process.once('SIGTERM', () => stop.abort());
process.once('SIGINT', () => stop.abort());

console.log('worker started');

// Placeholder loop. Fan-out and delivery processing are added in later phases.
while (!stop.signal.aborted) {
  try {
    await pool.query('SELECT 1');
  } catch (err) {
    console.error('worker cannot reach postgres:', (err as Error).message);
  }
  await sleep(5000, undefined, { signal: stop.signal }).catch(() => {});
}

await pool.end();
console.log('worker stopped');
