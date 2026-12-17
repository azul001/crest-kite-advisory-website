import { promises as fs } from "node:fs";
import path from "node:path";

// Small persistent key-value store for the Outlook connection (already-encrypted token record), refresh locks and
// rate-limit counters.
//
// - On Vercel: a Redis database reached over its REST API (Upstash for Redis, added from the Vercel Marketplace, which
//   injects KV_REST_API_URL / KV_REST_API_TOKEN; UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN also work).
//   Vercel Functions have no durable disk, so without Redis the store is reported as not configured. It never falls
//   back silently to something that would forget the connection.
// - Locally (`next dev`, not on Vercel): a JSON file in .data/ (git-ignored). Token values in it are encrypted anyway.
//
// Errors never include URLs, tokens or stored values.

export interface KeyValueStore {
  readonly kind: "redis" | "file" | "memory";
  get(key: string): Promise<string | null>;
  /** Returns false when `onlyIfAbsent` is set and the key already exists. */
  set(key: string, value: string, options?: { ttlMs?: number; onlyIfAbsent?: boolean }): Promise<boolean>;
  del(key: string): Promise<void>;
  /** Fixed-window counter: increments `key`, giving it a `windowMs` expiry when it starts, and reports the time left. */
  hit(key: string, windowMs: number): Promise<{ count: number; resetMs: number }>;
  /**
   * Atomically replaces `key`'s value with `next` (no expiry) only if it is still exactly `expected`. Returns false,
   * writing nothing, if the key was changed or deleted in the meantime.
   */
  compareAndSet(key: string, expected: string, next: string): Promise<boolean>;
}

/** Redis compare-and-set as one atomic script: SET only while the value is unchanged. */
const COMPARE_AND_SET_SCRIPT = "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2]) return 1 end return 0";

export class StoreError extends Error {
  constructor(detail: string) {
    super(`storage: ${detail}`);
    this.name = "StoreError";
  }
}

const STORE_TIMEOUT_MS = 5_000;

type RestReply = { result?: unknown; error?: string };

