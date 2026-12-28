import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import * as s from '../../src/db/schema.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
afterAll(() => pool.end());

const eventRow = (tenantId: string, idempotencyKey: string | null) => ({
  tenantId, idempotencyKey,
  eventType: 'order.created', payload: {}, payloadHash: 'h', occurredAt: new Date(),
});

async function makeFixture() {
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const tenantId = tenant!.id;
  const [event] = await db.insert(s.events).values(eventRow(tenantId, randomUUID())).returning();
  const [endpoint] = await db.insert(s.endpoints)
    .values({ tenantId, url: 'https://example.com', encryptedSecret: 'x' }).returning();
  const delivery = {
    tenantId, eventId: event!.id, endpointId: endpoint!.id,
    endpointUrl: endpoint!.url, timeoutMs: endpoint!.timeoutMs,
  };
  return { tenantId, delivery };
}

// Assert the exact constraint, so a test cannot pass because of some other error
const violates = (query: PromiseLike<unknown>, constraint: string) =>
  expect(Promise.resolve(query)).rejects.toMatchObject({ cause: { constraint } });

describe('database constraints', () => {
  it('rejects a repeated idempotency key for one tenant', async () => {
    const { tenantId } = await makeFixture();
    await db.insert(s.events).values(eventRow(tenantId, 'k1'));
    await violates(db.insert(s.events).values(eventRow(tenantId, 'k1')), 'events_tenant_idem_uq');
  });

  it('allows many events without an idempotency key', async () => {
    const { tenantId } = await makeFixture();
    await db.insert(s.events).values([eventRow(tenantId, null), eventRow(tenantId, null)]);
  });

  it('rejects a second delivery for the same event and endpoint', async () => {
    const { delivery } = await makeFixture();
    await db.insert(s.deliveries).values(delivery);
    await violates(db.insert(s.deliveries).values(delivery), 'deliveries_event_endpoint_uq');
  });

  it('rejects negative attempts_count', async () => {
    const { delivery } = await makeFixture();
    await violates(
      db.insert(s.deliveries).values({ ...delivery, attemptsCount: -1 }),
      'deliveries_attempts_nonneg',
    );
  });

  it('rejects an unknown status', async () => {
    const { delivery } = await makeFixture();
    await violates(
      db.insert(s.deliveries).values({ ...delivery, status: 'done' }),
      'deliveries_status_valid',
    );
  });

  it('rejects a repeated attempt number', async () => {
    const { delivery } = await makeFixture();
    const [row] = await db.insert(s.deliveries).values(delivery).returning();
    const attempt = { deliveryId: row!.id, attemptNumber: 1, startedAt: new Date(), outcome: 'failed' };
    await db.insert(s.deliveryAttempts).values(attempt);
    await violates(db.insert(s.deliveryAttempts).values(attempt), 'attempts_delivery_num_uq');
  });

  it('rejects a delivery that points at another tenant’s endpoint', async () => {
    const a = await makeFixture();
    const b = await makeFixture();
    await violates(
      db.insert(s.deliveries).values({ ...a.delivery, endpointId: b.delivery.endpointId }),
      'deliveries_endpoint_same_tenant_fk',
    );
  });
});
