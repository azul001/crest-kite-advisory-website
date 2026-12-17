import { vi } from "vitest";

// A fake Microsoft identity platform + Graph for tests. Records every request; no network access, nothing is sent.

export const TENANT = "11111111-2222-3333-4444-555555555555";
export const CLIENT_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
export const CLIENT_SECRET = "test-client-secret-value";
export const SENDER = "arun@crestlineft.com";
export const RECIPIENT = "arun@crestlineft.com";
export const ENCRYPTION_KEY = "test-encryption-key-0123456789-abcdefghijklmnop";
export const USER_OID = "99999999-8888-7777-6666-555555555555";

export const TEST_ENV: Record<string, string> = {
  MS_TENANT_ID: TENANT,
  MS_CLIENT_ID: CLIENT_ID,
  MS_CLIENT_SECRET: CLIENT_SECRET,
  OUTLOOK_SENDER: SENDER,
  CONTACT_EMAIL: RECIPIENT,
  OUTLOOK_TOKEN_ENCRYPTION_KEY: ENCRYPTION_KEY,
};

export function idToken(claims: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "RS256", typ: "JWT" })}.${b64(claims)}.fake-signature`;
}

export type Recorded = { method: string; url: string; headers: Headers; body: string };

export type FakeMicrosoft = {
  fetch: ReturnType<typeof vi.fn>;
  requests: Recorded[];
  /** Override how the token endpoint answers (per grant type). */
  tokenResponse: (params: URLSearchParams) => { status: number; body: Record<string, unknown> };
  meResponse: () => { status: number; body: Record<string, unknown> };
  sendMailStatus: () => { status: number; body?: Record<string, unknown>; headers?: Record<string, string> };
  issued: { access: string[]; refresh: string[] };
  /** The nonce the next ID token will carry (set from the authorize URL in tests). */
  nonce: string | null;
};

export function createFakeMicrosoft(): FakeMicrosoft {
  let counter = 0;
  const fake: FakeMicrosoft = {
    requests: [],
    issued: { access: [], refresh: [] },
    nonce: null,
    tokenResponse: () => {
      counter++;
      const access = `access-token-${counter}`;
      const refresh = `refresh-token-${counter}`;
      fake.issued.access.push(access);
      fake.issued.refresh.push(refresh);
      return {
        status: 200,
        body: {
          token_type: "Bearer",
          scope: "https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/User.Read openid profile",
          expires_in: 3600,
          access_token: access,
          refresh_token: refresh,
          id_token: idToken({ tid: TENANT, oid: USER_OID, nonce: fake.nonce ?? undefined, preferred_username: SENDER }),
        },
      };
    },
    meResponse: () => ({ status: 200, body: { id: USER_OID, userPrincipalName: SENDER, mail: SENDER, displayName: "Arun" } }),
    sendMailStatus: () => ({ status: 202 }),
    fetch: vi.fn(),
  };

  fake.fetch.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    fake.requests.push({ method, url, headers: new Headers(init?.headers), body });

    if (url === `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token` && method === "POST") {
      const r = fake.tokenResponse(new URLSearchParams(body));
      return Response.json(r.body, { status: r.status });
    }
    if (url.startsWith("https://graph.microsoft.com/v1.0/me?") && method === "GET") {
      const r = fake.meResponse();
      return Response.json(r.body, { status: r.status });
    }
    if (url === "https://graph.microsoft.com/v1.0/me/sendMail" && method === "POST") {
      const r = fake.sendMailStatus();
      return r.body ? Response.json(r.body, { status: r.status, headers: r.headers }) : new Response(null, { status: r.status, headers: r.headers });
    }
    throw new Error(`unexpected request in test: ${method} ${url}`);
  });
  return fake;
}

export const tokenRequests = (f: FakeMicrosoft) =>
  f.requests.filter((r) => r.url.endsWith("/oauth2/v2.0/token")).map((r) => new URLSearchParams(r.body));
export const sendMailRequests = (f: FakeMicrosoft) =>
  f.requests.filter((r) => r.url.endsWith("/me/sendMail")).map((r) => ({ ...r, json: JSON.parse(r.body) }));
