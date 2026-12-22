import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/api/app.js';

describe('health endpoints', () => {
  it('is ready when the database answers', async () => {
    const app = buildApp(async () => 1);
    const res = await app.inject('/health/ready');
    expect(res.statusCode).toBe(200);
  });
  it('stays live but not ready when the database is down', async () => {
    const app = buildApp(async () => {
      throw new Error('db down');
    });
    expect((await app.inject('/health/live')).statusCode).toBe(200);
    expect((await app.inject('/health/ready')).statusCode).toBe(503);
  });
});
