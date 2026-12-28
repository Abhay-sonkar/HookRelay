// Fixed one-minute window per tenant, held in this process's memory
export function createRateLimiter(perMinute: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; used: number }>();
  // Returns 0 if allowed, otherwise the seconds to wait
  return (tenantId: string): number => {
    const time = now();
    let window = windows.get(tenantId);
    if (!window || time - window.start >= 60_000) {
      window = { start: time, used: 0 };
      windows.set(tenantId, window);
    }
    if (window.used >= perMinute) return Math.ceil((window.start + 60_000 - time) / 1000);
    window.used++;
    return 0;
  };
}
