import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ID, RECIPIENT, SENDER, TEST_ENV, TENANT, USER_OID, createFakeMicrosoft, idToken, sendMailRequests, tokenRequests, type FakeMicrosoft } from "@/test/fake-microsoft";

// The admin Connect Outlook flow against a fake Microsoft: authorize redirect, callback checks, session, status,
// test email, disconnect, logout and the scheduled refresh. No network; nothing is ever sent.

const h = vi.hoisted(() => ({
  store: null as null | import("@/lib/kv-store").KeyValueStore,
  /** Stand-in for next/server connection(): outside Next it would throw; here it can simulate a build-time prerender. */
  connection: async () => {},
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: () => h.connection(),
}));
vi.mock("@/lib/kv-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/kv-store")>();
  return { ...actual, storeFromEnv: () => (h.store ? { ok: true, store: h.store } : { ok: false, problem: "persistent storage is not connected" }) };
});

const connect = (await import("./connect/route")).GET;
const callback = (await import("./callback/route")).GET;
const status = (await import("./status/route")).GET;
const disconnect = (await import("./disconnect/route")).POST;
const testEmail = (await import("./test/route")).POST;
const logout = (await import("./logout/route")).POST;
const cron = (await import("../../cron/outlook-refresh/route")).GET;
const { createLocalStore } = await import("@/lib/kv-store");
const { outlookDepsFromEnv, loadConnection, saveNewConnection } = await import("@/lib/outlook-connection");
const { resetFallbackLimiters } = await import("@/lib/rate-limit");

const ORIGIN = "http://localhost:3000";
let fake: FakeMicrosoft;
let logs: string[];

const cookieValue = (setCookie: string) => setCookie.split(";")[0];
const setCookies = (res: Response) => res.headers.getSetCookie();
const location = (res: Response) => res.headers.get("location") ?? "";

/** Runs /connect and returns what the browser would carry back to /callback. */
async function startSignIn(origin = ORIGIN) {
  const res = await connect(new Request(`${origin}/api/admin/outlook/connect`));
  expect(res.status).toBe(303);
  const authorize = new URL(location(res));
  const stateCookie = setCookies(res).find((c) => /cl_oauth=/.test(c))!;
  fake.nonce = authorize.searchParams.get("nonce");
  return { res, authorize, stateCookie, state: authorize.searchParams.get("state")! };
}

async function finishSignIn(s: Awaited<ReturnType<typeof startSignIn>>, query?: string) {
  const q = query ?? `code=auth-code-1&state=${encodeURIComponent(s.state)}`;
  return callback(new Request(`${ORIGIN}/api/admin/outlook/callback?${q}`, { headers: { cookie: cookieValue(s.stateCookie) } }));
}

async function signedInCookie() {
  const res = await finishSignIn(await startSignIn());
  expect(location(res)).toBe(`${ORIGIN}/admin/outlook?result=connected`);
  return cookieValue(setCookies(res).find((c) => /cl_admin=/.test(c))!);
}

const adminPost = (handler: (r: Request) => Promise<Response>, path: string, headers: Record<string, string>) =>
  handler(new Request(`${ORIGIN}${path}`, { method: "POST", headers }));

