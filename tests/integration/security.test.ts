import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { Agent, request } from 'undici';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import * as s from '../../src/db/schema.js';
import { guardedLookup, isBlocked } from '../../src/modules/security/ssrf.js';
import { generateApiKey } from '../../src/modules/tenants/api-keys.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const db = drizzle(pool);
const app = buildApp(async () => 1, {}, db, {
  encryptionKey: 'a'.repeat(64), allowPrivate: false, maxEndpoints: 2,
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

async function makeTenant() {
  const { rawKey, ...stored } = generateApiKey();
  const [tenant] = await db.insert(s.tenants).values({ name: 't' }).returning();
  const [key] = await db.insert(s.apiKeys).values({ ...stored, tenantId: tenant!.id }).returning();
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url: `/api/v1${url}`, payload, headers: { authorization: `Bearer ${rawKey}` } });
  return { call, keyId: key!.id };
}
const url = 'https://example.com/hook';

describe('endpoint and key APIs', () => {
  it('shows the secret once and stores it encrypted', async () => {
    const t = await makeTenant();
    const created = (await t.call('POST', '/endpoints', { url })).json();
    expect(created.secret).toMatch(/^whsec_/);
    const read = (await t.call('GET', `/endpoints/${created.id}`)).body;
    expect(read).not.toContain('secret');
    const { rows } = await pool.query('SELECT encrypted_secret FROM endpoints WHERE id = $1', [created.id]);
    expect(rows[0].encrypted_secret).not.toContain(created.secret);
  });

  it('rejects unsafe URLs, a tenantId in the body, and going over the limit', async () => {
    const t = await makeTenant();
    const bad = { url: 'https://169.254.169.254/' };
    expect((await t.call('POST', '/endpoints', bad)).statusCode).toBe(422);
    expect((await t.call('POST', '/endpoints', { url, tenantId: 'x' })).statusCode).toBe(422);
    const all = await Promise.all([1, 2, 3, 4].map(() => t.call('POST', '/endpoints', { url })));
    expect(all.filter((r) => r.statusCode === 201)).toHaveLength(2);
  });

  it('hides tenant A from tenant B', async () => {
    const a = await makeTenant();
    const b = await makeTenant();
    const { id } = (await a.call('POST', '/endpoints', { url })).json();
    expect((await b.call('GET', `/endpoints/${id}`)).statusCode).toBe(404);
    expect((await b.call('PATCH', `/endpoints/${id}`, { status: 'paused' })).statusCode).toBe(404);
    expect((await b.call('DELETE', `/api-keys/${a.keyId}`)).statusCode).toBe(404);
    expect((await a.call('GET', `/endpoints/${id}`)).json().status).toBe('active');
  });

  it('will not revoke the key in use, but revokes another', async () => {
    const t = await makeTenant();
    expect((await t.call('DELETE', `/api-keys/${t.keyId}`)).statusCode).toBe(409);
    const other = (await t.call('POST', '/api-keys')).json();
    expect((await t.call('DELETE', `/api-keys/${other.id}`)).statusCode).toBe(204);
    const res = await app.inject({ url: '/api/v1/endpoints', headers: { authorization: `Bearer ${other.key}` } });
    expect(res.statusCode).toBe(401);
  });
});

it('the real HTTP client refuses a name that resolves to loopback', async () => {
  const agent = new Agent({ connect: { lookup: guardedLookup() } });
  const error = await request('http://localhost:9/', { dispatcher: agent }).catch((e) => e);
  expect(isBlocked(error)).toBe(true);
  await agent.close();
});
