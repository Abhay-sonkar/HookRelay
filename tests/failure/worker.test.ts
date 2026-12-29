import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as s from '../../src/db/schema.js';
import { encryptSecret } from '../../src/modules/security/crypto.js';
import { createReceiver } from '../../test-receiver/receiver.js';
import { TEST_DATABASE_URL } from '../integration/db-url.js';

const KEY = 'a'.repeat(64);
const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
let workers: ChildProcess[] = [];
let servers: ReturnType<typeof createReceiver>[] = [];

beforeEach(() => pool.query('TRUNCATE tenants CASCADE'));
afterEach(async () => {
  await Promise.all(workers.map(async (w) => {
    if (w.exitCode !== null || w.signalCode !== null) return;
    w.kill('SIGKILL');
    await once(w, 'exit');
  }));
  servers.forEach((srv) => { srv.closeAllConnections(); srv.close(); });
  workers = [];
  servers = [];
});
afterAll(() => pool.end());

function startWorker(concurrency = 1) {
  const worker = spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      DATABASE_URL: TEST_DATABASE_URL,
      ENDPOINT_ENCRYPTION_KEY: KEY,
      ALLOW_PRIVATE_DESTINATIONS: 'true',
      DELIVERY_CONCURRENCY: String(concurrency),
    },
  });
  workers.push(worker);
  return worker;
}

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 40_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await sleep(100);
  }
}

// Returns the list of delivery ids the receiver was sent
async function setup(mode: () => string, events: number) {
  const received: string[] = [];
  const server = createReceiver('secret', mode);
  server.on('request', (req) => received.push(String(req.headers['x-hookrelay-delivery'])));
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, done));
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const tenantId = tenant!.id;
  await db.insert(s.endpoints).values({
    tenantId,
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    encryptedSecret: encryptSecret('secret', KEY),
  });
  for (let i = 0; i < events; i++) {
    const [event] = await db.insert(s.events).values({
      tenantId, eventType: 'a', payload: { i }, payloadHash: 'h', occurredAt: new Date(),
    }).returning();
    await db.insert(s.outboxMessages).values({ tenantId, eventId: event!.id });
  }
  return received;
}

const delivered = async () => (await db.select().from(s.deliveries))
  .filter((d) => d.status === 'delivered').length;

describe('real worker processes', () => {
  it('recovers after a crash, and the receiver sees a duplicate', async () => {
    let mode = 'hang';
    const received = await setup(() => mode, 1);
    const first = startWorker();
    await until(() => received.length === 1);
    first.kill('SIGKILL');
    await once(first, 'exit');
    const [stuck] = await db.select().from(s.deliveries);
    expect(stuck!.status).toBe('processing');

    mode = '200';
    // Expire the lease now instead of waiting for it
    await pool.query("UPDATE deliveries SET next_attempt_at = now() - interval '1 second'");
    startWorker();
    await until(async () => (await delivered()) === 1);
    expect(received).toEqual([stuck!.id, stuck!.id]);
  });

  it('two workers deliver 50 events exactly once when nothing fails', async () => {
    const received = await setup(() => '200', 50);
    startWorker(5);
    startWorker(5);
    await until(async () => (await delivered()) === 50);
    expect(received).toHaveLength(50);
    expect(new Set(received).size).toBe(50);
  });

  // Windows cannot send a catchable SIGTERM to a child process
  it.skipIf(process.platform === 'win32')('finishes the current request on SIGTERM', async () => {
    const received = await setup(() => 'slow', 1);
    const worker = startWorker();
    await until(() => received.length === 1);
    worker.kill('SIGTERM');
    const [code] = await once(worker, 'exit');
    expect(code).toBe(0);
    expect(await delivered()).toBe(1);
  });
});
