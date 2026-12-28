import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import * as s from '../../src/db/schema.js';
import { generateApiKey } from '../../src/modules/tenants/api-keys.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const app = buildApp(async () => 1, {}, db, undefined, undefined, 3);
afterAll(async () => {
  await app.close();
  await pool.end();
});

async function makeTenant() {
  const { rawKey, ...stored } = generateApiKey();
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  await db.insert(s.apiKeys).values({ ...stored, tenantId: tenant!.id });
  const headers = { authorization: `Bearer ${rawKey}` };
  return {
    get: (url: string) => app.inject({ url: `/api/v1/events${url}`, headers }),
    send: (idem: string) => app.inject({
      method: 'POST', url: '/api/v1/events', payload: { type: 'a', data: { n: 1 } },
      headers: { ...headers, 'idempotency-key': idem },
    }),
  };
}

it('lists and reads only the caller’s events', async () => {
  const a = await makeTenant();
  const b = await makeTenant();
  const ids = [(await a.send('1')).json().id, (await a.send('2')).json().id];
  const first = (await a.get('?limit=1')).json();
  const second = (await a.get(`?limit=1&cursor=${first.nextCursor}`)).json();
  expect([first.items[0].id, second.items[0].id].sort()).toEqual(ids.sort());
  expect(second.nextCursor).toBeNull();
  expect((await a.get(`/${ids[0]}`)).json().data).toEqual({ n: 1 });
  expect((await b.get(`/${ids[0]}`)).statusCode).toBe(404);
  expect((await b.get('')).json().items).toEqual([]);
});

it('limits each tenant separately with 429 and Retry-After', async () => {
  const a = await makeTenant();
  const b = await makeTenant();
  for (const n of ['1', '2', '3']) expect((await a.send(n)).statusCode).toBe(202);
  const blocked = await a.send('4');
  expect(blocked.statusCode).toBe(429);
  expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  expect((await b.send('1')).statusCode).toBe(202);
});
