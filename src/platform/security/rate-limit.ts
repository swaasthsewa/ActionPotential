// Fixed-window rate limiter for public routes (AC-R30.1): keyed per IP and per receipt.
export interface LimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  hit(key: string): LimitResult;
}

const SWEEP_EVERY = 64;

export function createRateLimiter(limit: number, windowMs: number, nowMs: () => number, maxKeys = 10_000): RateLimiter {
  const buckets = new Map<string, { start: number; count: number }>();
  let hits = 0;
  return {
    hit(key) {
      const t = nowMs();
      // Sweep expired buckets every SWEEP_EVERY hits, or when full; then drop the oldest keys above the cap.
      if (++hits % SWEEP_EVERY === 0 || buckets.size >= maxKeys) {
        for (const [k, v] of buckets) if (t - v.start >= windowMs) buckets.delete(k);
        for (const k of buckets.keys()) {
          if (buckets.size < maxKeys) break;
          buckets.delete(k);
        }
      }
      let b = buckets.get(key);
      if (!b || t - b.start >= windowMs) {
        b = { start: t, count: 0 };
        buckets.set(key, b);
      }
      if (b.count >= limit) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((b.start + windowMs - t) / 1000)) };
      b.count++;
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

/** Checks the per-IP and per-receipt limiters; refuses with when to retry. */
export function checkPublicRoute(ip: RateLimiter, receipt: RateLimiter, ipKey: string, receiptKey?: string): LimitResult {
  const a = ip.hit(`ip:${ipKey}`);
  if (!a.allowed) return a;
  const b = receiptKey ? receipt.hit(`receipt:${receiptKey}`) : { allowed: true, retryAfterSeconds: 0 };
  return b;
}
