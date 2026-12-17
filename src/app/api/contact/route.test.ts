import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RECIPIENT, SENDER, TEST_ENV, TENANT, USER_OID, createFakeMicrosoft, sendMailRequests, tokenRequests, type FakeMicrosoft } from "@/test/fake-microsoft";

// /api/contact end to end against a fake Microsoft: no network, nothing is ever sent.

const h = vi.hoisted(() => ({ store: null as null | import("@/lib/kv-store").KeyValueStore }));

vi.mock("@/lib/kv-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/kv-store")>();
  return {
    ...actual,
    storeFromEnv: () =>
      h.store ? { ok: true, store: h.store } : { ok: false, problem: "persistent storage is not connected (KV_REST_API_URL / KV_REST_API_TOKEN are missing)" },
  };
});

const { POST } = await import("./route");
const { createLocalStore } = await import("@/lib/kv-store");
const { outlookDepsFromEnv, saveNewConnection, loadConnection } = await import("@/lib/outlook-connection");
const { resetFallbackLimiters } = await import("@/lib/rate-limit");

const VALID = {
  fullName: "Jane Doe",
  email: "jane.doe@example.org",
  phone: "+971 50 123 4567",
  entityName: "Acme Trading LLC",
  scope: "VAT Advisory",
  briefing: "We need help registering for VAT before next quarter.",
  consent: true,
  cl_ref: "",
  fillMs: 8_000,
};

const post = (body: unknown, init: { headers?: Record<string, string>; raw?: string } = {}) =>
  POST(
    new Request("http://localhost:3000/api/contact", {
      method: "POST",
      headers: { "content-type": "application/json", ...init.headers },
      body: init.raw ?? JSON.stringify(body),
    })
  );

let fake: FakeMicrosoft;
let logs: string[];

async function connectOutlook(expiresInMs = 3600_000) {
  const deps = outlookDepsFromEnv();
  if (!deps.ok) throw new Error(deps.problems.join());
  await saveNewConnection(
    deps.deps,
    { accessToken: "access-0", refreshToken: "refresh-0", idToken: null, expiresAt: Date.now() + expiresInMs, scope: "Mail.Send" },
    { id: USER_OID, userPrincipalName: SENDER, mail: SENDER, displayName: "Arun" },
    TENANT
  );
}

