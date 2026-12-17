import { beforeEach, describe, expect, it } from "vitest";
import { createLocalStore, type KeyValueStore } from "@/lib/kv-store";
import {
  MailSendError,
  OutlookUnavailableError,
  connectionKey,
  connectionStatus,
  deleteConnection,
  getAccessToken,
  loadConnection,
  saveNewConnection,
  sendAsConnectedMailbox,
  type OutlookDeps,
} from "@/lib/outlook-connection";
import { readOutlookConfig } from "@/lib/outlook-oauth";
import { TEST_ENV, USER_OID, createFakeMicrosoft, idToken, sendMailRequests, tokenRequests, TENANT, type FakeMicrosoft } from "@/test/fake-microsoft";

const ENV = { VERCEL_ENV: "production" } as unknown as NodeJS.ProcessEnv;
const MESSAGE = { subject: "s", body: { contentType: "HTML" as const, content: "<p>x</p>" }, toRecipients: [{ emailAddress: { address: "arun@crestlineft.com" } }] };

let fake: FakeMicrosoft;
let store: KeyValueStore;
let now: number;
let deps: OutlookDeps;

const ME = { id: USER_OID, userPrincipalName: "Arun@CrestLineFT.com", mail: "arun@crestlineft.com", displayName: "Arun" };

async function connect() {
  const tokens = { accessToken: "access-0", refreshToken: "refresh-0", idToken: null, expiresAt: now + 3600_000, scope: "Mail.Send" };
  await saveNewConnection(deps, tokens, ME, TENANT);
}

beforeEach(() => {
  fake = createFakeMicrosoft();
  now = Date.UTC(2026, 11, 18, 8, 0, 0);
  store = createLocalStore(undefined, () => now);
  const cfg = readOutlookConfig(TEST_ENV as NodeJS.ProcessEnv);
  if (!cfg.ok) throw new Error("bad test config");
  deps = {
    config: cfg.config,
    store,
    env: ENV,
    fetchImpl: fake.fetch as unknown as typeof fetch,
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  };
});

describe("stored connection", () => {
  it("is encrypted at rest", async () => {
    await connect();
    const raw = (await store.get(connectionKey(ENV)))!;
    expect(raw).toMatch(/^v1\./);
    expect(raw).not.toMatch(/refresh-0|access-0|arun@/i);
    expect(connectionKey(ENV)).toBe("crestline:production:outlook:connection");
  });

  it("reports status without tokens", async () => {
    expect((await connectionStatus(deps)).state).toBe("not_connected");
    await connect();
    const status = await connectionStatus(deps);
    expect(status).toMatchObject({ state: "connected", account: { upn: "Arun@CrestLineFT.com" } });
    expect(JSON.stringify(status)).not.toMatch(/refresh-0|access-0/);
  });

  it("is refused when it can't be decrypted or belongs to another sender", async () => {
    await connect();
    await expect(getAccessToken({ ...deps, config: { ...deps.config, encryptionKey: "x".repeat(40) } })).rejects.toMatchObject({ reason: "reconnect_required" });
    await expect(getAccessToken({ ...deps, config: { ...deps.config, sender: "someone@crestlineft.com" } })).rejects.toMatchObject({ reason: "wrong_account" });
    expect((await connectionStatus({ ...deps, config: { ...deps.config, sender: "someone@crestlineft.com" } })).state).toBe("wrong_account");
  });

  it("says not_connected when nothing is stored", async () => {
    await expect(getAccessToken(deps)).rejects.toMatchObject({ reason: "not_connected" });
  });
});

