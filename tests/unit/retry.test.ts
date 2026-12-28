import { describe, expect, it } from 'vitest';
import { backoffMs, classify, decide, parseRetryAfter } from '../../src/modules/deliveries/retry.js';

const config = { maxAttempts: 8, baseMs: 1000, capMs: 10_000, retryAfterCapMs: 60_000 };

describe('retry rules', () => {
  it.each([
    [200, 'success'], [204, 'success'], [null, 'retry'], [408, 'retry'], [425, 'retry'],
    [429, 'retry'], [500, 'retry'], [503, 'retry'], [301, 'fail'], [400, 'fail'], [404, 'fail'],
  ])('classifies %s as %s', (status, kind) => expect(classify(status)).toBe(kind));

  it('parses seconds and HTTP dates, ignores junk', () => {
    const now = Date.parse('Tue, 22 Dec 2026 10:00:00 GMT');
    expect(parseRetryAfter('120', now)).toBe(120_000);
    expect(parseRetryAfter('Tue, 22 Dec 2026 10:01:00 GMT', now)).toBe(60_000);
    expect(parseRetryAfter('soon', now)).toBeNull();
    expect(parseRetryAfter('-5', now)).toBeNull();
  });

  it('doubles the ceiling and respects the cap', () => {
    expect([1, 2, 3, 10].map((n) => backoffMs(n, config, 0.5))).toEqual([500, 1000, 2000, 5000]);
  });

  it('caps a huge Retry-After', () => {
    const result = { statusCode: 429, retryAfter: '999999' };
    expect(decide(result, 1, config, 0, 0.5).delayMs).toBe(60_000);
  });
});
