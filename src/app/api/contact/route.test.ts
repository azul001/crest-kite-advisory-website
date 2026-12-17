import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock tests for POST /api/contact. MSAL and the Graph client are replaced with fakes, so no network request is made
// and no email can be sent. Run with `npm test`.

const msal = vi.hoisted(() => ({
  ctor: vi.fn(),
  acquireTokenByClientCredential: vi.fn(),
}));

const graph = vi.hoisted(() => ({
  init: vi.fn(),
  api: vi.fn(),
  post: vi.fn(),
  middlewareOptions: vi.fn(),
  option: vi.fn(),
}));

vi.mock("@azure/msal-node", () => ({
  LogLevel: { Error: 0 },
  ConfidentialClientApplication: vi.fn(function (this: unknown, config: unknown) {
    msal.ctor(config);
    return { acquireTokenByClientCredential: msal.acquireTokenByClientCredential };
  }),
}));

vi.mock("@microsoft/microsoft-graph-client", () => {
  const request = {
    middlewareOptions: (...args: unknown[]) => (graph.middlewareOptions(...args), request),
    option: (...args: unknown[]) => (graph.option(...args), request),
    post: (...args: unknown[]) => graph.post(...args),
  };
  return {
    RetryHandlerOptions: class {
      constructor(
        readonly delay: number,
        readonly maxRetries: number
      ) {}
    },
    Client: {
      init: (options: unknown) => {
        graph.init(options);
        return { api: (path: string) => (graph.api(path), request) };
      },
    },
  };
});

type RouteModule = typeof import("./route");
let POST: RouteModule["POST"];

const SECRET = "test-client-secret-VALUE-123";
const TOKEN = "fake-access-token-abc";
const ENV = {
  MS_TENANT_ID: "11111111-2222-3333-4444-555555555555",
  MS_CLIENT_ID: "66666666-7777-8888-9999-000000000000",
  MS_CLIENT_SECRET: SECRET,
  OUTLOOK_SENDER: "website@crestline.example",
  CONTACT_EMAIL: "enquiries@crestline.example",
  VERCEL: "1", // client IP headers are only trusted on Vercel
};

const VALID = {
  fullName: "Test Visitor",
  email: "visitor@example.org",
  phone: "+971 50 000 0000",
  entityName: "Example Holdings LLC",
  scope: "VAT Advisory",
  briefing: "TEST-BRIEFING-MARKER please call me about VAT registration.",
  consent: true,
};