beforeEach(() => {
  h.store = createLocalStore();
  resetFallbackLimiters();
  fake = createFakeMicrosoft();
  vi.stubGlobal("fetch", fake.fetch);
  for (const [k, v] of Object.entries(TEST_ENV)) vi.stubEnv(k, v);
  vi.stubEnv("VERCEL", "");
  logs = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(args.join(" ")));
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SENSITIVE = [/access-0|refresh-0|access-token|refresh-token/, new RegExp(TEST_ENV.MS_CLIENT_SECRET), new RegExp(TEST_ENV.OUTLOOK_TOKEN_ENCRYPTION_KEY), /Jane|jane\.doe|Acme|VAT before/];
const expectNoSensitiveLogs = () => {
  for (const line of logs) for (const re of SENSITIVE) expect(line).not.toMatch(re);
};

describe("POST /api/contact: sending", () => {
  it("sends one HTML email as the connected mailbox, to CONTACT_EMAIL, with Reply-To = visitor", async () => {
    await connectOutlook();
    const res = await post(VALID);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const sends = sendMailRequests(fake);
    expect(sends).toHaveLength(1);
    const [send] = sends;
    expect(send.url).toBe("https://graph.microsoft.com/v1.0/me/sendMail");
    expect(send.headers.get("authorization")).toBe("Bearer access-0");
    const { message, saveToSentItems } = send.json;
    expect(saveToSentItems).toBe(true);
    expect(message.subject).toBe("New consultation request: Acme Trading LLC (VAT Advisory)");
    expect(message.body.contentType).toBe("HTML");
    for (const v of ["Jane Doe", "jane.doe@example.org", "+971 50 123 4567", "Acme Trading LLC", "VAT Advisory", "We need help registering for VAT"]) {
      expect(message.body.content).toContain(v);
    }
    expect(message.toRecipients).toEqual([{ emailAddress: { address: RECIPIENT } }]);
    expect(message.replyTo).toEqual([{ emailAddress: { address: "jane.doe@example.org", name: "Jane Doe" } }]);
    expect(message).not.toHaveProperty("from");
    expect(message).not.toHaveProperty("sender");
    expectNoSensitiveLogs();
  });

  it("ignores sender/recipient fields supplied by the visitor", async () => {
    await connectOutlook();
    const res = await post({ ...VALID, from: "ceo@crestlineft.com", to: "attacker@example.com", toRecipients: ["x@y.z"], sender: "a@b.c" });
    expect(res.status).toBe(200);
    const { message } = sendMailRequests(fake)[0].json;
    expect(message.toRecipients).toEqual([{ emailAddress: { address: RECIPIENT } }]);
    expect(JSON.stringify(message)).not.toMatch(/attacker|ceo@|x@y\.z|a@b\.c/);
  });

  it("escapes HTML in the email", async () => {
    await connectOutlook();
    await post({ ...VALID, fullName: "<b>Jane</b>", briefing: "<script>alert(1)</script> please call" });
    const html = sendMailRequests(fake)[0].json.message.body.content as string;
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;Jane&lt;/b&gt;");
  });

  it("keeps the visitor's name from posing as another address in Reply-To", async () => {
    await connectOutlook();
    expect((await post({ ...VALID, fullName: 'Arun "CEO" <arun@crestlineft.com>' })).status).toBe(200);
    expect(sendMailRequests(fake)[0].json.message.replyTo).toEqual([{ emailAddress: { address: "jane.doe@example.org", name: "Arun CEO arun crestlineft.com" } }]);
  });

  it("refreshes an expired access token first and stores the rotated refresh token", async () => {
    await connectOutlook(-1);
    expect((await post(VALID)).status).toBe(200);
    expect(tokenRequests(fake).map((p) => p.get("grant_type"))).toEqual(["refresh_token"]);
    expect(sendMailRequests(fake)[0].headers.get("authorization")).toBe("Bearer access-token-1");
    const deps = outlookDepsFromEnv();
    expect(deps.ok && (await loadConnection(deps.deps))).toMatchObject({ record: { refreshToken: "refresh-token-1" } });
  });
});

describe("POST /api/contact: failures never show success", () => {
  it("returns 503 when Outlook was never connected", async () => {
    const res = await post(VALID);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "We couldn't send your request just now. Please try again.", retryable: true });
    expect(logs.join("\n")).toContain("[contact] Outlook is unavailable (not_connected");
    expect(logs.join("\n")).toContain("To fix: open /admin/outlook on this site and sign in with Microsoft once to connect Outlook.");
    expect(sendMailRequests(fake)).toHaveLength(0);
  });

  it("tells the developer why (devHint) only on the local dev server", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const dev = await (await post(VALID)).json();
    expect(dev).toMatchObject({ error: "We couldn't send your request just now. Please try again.", retryable: true });
    expect(dev.devHint).toBe(
      "Outlook is unavailable (not_connected). To fix: open /admin/outlook on this site and sign in with Microsoft once to connect Outlook."
    );

    vi.stubEnv("VERCEL", "1"); // a Vercel deployment never gets it, whatever NODE_ENV says
    expect(await (await post(VALID, { headers: { "x-real-ip": "203.0.113.50" } })).json()).not.toHaveProperty("devHint");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("NODE_ENV", "production"); // nor does `next start`
    expect(await (await post(VALID)).json()).not.toHaveProperty("devHint");
  });

  it("returns 503 and flags reconnect when Microsoft revoked the grant", async () => {
    await connectOutlook(-1);
    fake.tokenResponse = () => ({ status: 400, body: { error: "invalid_grant", error_codes: [700082], error_description: "expired for jane" } });
    expect((await post(VALID)).status).toBe(503);
    expect(logs.join("\n")).toContain("reconnect_required");
    expect(logs.join("\n")).toContain("AADSTS700082");
    expect(sendMailRequests(fake)).toHaveLength(0);
    expectNoSensitiveLogs();
  });

  it("returns 502 when Graph refuses, logging only status, code and request id", async () => {
    await connectOutlook();
    fake.sendMailStatus = () => ({ status: 403, body: { error: { code: "ErrorAccessDenied", message: "Access is denied." } }, headers: { "request-id": "req-123" } });
    const res = await post(VALID);
    expect(res.status).toBe(502);
    expect((await res.json()).retryable).toBe(true);
    expect(logs.join("\n")).toContain("[contact] Sending failed (graph: status=403 code=ErrorAccessDenied requestId=req-123); enquiry not sent.");
    expectNoSensitiveLogs();
  });

  it("retries once after a 401 with a refreshed token", async () => {
    await connectOutlook();
    let n = 0;
    fake.sendMailStatus = () => (++n === 1 ? { status: 401, body: { error: { code: "InvalidAuthenticationToken" } } } : { status: 202 });
    expect((await post(VALID)).status).toBe(200);
    expect(sendMailRequests(fake)).toHaveLength(2);
  });

  it.each(["MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET", "OUTLOOK_SENDER", "CONTACT_EMAIL", "OUTLOOK_TOKEN_ENCRYPTION_KEY"])(
    "returns 500 without calling Microsoft when %s is missing",
    async (name) => {
      vi.stubEnv(name, "");
      const res = await post(VALID);
      expect(res.status).toBe(500);
      expect(logs.join("\n")).toContain(`${name} is missing`);
      expect(fake.fetch).not.toHaveBeenCalled();
    }
  );

  it("returns 500 when persistent storage isn't connected", async () => {
    h.store = null;
    expect((await post(VALID)).status).toBe(500);
    expect(logs.join("\n")).toContain("KV_REST_API_URL");
  });
});

