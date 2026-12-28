import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env.js';

const DATABASE_URL = 'postgres://u:p@localhost:5433/db';
const base = { DATABASE_URL, ENDPOINT_ENCRYPTION_KEY: 'a'.repeat(64) };

describe('loadEnv', () => {
  it('applies defaults', () => {
    expect(loadEnv(base).PORT).toBe(3000);
  });
  it('fails fast without DATABASE_URL', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });
  it('rejects a non-postgres URL', () => {
    expect(() => loadEnv({ ...base, DATABASE_URL: 'http://example.com' })).toThrow();
  });
});
