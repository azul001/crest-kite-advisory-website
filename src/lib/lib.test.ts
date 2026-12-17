import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildEnquiryEmail, buildTestEmail, displayName, escapeHtml, subjectText } from "@/lib/enquiry-email";
import { createLocalStore, createRedisRestStore, StoreError, storeFromEnv } from "@/lib/kv-store";
import { classifyTokenError, createPkcePair, grantsMailSend, readOutlookConfig } from "@/lib/outlook-oauth";
import { open, openJson, seal, sealJson } from "@/lib/secure-box";
import { createHash } from "node:crypto";
import { TEST_ENV, TENANT } from "@/test/fake-microsoft";

const KEY = "k".repeat(40);

describe("secure-box", () => {
  it("round-trips and hides the plaintext", () => {
    const sealed = seal("refresh-token-secret", KEY, "p");
    expect(sealed).not.toContain("refresh-token-secret");
    expect(open(sealed, KEY, "p")).toBe("refresh-token-secret");
    expect(openJson(sealJson({ a: 1 }, KEY, "p"), KEY, "p")).toEqual({ a: 1 });
  });

  it("uses a fresh IV every time", () => {
    expect(seal("x", KEY, "p")).not.toBe(seal("x", KEY, "p"));
  });

  it("rejects a wrong key, a wrong purpose, tampering and junk without throwing", () => {
    const sealed = seal("value", KEY, "p");
    expect(open(sealed, "z".repeat(40), "p")).toBeNull();
    expect(open(sealed, KEY, "other")).toBeNull();
    const parts = sealed.split(".");
    const flipped = Buffer.from(parts[2], "base64url");
    flipped[0] ^= 1;
    expect(open([parts[0], parts[1], flipped.toString("base64url"), parts[3]].join("."), KEY, "p")).toBeNull();
    for (const junk of ["", "v1", "v1.a.b", "v2.a.b.c", "v1.%%%.b.c", null, undefined]) expect(open(junk, KEY, "p")).toBeNull();
  });
});

describe("enquiry email", () => {
  const data = {
    fullName: `Mallory <script>alert("x")</script> O'Neil`,
    email: "mallory.o'neil@example.com",
    phone: "+971 (50) 000-0000",
    entityName: "Evil & Co <b>Ltd</b>",
    scope: "VAT Advisory",
    briefing: "Line one\r\nLine two <img src=x onerror=alert(1)>\nLine three",
    consent: true,
  };

  it("escapes every visitor value and keeps line breaks", () => {
    const { html } = buildEnquiryEmail(data, new Date("2026-12-18T08:30:00Z"));
    expect(html).not.toMatch(/<script|<img|<b>Ltd/);
    expect(html).toContain("Mallory &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; O&#39;Neil");
    expect(html).toContain("Evil &amp; Co &lt;b&gt;Ltd&lt;/b&gt;");
    expect(html).toContain("Line one<br>Line two &lt;img src=x onerror=alert(1)&gt;<br>Line three");
    expect(html).toContain('href="mailto:mallory.o&#39;neil@example.com"');
    expect(html).toContain('href="tel:+971500000000"');
  });

  it("includes every form field, the received time and the privacy acknowledgement", () => {
    const { html } = buildEnquiryEmail({ ...data, fullName: "Jane Doe", entityName: "Acme Trading LLC" }, new Date("2026-12-18T08:30:00Z"));
    for (const text of ["Jane Doe", "mallory.o&#39;neil@example.com", "+971 (50) 000-0000", "Acme Trading LLC", "VAT Advisory", "Acknowledged", "Line three", "18 Dec 2026, 12:30 (Dubai time)"]) {
      expect(html).toContain(text);
    }
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('name="viewport"');
    expect(html).toContain("@media only screen and (max-width: 620px)");
  });

  it("builds a one-line subject", () => {
    expect(buildEnquiryEmail({ ...data, entityName: "Acme\r\nBcc: x@y.z" }, new Date()).subject).toBe("New consultation request: Acme Bcc: x@y.z (VAT Advisory)");
    expect(subjectText("a b\u0000c")).toBe("a b c");
    expect(subjectText("x".repeat(300)).length).toBe(200);
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });

  it("makes a visitor's name safe to show as the Reply-To display name", () => {
    expect(displayName("Jane Doe")).toBe("Jane Doe");
    expect(displayName('Arun "CEO" <arun@crestlineft.com>,\r\nBcc; x\\y')).toBe("Arun CEO arun crestlineft.com Bcc x y");
    expect(displayName("<@>")).toBe("");
    expect(displayName("x".repeat(150))).toHaveLength(100);
  });

  it("labels the admin test email clearly", () => {
    const { subject, html } = buildTestEmail("arun@crestlineft.com", new Date("2026-12-18T08:30:00Z"));
    expect(subject).toMatch(/^\[TEST\] /);
    expect(html).toContain("arun@crestlineft.com");
  });
});