describe("access tokens", () => {
  it("reuses a fresh access token without calling Microsoft", async () => {
    await connect();
    expect(await getAccessToken(deps)).toBe("access-0");
    expect(fake.requests).toHaveLength(0);
  });

  it("refreshes near expiry, rotates the refresh token and stores both", async () => {
    await connect();
    now += 3600_000 - 60_000; // one minute before expiry: inside the safety margin
    expect(await getAccessToken(deps)).toBe("access-token-1");
    const [req] = tokenRequests(fake);
    expect(Object.fromEntries(req)).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-0", client_id: TEST_ENV.MS_CLIENT_ID, client_secret: TEST_ENV.MS_CLIENT_SECRET });
    expect(req.get("scope")).toContain("offline_access");
    const loaded = await loadConnection(deps);
    expect(loaded).toMatchObject({ state: "ok", record: { refreshToken: "refresh-token-1", accessToken: "access-token-1", problem: null } });
    // Next call uses the new token without another refresh.
    expect(await getAccessToken(deps)).toBe("access-token-1");
    expect(tokenRequests(fake)).toHaveLength(1);
  });

  it("keeps the old refresh token if Microsoft doesn't return a new one", async () => {
    await connect();
    fake.tokenResponse = () => ({ status: 200, body: { access_token: "a2", expires_in: 3600, scope: "Mail.Send" } });
    expect(await getAccessToken(deps, { forceRefresh: true })).toBe("a2");
    expect(await loadConnection(deps)).toMatchObject({ record: { refreshToken: "refresh-0" } });
  });

  it("marks the connection reconnect_required and drops tokens when the grant is revoked", async () => {
    await connect();
    fake.tokenResponse = () => ({ status: 400, body: { error: "invalid_grant", error_codes: [50173], error_description: "revoked for arun@crestlineft.com" } });
    const err = await getAccessToken(deps, { forceRefresh: true }).catch((e) => e);
    expect(err).toBeInstanceOf(OutlookUnavailableError);
    expect(err.reason).toBe("reconnect_required");
    expect(err.message).not.toContain("arun@");
    expect(await loadConnection(deps)).toMatchObject({ record: { status: "reconnect_required", refreshToken: null, accessToken: null, problem: "invalid_grant AADSTS50173" } });
    expect((await connectionStatus(deps)).state).toBe("reconnect_required");
    // Later attempts fail fast without calling Microsoft again.
    const before = fake.requests.length;
    await expect(getAccessToken(deps)).rejects.toMatchObject({ reason: "reconnect_required" });
    expect(fake.requests.length).toBe(before);
  });

  it("treats an expired client secret as a configuration problem and keeps the connection", async () => {
    await connect();
    fake.tokenResponse = () => ({ status: 401, body: { error: "invalid_client", error_codes: [7000222] } });
    await expect(getAccessToken(deps, { forceRefresh: true })).rejects.toMatchObject({ reason: "config" });
    expect(await loadConnection(deps)).toMatchObject({ record: { status: "connected", refreshToken: "refresh-0" } });
  });

  it("refuses a refreshed ID token for a different user", async () => {
    await connect();
    fake.tokenResponse = () => ({ status: 200, body: { access_token: "a2", refresh_token: "r2", expires_in: 3600, id_token: idToken({ tid: TENANT, oid: "someone-else" }) } });
    await expect(getAccessToken(deps, { forceRefresh: true })).rejects.toMatchObject({ reason: "reconnect_required" });
    expect(await loadConnection(deps)).toMatchObject({ record: { status: "reconnect_required", problem: "account_mismatch" } });
  });

  it("waits for another instance's refresh instead of refreshing twice", async () => {
    await connect();
    now += 3600_000; // expired
    await store.set("crestline:production:outlook:refresh-lock", "other-instance", { ttlMs: 20_000 });
    const otherInstance = { ...deps };
    // While we wait, the "other instance" finishes its refresh and stores a fresh token.
    let sleeps = 0;
    deps.sleep = async (ms) => {
      now += ms;
      if (++sleeps === 2) {
        const tokens = { accessToken: "from-other", refreshToken: "r-other", idToken: null, expiresAt: now + 3600_000, scope: "Mail.Send" };
        await saveNewConnection(otherInstance, tokens, { id: USER_OID, userPrincipalName: "arun@crestlineft.com", mail: null, displayName: null }, TENANT);
      }
    };
    const token = await getAccessToken(deps).catch((e) => e);
    expect(token).toBe("from-other");
    expect(tokenRequests(fake)).toHaveLength(0);
  });

  it("refreshes anyway when the lock holder never finishes", async () => {
    await connect();
    now += 3600_000;
    await store.set("crestline:production:outlook:refresh-lock", "stuck", { ttlMs: 20_000 });
    expect(await getAccessToken(deps)).toBe("access-token-1");
    expect(tokenRequests(fake)).toHaveLength(1);
    // It didn't delete someone else's lock.
    expect(await store.get("crestline:production:outlook:refresh-lock")).toBe("stuck");
  });
});