describe("POST /api/contact: spam protection", () => {
  it.each([
    ["no fill time", { fillMs: undefined }],
    ["no fill time", { fillMs: "9000" }],
    ["trap field filled and sent too quickly", { cl_ref: "http://spam.example", fillMs: 800 }],
    ["trap field filled and sent too quickly", { cl_ref: 5, fillMs: 800 }],
  ])("drops a clear bot submission (%s) with a normal-looking 200 and sends nothing", async (reason, patch) => {
    await connectOutlook();
    const res = await post({ ...VALID, ...patch });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(logs.join("\n")).toContain(`[contact] Dropped a likely automated submission (${reason}); nothing sent.`);
  });

  it("asks someone who sent the form too quickly to send it again, instead of pretending it arrived", async () => {
    await connectOutlook();
    const res = await post({ ...VALID, fillMs: 800 });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Please wait a moment and send the form again.", retryable: true });
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(logs.join("\n")).toContain("[contact] Submission came faster than a person can type (sent too quickly); asked to resend, nothing sent.");
  });

  it("delivers an enquiry whose hidden field was filled at a human pace (e.g. by autofill), marked [Possible spam]", async () => {
    await connectOutlook();
    const res = await post({ ...VALID, cl_ref: "Acme Trading LLC" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const sends = sendMailRequests(fake);
    expect(sends).toHaveLength(1);
    expect(sends[0].json.message.subject).toBe("[Possible spam] New consultation request: Acme Trading LLC (VAT Advisory)");
    expect(logs.join("\n")).toContain('sending it marked "[Possible spam]"');
    expectNoSensitiveLogs();
  });

  it("no longer treats the old field name (company_url) as the trap", async () => {
    await connectOutlook();
    expect((await post({ ...VALID, company_url: "Acme Trading LLC" })).status).toBe(200);
    expect(sendMailRequests(fake)[0].json.message.subject).not.toMatch(/Possible spam/);
  });
});

describe("POST /api/contact: validation and request checks", () => {
  it.each([
    ["missing name", { fullName: "" }],
    ["bad email", { email: "not-an-email" }],
    ["bad phone", { phone: "call me maybe" }],
    ["unknown scope", { scope: "Crypto Mining" }],
    ["no consent", { consent: false }],
    ["briefing too long", { briefing: "x".repeat(5001) }],
  ])("rejects %s with 400 and sends nothing", async (_, patch) => {
    await connectOutlook();
    const res = await post({ ...VALID, ...patch });
    expect(res.status).toBe(400);
    expect((await res.json()).retryable).toBe(false);
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON (400) and non-JSON (415)", async () => {
    expect((await post(null, { raw: "{nope" })).status).toBe(400);
    expect((await post(null, { raw: "a=b", headers: { "content-type": "text/plain" } })).status).toBe(415);
  });

  it("rejects oversized bodies, including chunked uploads without Content-Length", async () => {
    expect((await post(null, { raw: "{}", headers: { "content-length": "999999" } })).status).toBe(413);
    expect((await post({ ...VALID, briefing: "x".repeat(30_000) })).status).toBe(413);

    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++;
        controller.enqueue(new Uint8Array(4096).fill(32));
        if (sent > 1000) controller.close();
      },
    });
    const res = await POST(new Request("http://localhost:3000/api/contact", { method: "POST", headers: { "content-type": "application/json" }, body: stream, duplex: "half" } as RequestInit));
    expect(res.status).toBe(413);
    expect(sent).toBeLessThan(10);
  });
});

