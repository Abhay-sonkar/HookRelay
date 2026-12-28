import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { count, eq } from 'drizzle-orm';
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

async function makeTenant(revokedAt: Date | null = null) {
  const key = `hr_live_${randomBytes(32).toString('hex')}`;
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  await db.insert(s.apiKeys).values({
    tenantId: tenant!.id,
    keyPrefix: key.slice(0, 12),
    keyHash: createHash('sha256').update(key).digest('hex'),
    revokedAt,
  });
  return { id: tenant!.id, key };
}

const body = { type: 'order.paid', data: { orderId: '1', amount: 5 } };
const send = (key: string, idem: string, payload: object = body) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/events',
    headers: { authorization: `Bearer ${key}`, 'idempotency-key': idem },
    payload,
  });

async function totals(tenantId: string) {
  const [e] = await db.select({ n: count() }).from(s.events).where(eq(s.events.tenantId, tenantId));
  const [o] = await db.select({ n: count() }).from(s.outboxMessages)
    .where(eq(s.outboxMessages.tenantId, tenantId));
  return [e!.n, o!.n];
}

describe('POST /api/v1/events', () => {
  it('rejects unknown and revoked keys', async () => {
    const revoked = await makeTenant(new Date());
    expect((await send('wrong', 'a')).statusCode).toBe(401);
    expect((await send(revoked.key, 'a')).statusCode).toBe(401);
  });

  it('rejects a bad body (422) and a huge body (413)', async () => {
    const t = await makeTenant();
    expect((await send(t.key, 'a', { ...body, tenantId: randomUUID() })).statusCode).toBe(422);
    const huge = { ...body, data: { x: 'a'.repeat(300_000) } };
    expect((await send(t.key, 'b', huge)).statusCode).toBe(413);
    expect(await totals(t.id)).toEqual([0, 0]);
  });

  it('returns the original for a retry and 409 for different data', async () => {
    const t = await makeTenant();
    const first = await send(t.key, 'a');
    const reordered = { data: { amount: 5, orderId: '1' }, type: 'order.paid' };
    const retry = await send(t.key, 'a', reordered);
    expect(first.statusCode).toBe(202);
    expect(retry.json()).toEqual({ id: first.json().id, duplicate: true });
    expect((await send(t.key, 'a', { ...body, type: 'other' })).statusCode).toBe(409);
    expect(await totals(t.id)).toEqual([1, 1]);
  });

  it('creates exactly one event from 20 simultaneous requests', async () => {
    const t = await makeTenant();
    const results = await Promise.all(Array.from({ length: 20 }, () => send(t.key, 'same')));
    expect(results.every((r) => r.statusCode === 202)).toBe(true);
    expect(results.filter((r) => !r.json().duplicate)).toHaveLength(1);
    expect(await totals(t.id)).toEqual([1, 1]);
  });

  it('keeps idempotency keys separate per tenant', async () => {
    const [a, b] = [await makeTenant(), await makeTenant()];
    expect((await send(a.key, 'a')).json().duplicate).toBe(false);
    expect((await send(b.key, 'a')).json().duplicate).toBe(false);
  });

  it('saves nothing if the outbox insert fails', async () => {
    const t = await makeTenant();
    await pool.query(`CREATE FUNCTION fail_outbox() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$`);
    await pool.query(`CREATE TRIGGER fail_outbox BEFORE INSERT ON outbox_messages
      FOR EACH ROW EXECUTE FUNCTION fail_outbox()`);
    try {
      expect((await send(t.key, 'a')).statusCode).toBe(500);
      expect(await totals(t.id)).toEqual([0, 0]);
    } finally {
      await pool.query('DROP TRIGGER fail_outbox ON outbox_messages; DROP FUNCTION fail_outbox()');
    }
  });
});