describe("a token refresh racing with Disconnect or Connect", () => {
  /** Holds Microsoft's answer to the token request until the test releases it, so the admin can act mid-refresh. */
  function holdTokenEndpoint() {
    let release!: (answer: Response) => void;
    const answer = new Promise<Response>((resolve) => (release = resolve));
    let reached!: () => void;
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    deps.fetchImpl = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/oauth2/v2.0/token")) {
        reached();
        return answer;
      }
      throw new Error(`unexpected request in test: ${String(input)}`);
    }) as typeof fetch;
    return { release, waiting };
  }
  const refreshed = () => Response.json({ access_token: "a1", refresh_token: "r1", expires_in: 3600, scope: "Mail.Send" });
  const reconnect = () =>
    saveNewConnection(deps, { accessToken: "NEW-at", refreshToken: "NEW-rt", idToken: null, expiresAt: now + 3600_000, scope: "Mail.Send" }, ME, TENANT);

  it("never brings back a connection the admin disconnected while the refresh was in flight", async () => {
    await connect();
    now += 3600_000 - 60_000;
    const held = holdTokenEndpoint();
    const pending = getAccessToken(deps).catch((e) => e);
    await held.waiting;
    await deleteConnection(deps); // what the Disconnect route does
    held.release(refreshed());
    expect(await pending).toMatchObject({ reason: "not_connected" });
    expect(await loadConnection(deps)).toEqual({ state: "none" });
    expect(await store.get("crestline:production:outlook:refresh-lock")).toBeNull();
  });

  it("keeps a reconnect made while a refresh that Microsoft then rejected was in flight", async () => {
    await connect();
    now += 3600_000 - 60_000;
    const held = holdTokenEndpoint();
    const pending = getAccessToken(deps);
    await held.waiting;
    await reconnect(); // what the callback does after a new sign-in
    held.release(Response.json({ error: "invalid_grant", error_codes: [50173] }, { status: 400 }));
    expect(await pending).toBe("NEW-at");
    expect(await loadConnection(deps)).toMatchObject({ state: "ok", record: { status: "connected", refreshToken: "NEW-rt", accessToken: "NEW-at", problem: null } });
  });

  it("keeps a reconnect made while a successful refresh was in flight", async () => {
    await connect();
    now += 3600_000 - 60_000;
    const held = holdTokenEndpoint();
    const pending = getAccessToken(deps);
    await held.waiting;
    await reconnect();
    held.release(refreshed());
    expect(await pending).toBe("NEW-at");
    expect(await loadConnection(deps)).toMatchObject({ state: "ok", record: { refreshToken: "NEW-rt", accessToken: "NEW-at" } });
  });

  it("asks the caller to try again if the connection changed and holds no usable token", async () => {
    await connect();
    now += 3600_000 - 60_000;
    const held = holdTokenEndpoint();
    const pending = getAccessToken(deps).catch((e) => e);
    await held.waiting;
    // Someone else stored a different version that is itself about to expire.
    await saveNewConnection(deps, { accessToken: "x", refreshToken: "x-rt", idToken: null, expiresAt: now + 1000, scope: "Mail.Send" }, ME, TENANT);
    held.release(refreshed());
    expect(await pending).toMatchObject({ reason: "transient" });
    expect(await loadConnection(deps)).toMatchObject({ record: { refreshToken: "x-rt" } });
  });
});

describe("sendAsConnectedMailbox", () => {
  it("posts to /me/sendMail with the bearer token and saves to Sent Items", async () => {
    await connect();
    await sendAsConnectedMailbox(deps, MESSAGE);
    const [req] = sendMailRequests(fake);
    expect(req.headers.get("authorization")).toBe("Bearer access-0");
    expect(req.json).toEqual({ message: MESSAGE, saveToSentItems: true });
  });

  it("retries exactly once with a refreshed token after a 401", async () => {
    await connect();
    let calls = 0;
    fake.sendMailStatus = () => (++calls === 1 ? { status: 401, body: { error: { code: "InvalidAuthenticationToken" } } } : { status: 202 });
    await sendAsConnectedMailbox(deps, MESSAGE);
    const sends = sendMailRequests(fake);
    expect(sends.map((s) => s.headers.get("authorization"))).toEqual(["Bearer access-0", "Bearer access-token-1"]);
  });

  it("does not retry a 403, and reports only status, code and request id", async () => {
    await connect();
    fake.sendMailStatus = () => ({ status: 403, body: { error: { code: "ErrorAccessDenied", message: "Access is denied." } }, headers: { "request-id": "req-1" } });
    const err = await sendAsConnectedMailbox(deps, MESSAGE).catch((e) => e);
    expect(err).toBeInstanceOf(MailSendError);
    expect(err.message).toBe("status=403 code=ErrorAccessDenied requestId=req-1");
    expect(sendMailRequests(fake)).toHaveLength(1);
  });

  it("gives up after a second 401", async () => {
    await connect();
    fake.sendMailStatus = () => ({ status: 401, body: { error: { code: "InvalidAuthenticationToken" } } });
    await expect(sendAsConnectedMailbox(deps, MESSAGE)).rejects.toBeInstanceOf(MailSendError);
    expect(sendMailRequests(fake)).toHaveLength(2);
  });

  it("reports a timeout without retrying", async () => {
    await connect();
    fake.fetch.mockImplementationOnce(async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    });
    await expect(sendAsConnectedMailbox(deps, MESSAGE)).rejects.toThrow("timeout after 20000ms");
  });
});