describe("local store", () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it("supports TTL, set-if-absent and counters", async () => {
    let now = 1_000;
    const s = createLocalStore(undefined, () => now);
    expect(await s.set("k", "v", { ttlMs: 100 })).toBe(true);
    expect(await s.set("k", "w", { onlyIfAbsent: true })).toBe(false);
    expect(await s.get("k")).toBe("v");
    now += 101;
    expect(await s.get("k")).toBeNull();
    expect(await s.set("k", "w", { onlyIfAbsent: true })).toBe(true);
    expect(await s.hit("c", 1000)).toEqual({ count: 1, resetMs: 1000 });
    now += 400;
    expect(await s.hit("c", 1000)).toEqual({ count: 2, resetMs: 600 });
    now += 601;
    expect((await s.hit("c", 1000)).count).toBe(1);
    await s.del("k");
    expect(await s.get("k")).toBeNull();
  });

  it("compare-and-set writes only while the value is unchanged", async () => {
    const s = createLocalStore();
    expect(await s.compareAndSet("k", "a", "b")).toBe(false); // nothing stored
    expect(await s.get("k")).toBeNull();
    await s.set("k", "a");
    expect(await s.compareAndSet("k", "other", "b")).toBe(false);
    expect(await s.get("k")).toBe("a");
    expect(await s.compareAndSet("k", "a", "b")).toBe(true);
    expect(await s.get("k")).toBe("b");
  });

  it("persists to its file (owner-only permissions) and reloads it", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "cl-store-"));
    const file = path.join(dir, "nested", "store.json");
    await createLocalStore(file).set("a", "1");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ a: { v: "1" } });
    expect(await createLocalStore(file).get("a")).toBe("1");
  });
});

describe("Redis REST store", () => {
  const replies: unknown[] = [];
  const calls: { url: string; body: unknown; auth: string | null }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") });
    const next = replies.shift();
    if (next instanceof Response) return next;
    return Response.json(next);
  }) as unknown as typeof fetch;
  afterEach(() => {
    replies.length = 0;
    calls.length = 0;
  });

  it("sends Upstash REST commands with the bearer token", async () => {
    const s = createRedisRestStore("https://example.upstash.io/", "tok", fetchImpl);
    replies.push({ result: "OK" }, { result: "v" }, { result: null }, { result: 1 });
    expect(await s.set("k", "v", { ttlMs: 1500, onlyIfAbsent: true })).toBe(true);
    expect(await s.get("k")).toBe("v");
    expect(await s.set("k", "v", { onlyIfAbsent: true })).toBe(false);
    await s.del("k");
    expect(calls.map((c) => c.body)).toEqual([["SET", "k", "v", "PX", "1500", "NX"], ["GET", "k"], ["SET", "k", "v", "NX"], ["DEL", "k"]]);
    expect(calls.every((c) => c.url === "https://example.upstash.io" && c.auth === "Bearer tok")).toBe(true);
  });

  it("counts with a pipeline and repairs a counter that has no expiry", async () => {
    const s = createRedisRestStore("https://example.upstash.io", "tok", fetchImpl);
    replies.push([{ result: 1 }, { result: -1 }], { result: 1 });
    expect(await s.hit("rl", 60_000)).toEqual({ count: 1, resetMs: 60_000 });
    expect(calls[0]).toMatchObject({ url: "https://example.upstash.io/pipeline", body: [["INCR", "rl"], ["PTTL", "rl"]] });
    expect(calls[1].body).toEqual(["PEXPIRE", "rl", "60000"]);
    replies.push([{ result: 4 }, { result: 12_000 }]);
    expect(await s.hit("rl", 60_000)).toEqual({ count: 4, resetMs: 12_000 });
  });

  it("compare-and-sets with one atomic EVAL script", async () => {
    const s = createRedisRestStore("https://example.upstash.io", "tok", fetchImpl);
    replies.push({ result: 1 }, { result: 0 });
    expect(await s.compareAndSet("conn", "old", "new")).toBe(true);
    expect(await s.compareAndSet("conn", "old", "new")).toBe(false);
    const [script, ...rest] = (calls[0].body as string[]).slice(1);
    expect(calls[0].body).toEqual(["EVAL", script, "1", "conn", "old", "new"]);
    expect(rest).toEqual(["1", "conn", "old", "new"]);
    expect(script).toBe("if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2]) return 1 end return 0");
  });

  it("raises StoreError without leaking the URL or token", async () => {
    const s = createRedisRestStore("https://secret-host.upstash.io", "secret-token", fetchImpl);
    replies.push(Response.json({ error: "WRONGPASS" }, { status: 401 }));
    const err = await s.get("k").catch((e) => e);
    expect(err).toBeInstanceOf(StoreError);
    expect(String(err.message)).not.toMatch(/secret-host|secret-token|WRONGPASS/);
    replies.push({ error: "ERR syntax" });
    await expect(s.get("k")).rejects.toBeInstanceOf(StoreError);
  });

  it("is chosen from KV_* or UPSTASH_* variables, and is required on Vercel", () => {
    expect(storeFromEnv({ KV_REST_API_URL: "https://a.upstash.io", KV_REST_API_TOKEN: "t" } as unknown as NodeJS.ProcessEnv)).toMatchObject({ ok: true, store: { kind: "redis" } });
    expect(storeFromEnv({ UPSTASH_REDIS_REST_URL: "https://a.upstash.io", UPSTASH_REDIS_REST_TOKEN: "t" } as unknown as NodeJS.ProcessEnv)).toMatchObject({ ok: true, store: { kind: "redis" } });
    expect(storeFromEnv({ VERCEL: "1" } as unknown as NodeJS.ProcessEnv)).toMatchObject({ ok: false });
    expect(storeFromEnv({} as unknown as NodeJS.ProcessEnv)).toMatchObject({ ok: true, store: { kind: "file" } });
  });

  it("refuses a redis:// connection string in place of the REST URL, without echoing it", () => {
    const r = storeFromEnv({ VERCEL: "1", KV_REST_API_URL: "rediss://default:pw-123@a.upstash.io:6379", KV_REST_API_TOKEN: "t" } as unknown as NodeJS.ProcessEnv);
    expect(r).toMatchObject({ ok: false });
    expect(JSON.stringify(r)).not.toContain("pw-123");
  });
});

