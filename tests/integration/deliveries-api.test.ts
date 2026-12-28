import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import * as s from '../../src/db/schema.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const app = buildApp(async () => 1, {}, db);
afterAll(async () => {
  await app.close();
  await pool.end();
});

async function makeTenant(statuses: string[]) {
  const key = `hr_live_${randomBytes(32).toString('hex')}`;
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const tenantId = tenant!.id;
  await db.insert(s.apiKeys).values({
    tenantId, keyPrefix: key.slice(0, 12), keyHash: createHash('sha256').update(key).digest('hex'),
  });
  const [endpoint] = await db.insert(s.endpoints)
    .values({ tenantId, url: 'http://localhost:1', encryptedSecret: 'x' }).returning();
  const ids: string[] = [];
  for (const status of statuses) {
    const [event] = await db.insert(s.events).values({
      tenantId, eventType: 'a', payload: {}, payloadHash: 'h',
      idempotencyKey: randomUUID(), occurredAt: new Date(),
    }).returning();
    const [row] = await db.insert(s.deliveries).values({
      tenantId, eventId: event!.id, endpointId: endpoint!.id, status,
      endpointUrl: endpoint!.url, timeoutMs: 1000,
    }).returning();
    ids.push(row!.id);
  }
  const call = (method: 'GET' | 'POST', url: string) =>
    app.inject({ method, url: `/api/v1/deliveries${url}`, headers: { authorization: `Bearer ${key}` } });
  return { ids, call };
}

describe('deliveries API', () => {
  it('pages through rows without gaps or repeats', async () => {
    const { ids, call } = await makeTenant(Array(5).fill('delivered'));
    const seen: string[] = [];
    let cursor = '';
    do {
      const page = (await call('GET', `?limit=2${cursor && `&cursor=${cursor}`}`)).json();
      seen.push(...page.items.map((i: { id: string }) => i.id));
      cursor = page.nextCursor ?? '';
    } while (cursor);
    expect(seen.sort()).toEqual(ids.sort());
  });

  it('replays only dead-lettered deliveries', async () => {
    const { ids, call } = await makeTenant(['dead_lettered', 'delivered']);
    expect((await call('POST', `/${ids[0]}/replay`)).statusCode).toBe(202);
    expect((await call('POST', `/${ids[0]}/replay`)).statusCode).toBe(409);
    expect((await call('POST', `/${ids[1]}/replay`)).statusCode).toBe(409);
  });

  it('hides another tenant’s deliveries', async () => {
    const a = await makeTenant(['dead_lettered']);
    const b = await makeTenant([]);
    expect((await b.call('GET', '')).json().items).toEqual([]);
    expect((await b.call('GET', `/${a.ids[0]}/attempts`)).statusCode).toBe(404);
    expect((await b.call('POST', `/${a.ids[0]}/replay`)).statusCode).toBe(404);
  });
});
