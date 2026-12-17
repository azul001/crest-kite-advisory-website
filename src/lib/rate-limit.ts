// Small in-memory sliding-window rate limiter for the contact endpoint.
//
// Best-effort by design: each server instance (each Vercel Functions instance) keeps its own counters, and they reset
// when the instance is recycled. It stops a single client from hammering the form; for a platform-level limit add a
// Vercel WAF rate-limit rule on /api/contact (see docs/microsoft-365-email-setup.md).

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export function createRateLimiter({ limit, windowMs, maxKeys = 10_000 }: { limit: number; windowMs: number; maxKeys?: number }) {
  const hits = new Map<string, number[]>();

  return {
    check(key: string, now: number = Date.now()): RateLimitResult {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)) };
      }
      recent.push(now);
      // Re-insert so Map order tracks the most recently active clients.
      hits.delete(key);
      hits.set(key, recent);

      // Bound memory: drop the least recently active clients once there are too many.
      if (hits.size > maxKeys) {
        for (const k of hits.keys()) {
          hits.delete(k);
          if (hits.size <= maxKeys) break;
        }
      }
      return { allowed: true };
    },
    reset() {
      hits.clear();
    },
  };
}

/** Expands an IPv6 address and returns its /64 prefix (one subscriber usually owns a whole /64). */
function ipv6Prefix64(ip: string): string | null {
  const addr = ip.split("%")[0].toLowerCase(); // drop any zone index
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** Rate-limit bucket for an IP: IPv4 as-is (IPv4-mapped IPv6 unwrapped), IPv6 grouped by /64. */
export function rateLimitKey(ip: string): string {
  const trimmed = ip.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(trimmed);
  if (mapped) return mapped[1];
  if (trimmed.includes(":")) return ipv6Prefix64(trimmed) ?? trimmed;
  return trimmed;
}

/**
 * Rate-limit key for a request. x-real-ip / x-forwarded-for are only trusted on Vercel, whose edge network overwrites
 * them with the real client IP. Anywhere else (local `next dev`, self-hosting without a trusted proxy) a client could
 * set them to anything, so all requests share one bucket there.
 */
export function clientKey(request: Request, env: NodeJS.ProcessEnv = process.env): string {
  if (!env.VERCEL) return "untrusted-network";
  const ip =
    request.headers.get("x-real-ip")?.trim() || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
  return ip ? rateLimitKey(ip) : "unknown";
}

/** 5 submissions per 10 minutes per client (IPv4 address or IPv6 /64). */
export const contactRateLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60 * 1000 });