describe("OAuth helpers", () => {
  it("creates an S256 PKCE pair", () => {
    const { verifier, challenge } = createPkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });

  it("classifies token errors without copying error_description", () => {
    const r = classifyTokenError(400, { error: "invalid_grant", error_codes: [700082], trace_id: "t1", correlation_id: "c1", error_description: "user arun@x" } as never);
    expect(r).toMatchObject({ kind: "reconnect", code: "invalid_grant AADSTS700082" });
    expect(r.message).toBe("invalid_grant AADSTS700082 traceId=t1 correlationId=c1");
    expect(classifyTokenError(401, { error: "invalid_client", error_codes: [7000222] }).kind).toBe("config");
    expect(classifyTokenError(400, { error: "interaction_required", error_codes: [50076] }).kind).toBe("reconnect");
    expect(classifyTokenError(503, null).kind).toBe("transient");
    expect(classifyTokenError(429, null).kind).toBe("transient");
    expect(classifyTokenError(400, { error: "temporarily_unavailable" }).kind).toBe("transient");
  });

  it("recognises Mail.Send in the granted scopes", () => {
    expect(grantsMailSend("https://graph.microsoft.com/Mail.Send User.Read")).toBe(true);
    expect(grantsMailSend("Mail.Send")).toBe(true);
    expect(grantsMailSend("Mail.Read Mail.Send.Shared User.Read")).toBe(false);
  });

  it("names missing or weak settings without echoing values", () => {
    const r = readOutlookConfig({ MS_TENANT_ID: "common", OUTLOOK_SENDER: "nope", OUTLOOK_TOKEN_ENCRYPTION_KEY: "short-secret" } as unknown as NodeJS.ProcessEnv);
    expect(r.ok).toBe(false);
    const problems = (r as { problems: string[] }).problems.join("\n");
    expect(problems).toContain("MS_TENANT_ID must be the tenant ID");
    expect(problems).toContain("OUTLOOK_TOKEN_ENCRYPTION_KEY must be at least 32 characters");
    expect(problems).not.toContain("short-secret");
  });

  it("requires MS_TENANT_ID to be the tenant GUID, not a domain name", () => {
    const withTenant = (id: string) => readOutlookConfig({ ...TEST_ENV, MS_TENANT_ID: id } as unknown as NodeJS.ProcessEnv);
    const domain = withTenant("crestlineft.onmicrosoft.com");
    expect(domain.ok).toBe(false);
    expect((domain as { problems: string[] }).problems).toEqual(["MS_TENANT_ID must be the Directory (tenant) ID, a GUID (not a domain name)"]);
    expect(withTenant(TENANT.toUpperCase()).ok).toBe(true);
    expect(withTenant(` ${TENANT} `).ok).toBe(true);
  });
});
