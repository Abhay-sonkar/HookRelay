import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import * as s from '../../src/db/schema.js';
import { generateApiKey } from '../../src/modules/tenants/api-keys.js';
import { claim } from '../../src/workers/delivery.js';
import { fanOut } from '../../src/workers/fanout.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const app = buildApp(async () => 1, {}, db);
beforeEach(() => pool.query('TRUNCATE tenants CASCADE'));
afterAll(async () => { await app.close(); await pool.end(); });

async function setup() {
  const { rawKey, ...stored } = generateApiKey();
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  await db.insert(s.apiKeys).values({ ...stored, tenantId: tenant!.id });
  await db.insert(s.endpoints).values({ tenantId: tenant!.id, url: 'https://example.com', encryptedSecret: 'x' });
  return (data: unknown) => app.inject({
    method: 'POST', url: '/api/v1/events', payload: { type: 'a', data } as object,
    headers: { authorization: `Bearer ${rawKey}`, 'idempotency-key': 'k' },
  });
}

it('rejects data Postgres or the hasher cannot handle', async () => {
  const send = await setup();
  expect((await send({ x: 'a\u0000b' })).statusCode).toBe(422);
  let deep: unknown = 1;
  for (let i = 0; i < 100; i++) deep = [deep];
  expect((await send({ deep })).statusCode).toBe(422);
});

it('does not claim for a paused endpoint', async () => {
  await (await setup())({});
  await fanOut(db);
  await db.update(s.endpoints).set({ status: 'paused' });
  expect(await claim(db)).toBeNull();
});

it('dead-letters a delivery whose worker keeps dying', async () => {
  await (await setup())({});
  await fanOut(db);
  for (let i = 0; i < 2; i++) {
    expect(await claim(db, 2)).not.toBeNull();
    await pool.query("UPDATE deliveries SET next_attempt_at = now() - interval '1 second'");
  }
  expect(await claim(db, 2)).toBeNull();
  expect((await db.select().from(s.deliveries))[0]!.status).toBe('dead_lettered');
});
