import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import * as s from '../../src/db/schema.js';
import { encryptSecret } from '../../src/modules/security/crypto.js';
import { claim, deliver } from '../../src/workers/delivery.js';
import { fanOut } from '../../src/workers/fanout.js';
import { createReceiver } from '../../test-receiver/receiver.js';
import { TEST_DATABASE_URL } from './db-url.js';

const KEY = 'a'.repeat(64);
const CONFIG = { allowPrivate: true, maxAttempts: 3, baseMs: 0, capMs: 0, retryAfterCapMs: 3_600_000 };
const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const servers: ReturnType<typeof createReceiver>[] = [];

beforeEach(() => pool.query('TRUNCATE tenants CASCADE'));
afterAll(async () => {
  servers.forEach((srv) => { srv.closeAllConnections(); srv.close(); });
  await pool.end();
});

async function setup(mode: string | (() => string), eventTypes: string[] = []) {
  const server = createReceiver('secret', mode);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, done));
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const tenantId = tenant!.id;
  await db.insert(s.endpoints).values({
    tenantId,
    eventTypes,
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    encryptedSecret: encryptSecret('secret', KEY),
    timeoutMs: 500,
  });
  const [event] = await db.insert(s.events).values({
    tenantId, eventType: 'order.paid', payload: { n: 1 }, payloadHash: 'h',
    idempotencyKey: randomUUID(), occurredAt: new Date(),
  }).returning();
  await db.insert(s.outboxMessages).values({ tenantId, eventId: event!.id });
}

const all = () => db.select().from(s.deliveries);
const runOne = async () => deliver(db, KEY, (await claim(db))!, CONFIG);

describe('fan-out and delivery', () => {
  it('creates one delivery even with two fan-outs at once', async () => {
    await setup('200');
    await Promise.all([fanOut(db), fanOut(db)]);
    expect(await all()).toHaveLength(1);
  });

  it('skips endpoints that did not ask for the event type', async () => {
    await setup('200', ['user.created']);
    await fanOut(db);
    expect(await all()).toHaveLength(0);
  });

  it('gives a delivery to only one of two workers', async () => {
    await setup('200');
    await fanOut(db);
    const claims = await Promise.all([claim(db), claim(db)]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it.each([
    ['200', 'delivered', 200, null],
    ['500', 'retry_scheduled', 500, null],
    ['hang', 'retry_scheduled', null, 'timeout'],
  ])('records a %s receiver', async (mode, status, statusCode, errorCode) => {
    await setup(mode);
    await fanOut(db);
    expect(await runOne()).toBe(status);
    const [attempt] = await db.select().from(s.deliveryAttempts);
    expect(attempt).toMatchObject({ statusCode, errorCode, attemptNumber: 1 });
  });

  it('ignores a worker that lost its lease', async () => {
    await setup('200');
    await fanOut(db);
    const old = (await claim(db))!;
    await pool.query("UPDATE deliveries SET next_attempt_at = now() - interval '1 second'");
    const fresh = (await claim(db))!;
    expect(await deliver(db, KEY, old, CONFIG)).toBe('stale');
    expect(await deliver(db, KEY, fresh, CONFIG)).toBe('delivered');
  });

  it('recovers from 500 then 200 and keeps both attempts', async () => {
    let mode = '500';
    await setup(() => mode);
    await fanOut(db);
    expect(await runOne()).toBe('retry_scheduled');
    mode = '200';
    expect(await runOne()).toBe('delivered');
    expect(await db.select().from(s.deliveryAttempts)).toHaveLength(2);
  });

  it('waits as long as Retry-After asks', async () => {
    await setup('429');
    await fanOut(db);
    await runOne();
    // Measured inside Postgres, so clock differences do not matter
    const { rows } = await pool.query(
      'SELECT EXTRACT(EPOCH FROM next_attempt_at - updated_at)::int AS wait FROM deliveries');
    expect(rows[0].wait).toBe(120);
  });

  it('dead-letters a 400 at once', async () => {
    await setup('400');
    await fanOut(db);
    expect(await runOne()).toBe('dead_lettered');
    expect(await claim(db)).toBeNull();
  });

  it('dead-letters when the retry budget is used up', async () => {
    await setup('500');
    await fanOut(db);
    expect(await runOne()).toBe('retry_scheduled');
    expect(await runOne()).toBe('retry_scheduled');
    expect(await runOne()).toBe('dead_lettered');
    expect(await db.select().from(s.deliveryAttempts)).toHaveLength(3);
  });

  it('does not follow a redirect', async () => {
    await setup('302');
    await fanOut(db);
    expect(await runOne()).toBe('dead_lettered');
  });

  it('dead-letters a private destination without calling it', async () => {
    let calls = 0;
    await setup(() => { calls++; return '200'; });
    await fanOut(db);
    const claimed = (await claim(db))!;
    expect(await deliver(db, KEY, claimed, { ...CONFIG, allowPrivate: false })).toBe('dead_lettered');
    const [attempt] = await db.select().from(s.deliveryAttempts);
    expect(attempt!.errorCode).toBe('BLOCKED_DESTINATION');
    expect(calls).toBe(0);
  });
});
