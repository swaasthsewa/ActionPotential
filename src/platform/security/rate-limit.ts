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
  // Earliest time any bucket can expire; a full-map sweep is pointless before this.
  let earliestExpiry = Infinity;
  const sweep = (t: number) => {
    earliestExpiry = Infinity;
    for (const [k, v] of buckets) {
      if (t - v.start >= windowMs) buckets.delete(k);
      else earliestExpiry = Math.min(earliestExpiry, v.start + windowMs);
    }
  };
  return {
    hit(key) {
      const t = nowMs();
      if (++hits % SWEEP_EVERY === 0) sweep(t);
      let b = buckets.get(key);
      if (!b || t - b.start >= windowMs) {
        if (!b && buckets.size >= maxKeys) {
          if (t >= earliestExpiry) sweep(t);
          // Still full of live buckets: refuse the new key instead of evicting anyone.
          if (buckets.size >= maxKeys) {
            return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((earliestExpiry - t) / 1000)) };
          }
        }
        b = { start: t, count: 0 };
        buckets.set(key, b);
        earliestExpiry = Math.min(earliestExpiry, t + windowMs);
      }
      if (b.count >= limit) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((b.start + windowMs - t) / 1000)) };
      b.count++;
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

/**
 * Normalises a client address for use as a limiter key. IPv4 is kept as is, an IPv4-mapped IPv6 address becomes
 * its IPv4 form, and any other IPv6 address is reduced to its /64 prefix, because one client usually controls a whole
 * /64 and could otherwise fill the key map with distinct addresses.
 */
export function ipKeyOf(ip: string): string {
  const raw = ip.trim().toLowerCase().replace(/%.*$/, "");
  if (!raw.includes(":")) return raw;
  const mapped = /^(?:0{0,4}:){2,5}ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(raw);
  if (mapped) return mapped[1];
  const [head, tail] = raw.split("::");
  const h = head === "" ? [] : head.split(":");
  const t = tail === undefined || tail === "" ? [] : tail.split(":");
  if (raw.split("::").length > 2 || h.length + t.length > 8) return raw;
  const groups = tail === undefined ? h : [...h, ...Array<string>(8 - h.length - t.length).fill("0"), ...t];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return raw;
  if (groups.slice(0, 5).every((g) => /^0+$/.test(g)) && groups[5] === "ffff") {
    const hi = parseInt(groups[6], 16), lo = parseInt(groups[7], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`; // hex-form IPv4-mapped address
  }
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/** Checks the per-IP and per-receipt limiters; refuses with when to retry. */
export function checkPublicRoute(ip: RateLimiter, receipt: RateLimiter, ipKey: string, receiptKey?: string): LimitResult {
  const a = ip.hit(`ip:${ipKeyOf(ipKey)}`);
  if (!a.allowed) return a;
  const b = receiptKey ? receipt.hit(`receipt:${receiptKey}`) : { allowed: true, retryAfterSeconds: 0 };
  return b;
}
