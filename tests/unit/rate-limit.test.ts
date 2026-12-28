import { expect, it } from 'vitest';
import { createRateLimiter } from '../../src/api/rate-limit.js';

it('allows again after the window ends', () => {
  let time = 0;
  const take = createRateLimiter(1, () => time);
  expect(take('a')).toBe(0);
  expect(take('a')).toBe(60);
  time = 60_000;
  expect(take('a')).toBe(0);
});