/** Redis over the Upstash REST API: POST <url> with a JSON command array, Authorization: Bearer <token>. */
export function createRedisRestStore(url: string, token: string, fetchImpl: typeof fetch = fetch): KeyValueStore {
  const base = url.replace(/\/+$/, "");

  async function post(pathSuffix: string, body: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await fetchImpl(`${base}${pathSuffix}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
      });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      throw new StoreError(name === "TimeoutError" ? `no answer within ${STORE_TIMEOUT_MS}ms` : "unreachable");
    }
    const data = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) throw new StoreError(res.status === 401 || res.status === 403 ? `rejected the credentials (HTTP ${res.status})` : `HTTP ${res.status}`);
    return data;
  }

  async function command(cmd: string[]): Promise<unknown> {
    const reply = (await post("", cmd)) as RestReply | null;
    if (!reply || reply.error !== undefined) throw new StoreError(`${cmd[0]} failed`);
    return reply.result;
  }

  async function pipeline(cmds: string[][]): Promise<unknown[]> {
    const replies = (await post("/pipeline", cmds)) as RestReply[] | null;
    if (!Array.isArray(replies) || replies.length !== cmds.length || replies.some((r) => r?.error !== undefined)) {
      throw new StoreError("pipeline failed");
    }
    return replies.map((r) => r.result);
  }

  return {
    kind: "redis",
    async get(key) {
      const result = await command(["GET", key]);
      return typeof result === "string" ? result : null;
    },
    async set(key, value, options) {
      const cmd = ["SET", key, value];
      if (options?.ttlMs) cmd.push("PX", String(Math.max(1, Math.ceil(options.ttlMs))));
      if (options?.onlyIfAbsent) cmd.push("NX");
      return (await command(cmd)) === "OK";
    },
    async del(key) {
      await command(["DEL", key]);
    },
    async hit(key, windowMs) {
      const [count, pttl] = await pipeline([["INCR", key], ["PTTL", key]]);
      let resetMs = Number(pttl);
      // A counter without an expiry (the first INCR, or a crash before PEXPIRE ran) gets the full window now.
      if (!(resetMs > 0)) {
        await command(["PEXPIRE", key, String(windowMs)]);
        resetMs = windowMs;
      }
      return { count: Number(count), resetMs };
    },
    async compareAndSet(key, expected, next) {
      return Number(await command(["EVAL", COMPARE_AND_SET_SCRIPT, "1", key, expected, next])) === 1;
    },
  };
}

type Entry = { v: string; exp?: number };

/** In-process store; with `filePath` it is also persisted to disk (local development only). */
export function createLocalStore(filePath?: string, now: () => number = Date.now): KeyValueStore {
  let entries: Map<string, Entry> | null = filePath ? null : new Map();
  let queue: Promise<unknown> = Promise.resolve();

  // Serialise every operation so concurrent requests can't interleave a read-modify-write of the file.
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  async function load(): Promise<Map<string, Entry>> {
    if (entries) return entries;
    try {
      const parsed = JSON.parse(await fs.readFile(filePath!, "utf8")) as Record<string, Entry>;
      entries = new Map(Object.entries(parsed));
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw new StoreError("local store file is unreadable");
      entries = new Map();
    }
    return entries;
  }

  async function persist(map: Map<string, Entry>) {
    if (!filePath) return;
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(Object.fromEntries(map)), { mode: 0o600 });
    await fs.rename(tmp, filePath);
  }

  const live = (map: Map<string, Entry>, key: string): Entry | null => {
    const entry = map.get(key);
    if (!entry) return null;
    if (entry.exp !== undefined && entry.exp <= now()) {
      map.delete(key);
      return null;
    }
    return entry;
  };

  return {
    kind: filePath ? "file" : "memory",
    get: (key) => exclusive(async () => live(await load(), key)?.v ?? null),
    set: (key, value, options) =>
      exclusive(async () => {
        const map = await load();
        if (options?.onlyIfAbsent && live(map, key)) return false;
        map.set(key, { v: value, ...(options?.ttlMs ? { exp: now() + options.ttlMs } : {}) });
        await persist(map);
        return true;
      }),
    del: (key) =>
      exclusive(async () => {
        const map = await load();
        if (map.delete(key)) await persist(map);
      }),
    hit: (key, windowMs) =>
      exclusive(async () => {
        const map = await load();
        const entry = live(map, key) ?? { v: "0", exp: now() + windowMs };
        entry.v = String(Number(entry.v) + 1);
        map.set(key, entry);
        await persist(map);
        return { count: Number(entry.v), resetMs: Math.max(0, (entry.exp ?? now()) - now()) };
      }),
    compareAndSet: (key, expected, next) =>
      exclusive(async () => {
        const map = await load();
        if (live(map, key)?.v !== expected) return false;
        map.set(key, { v: next });
        await persist(map);
        return true;
      }),
  };
}

export type StoreSelection = { ok: true; store: KeyValueStore } | { ok: false; problem: string };

let cached: { signature: string; store: KeyValueStore } | null = null;

/** Picks the store for this environment (see the header comment). Safe to log `problem`: it names variables only. */
export function storeFromEnv(env: NodeJS.ProcessEnv = process.env): StoreSelection {
  const url = (env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || "").trim();
  const token = (env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  let signature: string;
  let make: () => KeyValueStore;
  if (url && token) {
    // The REST API needs the https:// URL; a pasted redis:// / rediss:// connection string (REDIS_URL, KV_URL) can't work.
    if (!/^https:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(url)) {
      return { ok: false, problem: "KV_REST_API_URL must be the database's https:// REST URL, not a redis:// connection string" };
    }
    signature = `redis|${url}|${token}`;
    make = () => createRedisRestStore(url, token);
  } else if (env.VERCEL) {
    return { ok: false, problem: "persistent storage is not connected (KV_REST_API_URL / KV_REST_API_TOKEN are missing)" };
  } else {
    const file = path.join(process.cwd(), ".data", "dev-store.json");
    signature = `file|${file}`;
    make = () => createLocalStore(file);
  }
  if (cached?.signature !== signature) cached = { signature, store: make() };
  return { ok: true, store: cached.store };
}

/** Prefix that keeps Production, Preview and local data apart even if they share one Redis database. */
export function keyPrefix(env: NodeJS.ProcessEnv = process.env): string {
  return `crestline:${env.VERCEL_ENV || "development"}`;
}
