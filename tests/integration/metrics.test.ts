import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';
import { TEST_DATABASE_URL } from './db-url.js';

const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
const token = 'test-metrics-token';
const app = buildApp(async () => 1, {}, drizzle(pool), undefined, token);
afterAll(async () => {
  await app.close();
  await pool.end();
});

it('requires the token and returns counts', async () => {
  expect((await app.inject('/metrics')).statusCode).toBe(401);
  const res = await app.inject({ url: '/metrics', headers: { authorization: `Bearer ${token}` } });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toHaveProperty('deadLettered');
});