beforeEach(() => {
  h.store = createLocalStore();
  h.connection = async () => {};
  resetFallbackLimiters();
  fake = createFakeMicrosoft();
  vi.stubGlobal("fetch", fake.fetch);
  for (const [k, v] of Object.entries(TEST_ENV)) vi.stubEnv(k, v);
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("CRON_SECRET", "");
  logs = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(args.join(" ")));
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("prerendering", () => {
  it("every GET route calls connection() before touching settings, storage or Microsoft", async () => {
    // During `next build`, connection() never resolves for a prerender; model that as a rejection.
    h.connection = () => Promise.reject(new Error("prerender stopped"));
    for (const [name, handler] of [["connect", connect], ["callback", callback], ["status", status], ["cron", cron]] as const) {
      await expect(handler(new Request(`${ORIGIN}/x?code=c&state=s`)), name).rejects.toThrow("prerender stopped");
    }
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });
});

describe("connect", () => {
  it("redirects to the tenant's v2.0 authorize endpoint with PKCE, state, nonce and the right scopes", async () => {
    const { authorize, stateCookie } = await startSignIn();
    expect(`${authorize.origin}${authorize.pathname}`).toBe(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`);
    const p = Object.fromEntries(authorize.searchParams);
    expect(p).toMatchObject({
      client_id: CLIENT_ID,
      response_type: "code",
      response_mode: "query",
      redirect_uri: `${ORIGIN}/api/admin/outlook/callback`,
      code_challenge_method: "S256",
      login_hint: SENDER,
    });
    expect(p.scope.split(" ")).toEqual(["openid", "profile", "offline_access", "https://graph.microsoft.com/User.Read", "https://graph.microsoft.com/Mail.Send"]);
    expect(p.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.state.length).toBeGreaterThanOrEqual(43);
    expect(p.nonce.length).toBeGreaterThanOrEqual(43);
    // No secret or verifier in the URL.
    expect(authorize.toString()).not.toContain(TEST_ENV.MS_CLIENT_SECRET);
    expect(stateCookie).toMatch(/^cl_oauth=v1\./);
    expect(stateCookie).toContain("HttpOnly");
    expect(stateCookie).toContain("SameSite=Lax");
    expect(stateCookie).toContain("Path=/api/admin/outlook/callback");
    expect(stateCookie).toContain("Max-Age=600");
  });

  it("uses __Secure- cookies over HTTPS", async () => {
    const res = await connect(new Request("https://crest-kite-advisory-website.vercel.app/api/admin/outlook/connect"));
    const cookie = setCookies(res)[0];
    expect(cookie).toMatch(/^__Secure-cl_oauth=/);
    expect(cookie).toContain("Secure");
    expect(new URL(location(res)).searchParams.get("redirect_uri")).toBe("https://crest-kite-advisory-website.vercel.app/api/admin/outlook/callback");
  });

  it("sends the admin back with not_configured when settings are missing", async () => {
    vi.stubEnv("MS_CLIENT_SECRET", "");
    const res = await connect(new Request(`${ORIGIN}/api/admin/outlook/connect`));
    expect(location(res)).toBe(`${ORIGIN}/admin/outlook?result=not_configured`);
  });

  it("is rate limited", async () => {
    for (let i = 0; i < 10; i++) await connect(new Request(`${ORIGIN}/api/admin/outlook/connect`));
    const res = await connect(new Request(`${ORIGIN}/api/admin/outlook/connect`));
    expect(location(res)).toBe(`${ORIGIN}/admin/outlook?result=rate_limited`);
  });
});

describe("callback", () => {
  it("redeems the code with the PKCE verifier, stores the encrypted connection and starts an admin session", async () => {
    const s = await startSignIn();
    const res = await finishSignIn(s);
    expect(res.status).toBe(303);
    expect(location(res)).toBe(`${ORIGIN}/admin/outlook?result=connected`);

    const [tokenReq] = tokenRequests(fake);
    expect(tokenReq.get("grant_type")).toBe("authorization_code");
    expect(tokenReq.get("code")).toBe("auth-code-1");
    expect(tokenReq.get("redirect_uri")).toBe(`${ORIGIN}/api/admin/outlook/callback`);
    expect(tokenReq.get("client_secret")).toBe(TEST_ENV.MS_CLIENT_SECRET);
    const challenge = createHash("sha256").update(tokenReq.get("code_verifier")!).digest("base64url");
    expect(challenge).toBe(s.authorize.searchParams.get("code_challenge"));

    const cookies = setCookies(res);
    expect(cookies.find((c) => c.startsWith("cl_oauth="))).toContain("Max-Age=0");
    const session = cookies.find((c) => c.startsWith("cl_admin="))!;
    expect(session).toContain("HttpOnly");
    expect(session).toContain("SameSite=Strict");
    expect(session).toContain("Path=/");

    const deps = outlookDepsFromEnv();
    const loaded = deps.ok ? await loadConnection(deps.deps) : null;
    expect(loaded).toMatchObject({ state: "ok", record: { status: "connected", refreshToken: "refresh-token-1", account: { upn: SENDER, oid: USER_OID, tid: TENANT } } });
    expect(JSON.stringify(logs)).not.toMatch(/refresh-token|access-token|auth-code|test-client-secret/);
  });

  it.each([
    ["a missing state cookie", (s: Awaited<ReturnType<typeof startSignIn>>) => callback(new Request(`${ORIGIN}/api/admin/outlook/callback?code=c&state=${s.state}`)), "expired"],
    ["a mismatched state", (s: Awaited<ReturnType<typeof startSignIn>>) => finishSignIn(s, "code=c&state=forged"), "expired"],
    ["no code", (s: Awaited<ReturnType<typeof startSignIn>>) => finishSignIn(s, `state=${s.state}`), "expired"],
    ["a cancelled sign-in", (s: Awaited<ReturnType<typeof startSignIn>>) => finishSignIn(s, "error=access_denied&error_description=user+cancelled"), "cancelled"],
    ["another sign-in error", (s: Awaited<ReturnType<typeof startSignIn>>) => finishSignIn(s, "error=server_error%0Afake-log-line"), "signin_failed"],
  ])("rejects %s without calling the token endpoint", async (_, run, result) => {
    const s = await startSignIn();
    const res = await run(s);
    expect(location(res)).toBe(`${ORIGIN}/admin/outlook?result=${result}`);
    expect(tokenRequests(fake)).toHaveLength(0);
    expect(setCookies(res).some((c) => c.startsWith("cl_admin="))).toBe(false);
    expect(logs.join("\n")).not.toContain("fake-log-line");
  });

  it("rejects an expired state cookie", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const s = await startSignIn();
    vi.setSystemTime(Date.now() + 11 * 60_000);
    expect(location(await finishSignIn(s))).toBe(`${ORIGIN}/admin/outlook?result=expired`);
  });

  const reject = async (result: string) => {
    const res = await finishSignIn(await startSignIn());
    expect(location(res)).toBe(`${ORIGIN}/admin/outlook?result=${result}`);
    expect(setCookies(res).some((c) => c.startsWith("cl_admin="))).toBe(false);
    const deps = outlookDepsFromEnv();
    expect(deps.ok && (await loadConnection(deps.deps))).toEqual({ state: "none" });
  };

  it("refuses a different Microsoft account and stores nothing", async () => {
    fake.meResponse = () => ({ status: 200, body: { id: USER_OID, userPrincipalName: "someone.else@crestlineft.com", mail: "someone.else@crestlineft.com" } });
    await reject("wrong_account");
  });

  it("refuses when /me is a different user than the ID token", async () => {
    fake.meResponse = () => ({ status: 200, body: { id: "other-oid", userPrincipalName: SENDER, mail: SENDER } });
    await reject("wrong_account");
  });

  it("accepts the sender by primary SMTP address when the UPN differs", async () => {
    fake.meResponse = () => ({ status: 200, body: { id: USER_OID, userPrincipalName: "arun_k@crestlineft.onmicrosoft.com", mail: "Arun@CrestLineFT.com" } });
    const res = await finishSignIn(await startSignIn());
    expect(location(res)).toBe(`${ORIGIN}/admin/outlook?result=connected`);
  });

  it("refuses an ID token from another tenant or with the wrong nonce", async () => {
    const base = fake.tokenResponse;
    fake.tokenResponse = (p) => {
      const r = base(p);
      r.body.id_token = idToken({ tid: "00000000-0000-0000-0000-000000000000", oid: USER_OID, nonce: fake.nonce });
      return r;
    };
    await reject("signin_failed");
    fake.tokenResponse = (p) => {
      const r = base(p);
      r.body.id_token = idToken({ tid: TENANT, oid: USER_OID, nonce: "replayed" });
      return r;
    };
    await reject("signin_failed");
  });

  it("refuses when offline_access or Mail.Send wasn't granted", async () => {
    const base = fake.tokenResponse;
    fake.tokenResponse = (p) => {
      const r = base(p);
      delete r.body.refresh_token;
      return r;
    };
    await reject("no_offline_access");
    fake.tokenResponse = (p) => {
      const r = base(p);
      r.body.scope = "https://graph.microsoft.com/User.Read openid profile";
      return r;
    };
    await reject("no_mail_send");
  });

  it("reports a bad client secret as config_error", async () => {
    fake.tokenResponse = () => ({ status: 401, body: { error: "invalid_client", error_codes: [7000215], error_description: "Invalid client secret provided." } });
    await reject("config_error");
    expect(logs.join("\n")).toContain("invalid_client AADSTS7000215");
    expect(logs.join("\n")).not.toContain("Invalid client secret provided");
  });
});

describe("status, test email, disconnect, logout", () => {
  it("shows only configuration state without a session", async () => {
    const res = await status(new Request(`${ORIGIN}/api/admin/outlook/status`));
    const redirectUri = `${ORIGIN}/api/admin/outlook/callback`;
    expect(await res.json()).toEqual({ configured: true, signedIn: false, redirectUri });
    expect(res.headers.get("cache-control")).toBe("no-store");
    vi.stubEnv("OUTLOOK_TOKEN_ENCRYPTION_KEY", "");
    expect(await (await status(new Request(`${ORIGIN}/api/admin/outlook/status`))).json()).toEqual({
      configured: false,
      signedIn: false,
      problems: ["OUTLOOK_TOKEN_ENCRYPTION_KEY is missing"],
      redirectUri,
    });
  });

  it("shows the connection to the admin, without tokens", async () => {
    const cookie = await signedInCookie();
    const body = await (await status(new Request(`${ORIGIN}/api/admin/outlook/status`, { headers: { cookie } }))).json();
    expect(body).toMatchObject({ configured: true, signedIn: true, sender: SENDER, recipient: RECIPIENT, storage: "memory", connection: { state: "connected", account: { upn: SENDER } } });
    expect(JSON.stringify(body)).not.toMatch(/access-token-\d|refresh-token-\d|accessToken|refreshToken/);
  });

  it("ignores a tampered session cookie or one issued for a different sender", async () => {
    const cookie = await signedInCookie();
    // Flip one bit of the GCM tag. (Editing the last base64url characters isn't reliable: the final character carries
    // only 2 data bits, so some edits decode to the same bytes.)
    const eq = cookie.indexOf("=");
    const parts = cookie.slice(eq + 1).split(".");
    const tag = Buffer.from(parts[3], "base64url");
    tag[0] ^= 1;
    const tampered = `${cookie.slice(0, eq + 1)}${[parts[0], parts[1], parts[2], tag.toString("base64url")].join(".")}`;
    expect(tampered).not.toBe(cookie);
    expect((await (await status(new Request(`${ORIGIN}/api/admin/outlook/status`, { headers: { cookie: tampered } }))).json()).signedIn).toBe(false);
    vi.stubEnv("OUTLOOK_SENDER", "website@crestlineft.com");
    expect((await (await status(new Request(`${ORIGIN}/api/admin/outlook/status`, { headers: { cookie } }))).json()).signedIn).toBe(false);
  });

  it("sends a labelled test email to CONTACT_EMAIL for the admin only", async () => {
    const cookie = await signedInCookie();
    expect((await adminPost(testEmail, "/api/admin/outlook/test", { origin: ORIGIN })).status).toBe(401);
    expect((await adminPost(testEmail, "/api/admin/outlook/test", { cookie })).status).toBe(403);
    expect((await adminPost(testEmail, "/api/admin/outlook/test", { cookie, origin: "https://evil.example" })).status).toBe(403);
    expect(sendMailRequests(fake)).toHaveLength(0);

    const res = await adminPost(testEmail, "/api/admin/outlook/test", { cookie, origin: ORIGIN });
    expect(await res.json()).toEqual({ ok: true, sentTo: RECIPIENT });
    const [send] = sendMailRequests(fake);
    expect(send.json.message.subject).toMatch(/^\[TEST\] /);
    expect(send.json.message.toRecipients).toEqual([{ emailAddress: { address: RECIPIENT } }]);
  });

  it("reports Graph errors on the test email with codes only", async () => {
    const cookie = await signedInCookie();
    fake.sendMailStatus = () => ({ status: 403, body: { error: { code: "ErrorAccessDenied", message: "Access is denied." } }, headers: { "request-id": "r-9" } });
    const res = await adminPost(testEmail, "/api/admin/outlook/test", { cookie, origin: ORIGIN });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "graph_error", detail: "status=403 code=ErrorAccessDenied requestId=r-9" });
  });

  it("disconnects for the admin only", async () => {
    const cookie = await signedInCookie();
    expect((await adminPost(disconnect, "/api/admin/outlook/disconnect", { origin: ORIGIN })).status).toBe(401);
    expect((await adminPost(disconnect, "/api/admin/outlook/disconnect", { cookie })).status).toBe(403);
    expect(await (await adminPost(disconnect, "/api/admin/outlook/disconnect", { cookie, origin: ORIGIN })).json()).toEqual({ ok: true });
    const deps = outlookDepsFromEnv();
    expect(deps.ok && (await loadConnection(deps.deps))).toEqual({ state: "none" });
  });

  it("logs out by clearing the session cookie", async () => {
    const res = await adminPost(logout, "/api/admin/outlook/logout", { origin: ORIGIN });
    expect(setCookies(res)[0]).toMatch(/^cl_admin=; Path=\/; Max-Age=0/);
    expect((await adminPost(logout, "/api/admin/outlook/logout", {})).status).toBe(403);
  });
});

describe("scheduled refresh (Vercel Cron)", () => {
  const SECRET = "cron-secret-0123456789abcdef";
  const run = (auth?: string) => cron(new Request(`${ORIGIN}/api/cron/outlook-refresh`, { headers: auth ? { authorization: auth } : {} }));

  it("refuses requests without the right bearer secret", async () => {
    expect((await run(`Bearer ${SECRET}`)).status).toBe(401); // CRON_SECRET not set
    vi.stubEnv("CRON_SECRET", SECRET);
    expect((await run()).status).toBe(401);
    expect((await run("Bearer wrong")).status).toBe(401);
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("refreshes and rotates the stored token", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const deps = outlookDepsFromEnv();
    if (!deps.ok) throw new Error();
    await saveNewConnection(deps.deps, { accessToken: "a0", refreshToken: "r0", idToken: null, expiresAt: Date.now() + 3600_000, scope: "Mail.Send" }, { id: USER_OID, userPrincipalName: SENDER, mail: SENDER, displayName: null }, TENANT);
    const res = await run(`Bearer ${SECRET}`);
    expect(await res.json()).toEqual({ ok: true });
    expect(tokenRequests(fake)[0].get("refresh_token")).toBe("r0");
    expect(await loadConnection(deps.deps)).toMatchObject({ record: { refreshToken: "refresh-token-1" } });
  });

  it("reports not_connected quietly", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const res = await run(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, error: "not_connected" });
  });
});