describe("POST /api/contact: rate limiting", () => {
  it("allows 5 per 10 minutes, then 429 with Retry-After", async () => {
    await connectOutlook();
    for (let i = 0; i < 5; i++) expect((await post(VALID)).status).toBe(200);
    const res = await post(VALID);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(sendMailRequests(fake)).toHaveLength(5);
  });

  it("under `npm run dev` (local testing), has no rate limit and no minimum fill time", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await connectOutlook();
    for (let i = 0; i < 12; i++) expect((await post({ ...VALID, fillMs: 0 })).status).toBe(200);
    expect(sendMailRequests(fake)).toHaveLength(12);
    // The hidden trap field still works locally: with no minimum time to fail, the enquiry arrives marked.
    expect((await post({ ...VALID, cl_ref: "http://spam.example", fillMs: 0 })).status).toBe(200);
    expect(sendMailRequests(fake)[12].json.message.subject).toMatch(/^\[Possible spam\] /);
  });

  it("keeps the minimum fill time outside the local dev server", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await connectOutlook();
    const res = await post({ ...VALID, fillMs: 0 });
    expect(res.status).toBe(400);
    expect((await res.json()).retryable).toBe(true);
    expect(sendMailRequests(fake)).toHaveLength(0);
    expect(logs.join("\n")).toContain("sent too quickly");
  });

  it("uses the production limit on Vercel even if NODE_ENV says development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", "1");
    await connectOutlook();
    const from = (ip: string) => post(VALID, { headers: { "x-real-ip": ip } });
    for (let i = 0; i < 5; i++) expect((await from("203.0.113.9")).status).toBe(200);
    expect((await from("203.0.113.9")).status).toBe(429);
  });

  it("on Vercel, counts per client IP", async () => {
    vi.stubEnv("VERCEL", "1");
    await connectOutlook();
    const from = (ip: string) => post(VALID, { headers: { "x-real-ip": ip } });
    for (let i = 0; i < 5; i++) expect((await from("203.0.113.7")).status).toBe(200);
    expect((await from("203.0.113.7")).status).toBe(429);
    expect((await from("198.51.100.2")).status).toBe(200);
  });

  it("refuses non-JSON before counting, so cross-site form posts can't use up a visitor's allowance", async () => {
    vi.stubEnv("VERCEL", "1");
    await connectOutlook();
    const headers = { "x-real-ip": "203.0.113.20" };
    for (let i = 0; i < 8; i++) {
      expect((await post(null, { raw: "fullName=x", headers: { ...headers, "content-type": "application/x-www-form-urlencoded" } })).status).toBe(415);
    }
    expect((await post(VALID, { headers })).status).toBe(200);
  });

  it("stops sending after 200 enquiries in 24 hours across all visitors; rejected input doesn't count", async () => {
    vi.stubEnv("VERCEL", "1");
    await connectOutlook();
    const ip = (block: number, i: number) => `198.51.${block}.${Math.floor(i / 5) + 1}`; // 5 per address: under the per-visitor limit
    for (let i = 0; i < 250; i++) expect((await post({ ...VALID, email: "nope" }, { headers: { "x-real-ip": ip(10, i) } })).status).toBe(400);
    for (let i = 0; i < 200; i++) expect((await post(VALID, { headers: { "x-real-ip": ip(20, i) } })).status).toBe(200);
    const res = await post(VALID, { headers: { "x-real-ip": "192.0.2.1" } });
    expect(res.status).toBe(503);
    expect((await res.json()).retryable).toBe(true);
    expect(sendMailRequests(fake)).toHaveLength(200);
    expect(logs.join("\n")).toContain("[contact] Daily sending cap reached (200 enquiries in 24 hours); enquiry not sent.");
  });
});
