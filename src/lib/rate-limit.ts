import { createHash } from "node:crypto";
import { isLocalDevServer } from "@/lib/dev-mode";
import { keyPrefix, type KeyValueStore } from "@/lib/kv-store";

// Rate limiting for the contact endpoint and the Outlook sign-in start.
//
// On Vercel with Redis connected, counters live in Redis and are shared by all Function instances (checkRateLimit).
// Otherwise a small in-memory sliding window per instance is used: best-effort, reset when the instance is recycled.
// For a platform-level limit, a Vercel WAF rate-limit rule can be added on top (see docs/microsoft-365-email-setup.md).
// Under `npm run dev` on your own computer there is no limit, so local testing never has to wait (see dev-mode.ts).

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

export type RateLimitRule = { name: string; limit: number; windowMs: number };

/** 5 submissions per 10 minutes per client (IPv4 address or IPv6 /64). */
export const CONTACT_RULE: RateLimitRule = { name: "contact", limit: 5, windowMs: 10 * 60 * 1000 };
/** Starting the Outlook sign-in: 10 per 15 minutes per client. */
export const CONNECT_RULE: RateLimitRule = { name: "connect", limit: 10, windowMs: 15 * 60 * 1000 };
/**
 * Enquiries actually sent, across ALL visitors: at most 200 per 24 hours (normal traffic is a handful a day). Stops a
 * spread-out flood from filling the mailbox or pushing it into Exchange Online's sending limits.
 */
export const CONTACT_DAILY_RULE: RateLimitRule = { name: "contact-daily", limit: 200, windowMs: 24 * 60 * 60 * 1000 };
/** The single bucket CONTACT_DAILY_RULE counts in. */
export const ALL_VISITORS = "all-visitors";

const fallbackLimiters = new Map<string, ReturnType<typeof createRateLimiter>>();
function fallbackFor(rule: RateLimitRule) {
  let limiter = fallbackLimiters.get(rule.name);
  if (!limiter) fallbackLimiters.set(rule.name, (limiter = createRateLimiter(rule)));
  return limiter;
}

/** Test hook: clears the per-instance counters. */
export const resetFallbackLimiters = () => fallbackLimiters.forEach((l) => l.reset());

/**
 * Applies `rule` to `clientId`. With Redis (on Vercel) the count is shared by every instance; the IP is hashed before
 * it is used as a key and the counter expires with its window. Without Redis, or if Redis has a hiccup, it falls back
 * to the per-instance limiter so a storage problem never blocks visitors.
 */
export async function checkRateLimit(
  rule: RateLimitRule,
  clientId: string,
  store: KeyValueStore | null,
  env: NodeJS.ProcessEnv = process.env
): Promise<RateLimitResult> {
  // `npm run dev` on your own computer: every request shares one bucket there (see clientKey), so any limit would only
  // make the developer wait between test submissions. Vercel and `next start` always apply the rule.
  if (isLocalDevServer(env)) return { allowed: true };
  if (store?.kind === "redis") {
    try {
      const hashed = createHash("sha256").update(clientId).digest("base64url").slice(0, 32);
      const { count, resetMs } = await store.hit(`${keyPrefix(env)}:rl:${rule.name}:${hashed}`, rule.windowMs);
      return count <= rule.limit ? { allowed: true } : { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(resetMs / 1000)) };
    } catch {
      // fall through to the per-instance limiter
    }
  }
  return fallbackFor(rule).check(clientId);
}