let ipCounter = 0;
function post(
  body: unknown,
  { ip, contentType = "application/json", headers = {} }: { ip?: string; contentType?: string; headers?: Record<string, string> } = {}
) {
  return POST(
    new Request("http://localhost/api/contact", {
      method: "POST",
      headers: { "content-type": contentType, "x-real-ip": ip ?? `203.0.113.${++ipCounter % 250}`, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
}

let logs: string[] = [];

beforeEach(async () => {
  vi.clearAllMocks();
  // Fresh module state for every test: a new rate limiter and no cached MSAL client, so test order doesn't matter.
  vi.resetModules();
  ({ POST } = await import("./route"));
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  msal.acquireTokenByClientCredential.mockResolvedValue({ accessToken: TOKEN });
  graph.post.mockResolvedValue(undefined); // Graph answers 202 Accepted with an empty body
  logs = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function expectNoSensitiveLogs() {
  const all = logs.join("\n");
  expect(all).not.toContain(SECRET);
  expect(all).not.toContain(TOKEN);
  expect(all).not.toContain("TEST-BRIEFING-MARKER");
  expect(all).not.toContain(VALID.email);
  expect(all).not.toContain(VALID.phone);
}

describe("POST /api/contact", () => {
  it("sends a valid enquiry through Graph as the configured mailbox and returns ok", async () => {
    const res = await post(VALID);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    // App-only token from the tenant-specific authority with the Graph .default scope.
    expect(msal.ctor).toHaveBeenCalledTimes(1);
    expect(msal.ctor).toHaveBeenCalledWith(
      expect.objectContaining({
        auth: {
          clientId: ENV.MS_CLIENT_ID,
          authority: `https://login.microsoftonline.com/${ENV.MS_TENANT_ID}`,
          clientSecret: SECRET,
        },
      })
    );
    expect(msal.acquireTokenByClientCredential).toHaveBeenCalledWith({ scopes: ["https://graph.microsoft.com/.default"] });

    // The Graph client is given that token.
    const { authProvider } = graph.init.mock.calls[0][0] as { authProvider: (done: (e: unknown, t: string) => void) => void };
    const done = vi.fn();
    authProvider(done);
    expect(done).toHaveBeenCalledWith(null, TOKEN);

    // POST /users/{sender}/sendMail — sender from the environment, never from the request; no retries; bounded.
    expect(graph.api).toHaveBeenCalledWith(`/users/${encodeURIComponent(ENV.OUTLOOK_SENDER)}/sendMail`);
    expect(graph.middlewareOptions).toHaveBeenCalledWith([expect.objectContaining({ maxRetries: 0 })]);
    expect(graph.option).toHaveBeenCalledWith("signal", expect.any(AbortSignal));
    expect(graph.post).toHaveBeenCalledTimes(1);

    const { message, saveToSentItems } = graph.post.mock.calls[0][0];
    expect(saveToSentItems).toBe(true);
    expect(message.from).toBeUndefined();
    expect(message.sender).toBeUndefined();
    expect(message.toRecipients).toEqual([{ emailAddress: { address: ENV.CONTACT_EMAIL } }]);
    expect(message.replyTo).toEqual([{ emailAddress: { address: VALID.email, name: VALID.fullName } }]);
    expect(message.body.contentType).toBe("Text");
    for (const value of [VALID.fullName, VALID.email, VALID.phone, VALID.entityName, VALID.scope, VALID.briefing]) {
      expect(message.body.content).toContain(value);
    }
    expect(message.subject).toBe(`New consultation request: ${VALID.entityName} (${VALID.scope})`);
    expectNoSensitiveLogs();
  });

  it("reuses one MSAL client (and its token cache) across enquiries", async () => {
    expect((await post(VALID)).status).toBe(200);
    expect((await post(VALID)).status).toBe(200);
    expect(msal.ctor).toHaveBeenCalledTimes(1);
    expect(msal.acquireTokenByClientCredential).toHaveBeenCalledTimes(2); // MSAL itself serves the cached token
  });

  it("ignores any sender/recipient fields a visitor adds to the request", async () => {
    const res = await post({ ...VALID, sender: "ceo@crestline.example", to: "attacker@evil.example", from: "x@evil.example" });
    expect(res.status).toBe(200);
    expect(graph.api).toHaveBeenCalledWith(`/users/${encodeURIComponent(ENV.OUTLOOK_SENDER)}/sendMail`);
    const { message } = graph.post.mock.calls[0][0];
    expect(message.toRecipients).toEqual([{ emailAddress: { address: ENV.CONTACT_EMAIL } }]);
    expect(JSON.stringify(message)).not.toContain("evil.example");
  });

  it.each([
    ["missing fields", { fullName: "A" }],
    ["invalid email", { ...VALID, email: "not-an-email" }],
    ["unknown advisory scope", { ...VALID, scope: "Something else" }],
    ["privacy notice not acknowledged", { ...VALID, consent: false }],
    ["briefing too short", { ...VALID, briefing: "short" }],
  ])("rejects invalid input (%s) with 400 and sends nothing", async (_label, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect((await res.json()).retryable).toBe(false);
    expect(msal.acquireTokenByClientCredential).not.toHaveBeenCalled();
    expect(graph.post).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON and non-JSON content types", async () => {
    expect((await post("{oops")).status).toBe(400);
    expect((await post(VALID, { contentType: "text/plain" })).status).toBe(415);
    expect(graph.post).not.toHaveBeenCalled();
  });

  it("rejects oversized bodies: declared length, actual length, and chunked uploads without a length", async () => {
    // Declared Content-Length over the cap is refused before reading.
    expect((await post(VALID, { headers: { "content-length": "999999" } })).status).toBe(413);
    // Body over the cap (no Content-Length header on a constructed Request).
    expect((await post({ ...VALID, briefing: "x".repeat(30_000) })).status).toBe(413);
    // Chunked stream with no Content-Length: stopped while reading.
    const chunk = new TextEncoder().encode("x".repeat(8_000));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 100) controller.enqueue(chunk); // would be 800 KB in total
        else controller.close();
      },
    });
    const res = await POST(
      new Request("http://localhost/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "192.0.2.50" },
        body: stream,
        duplex: "half",
      } as RequestInit)
    );
    expect(res.status).toBe(413);
    expect(sent).toBeLessThan(10); // stopped early instead of buffering everything
    expect(graph.post).not.toHaveBeenCalled();
  });

  it.each(["MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET", "OUTLOOK_SENDER", "CONTACT_EMAIL"])(
    "returns a retryable 500 without calling Microsoft when %s is missing",
    async (name) => {
      vi.stubEnv(name, "");
      const res = await post(VALID);
      expect(res.status).toBe(500);
      expect(await res.json()).toMatchObject({ retryable: true });
      expect(msal.ctor).not.toHaveBeenCalled();
      expect(msal.acquireTokenByClientCredential).not.toHaveBeenCalled();
      expect(graph.post).not.toHaveBeenCalled();
      expect(logs.join("\n")).toContain(`${name} is missing`);
      expectNoSensitiveLogs();
    }
  );

  it("refuses a multi-tenant authority alias for MS_TENANT_ID", async () => {
    vi.stubEnv("MS_TENANT_ID", "common");
    const res = await post(VALID);
    expect(res.status).toBe(500);
    expect(msal.ctor).not.toHaveBeenCalled();
    expect(graph.post).not.toHaveBeenCalled();
  });

  it("returns a retryable 502 when Graph rejects the send, logging only codes", async () => {
    graph.post.mockRejectedValue(
      Object.assign(new Error(`Access is denied. token=${TOKEN}`), {
        statusCode: 403,
        code: "ErrorAccessDenied",
        requestId: "req-123",
      })
    );
    const res = await post(VALID);
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json).toMatchObject({ retryable: true });
    expect(json.ok).toBeUndefined();
    expect(logs.join("\n")).toContain("status=403 code=ErrorAccessDenied requestId=req-123");
    expectNoSensitiveLogs();
  });

  it("falls back to the request-id response header when Graph's error body has none", async () => {
    graph.post.mockRejectedValue(
      Object.assign(new Error("Forbidden"), {
        statusCode: 403,
        code: "ErrorAccessDenied",
        requestId: null,
        headers: new Headers({ "request-id": "hdr-456" }),
      })
    );
    expect((await post(VALID)).status).toBe(502);
    expect(logs.join("\n")).toContain("requestId=hdr-456");
  });

  it("returns a retryable 502 when the token request fails", async () => {
    msal.acquireTokenByClientCredential.mockRejectedValue(
      Object.assign(new Error(`AADSTS7000215: Invalid client secret ${SECRET}`), {
        errorCode: "invalid_client",
        correlationId: "corr-1",
      })
    );
    const res = await post(VALID);
    expect(res.status).toBe(502);
    expect(graph.post).not.toHaveBeenCalled();
    expect(logs.join("\n")).toContain("token: code=invalid_client correlationId=corr-1");
    expectNoSensitiveLogs();
  });

  it("returns a retryable 502 when the token request stalls", async () => {
    vi.useFakeTimers();
    msal.acquireTokenByClientCredential.mockReturnValue(new Promise(() => {})); // never settles
    const pending = post(VALID);
    await vi.advanceTimersByTimeAsync(10_000);
    const res = await pending;
    expect(res.status).toBe(502);
    expect(graph.post).not.toHaveBeenCalled();
    expect(logs.join("\n")).toContain("token: timeout after 10000ms");
  });

  it("returns a retryable 502 when Graph times out (GraphError shape from the real client)", async () => {
    // Graph client 3.1.0 wraps the fetch DOMException('TimeoutError') as { name: "Error", code: "TimeoutError", statusCode: -1 }.
    graph.post.mockRejectedValue(
      Object.assign(new Error("The operation was aborted due to timeout"), { code: "TimeoutError", statusCode: -1, requestId: null })
    );
    const res = await post(VALID);
    expect(res.status).toBe(502);
    expect(logs.join("\n")).toContain("graph: timeout after 25000ms");
  });

  it("rate-limits a client after 5 requests in 10 minutes", async () => {
    for (let i = 0; i < 5; i++) expect((await post(VALID, { ip: "198.51.100.7" })).status).toBe(200);
    const limited = await post(VALID, { ip: "198.51.100.7" });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(graph.post).toHaveBeenCalledTimes(5);
    // Another client is unaffected.
    expect((await post(VALID, { ip: "198.51.100.8" })).status).toBe(200);
  });

  it("groups IPv6 clients by /64 so rotating addresses doesn't reset the limit", async () => {
    for (let i = 1; i <= 5; i++) expect((await post(VALID, { ip: `2001:db8:abcd:12::${i}` })).status).toBe(200);
    expect((await post(VALID, { ip: "2001:0db8:abcd:0012:ffff::99" })).status).toBe(429);
    expect((await post(VALID, { ip: "2001:db8:abcd:13::1" })).status).toBe(200); // a different /64
  });

  it("ignores client-supplied IP headers when not running on Vercel", async () => {
    vi.stubEnv("VERCEL", "");
    for (let i = 0; i < 5; i++) expect((await post(VALID, { ip: `192.0.2.${i}` })).status).toBe(200);
    // A spoofed, never-seen x-real-ip doesn't buy a fresh allowance.
    expect((await post(VALID, { ip: "192.0.2.200" })).status).toBe(429);
  });
});
