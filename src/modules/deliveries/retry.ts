export type RetryConfig = {
  maxAttempts: number;
  baseMs: number;
  capMs: number;
  retryAfterCapMs: number;
};

export type Result = { statusCode: number | null; retryAfter: string | null; excerpt?: string };

// No status code means a timeout or network error, which is worth retrying
export function classify(statusCode: number | null): 'success' | 'retry' | 'fail' {
  if (statusCode === null) return 'retry';
  if (statusCode >= 200 && statusCode < 300) return 'success';
  if (statusCode >= 500 || [408, 425, 429].includes(statusCode)) return 'retry';
  return 'fail';
}

// Accepts seconds ("120") or a standard HTTP date. Anything else is ignored.
export function parseRetryAfter(value: string | null, nowMs: number): number | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  if (!/^\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - nowMs);
}

// Full jitter: a random wait between 0 and the exponential ceiling
export function backoffMs(attempt: number, config: RetryConfig, random: number): number {
  return Math.floor(random * Math.min(config.capMs, config.baseMs * 2 ** (attempt - 1)));
}

// Time and randomness are inputs, so tests are exact
export function decide(
  result: Result, runAttempt: number, config: RetryConfig, nowMs: number, random: number,
) {
  const kind = classify(result.statusCode);
  if (kind === 'success') return { status: 'delivered' as const, delayMs: 0 };
  if (kind === 'fail' || runAttempt >= config.maxAttempts) {
    return { status: 'dead_lettered' as const, delayMs: 0 };
  }
  const asked = parseRetryAfter(result.retryAfter, nowMs);
  return {
    status: 'retry_scheduled' as const,
    delayMs: asked === null
      ? backoffMs(runAttempt, config, random)
      : Math.min(asked, config.retryAfterCapMs),
  };
}
