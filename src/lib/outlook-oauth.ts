import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { MIN_SECRET_LENGTH } from "@/lib/secure-box";

// Microsoft identity platform (Entra ID) OAuth 2.0 authorization code flow with PKCE, for a confidential web app
// (client secret), with DELEGATED permissions. The mailbox owner signs in once on /admin/outlook; afterwards the server
// sends as that mailbox with refreshed access tokens. Plain fetch against the v2.0 endpoints, so every request and
// error is visible here. Server-only.

export const GRAPH_BASE = "https://graph.microsoft.com/v1.0";
/** Send mail as the signed-in user, read their profile (to verify who connected), and get a refresh token. */
export const OAUTH_SCOPES = [
  "openid",
  "profile",
  "offline_access",
  "https://graph.microsoft.com/User.Read",
  "https://graph.microsoft.com/Mail.Send",
] as const;
export const TOKEN_TIMEOUT_MS = 10_000;
const NON_TENANT_AUTHORITIES = new Set(["common", "organizations", "consumers"]);
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OutlookConfig = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  /** The only account allowed to connect, and therefore the From address (UPN / primary SMTP address). */
  sender: string;
  /** Inbox that receives enquiries. */
  recipient: string;
  /** Secret for encrypting stored tokens and admin cookies (OUTLOOK_TOKEN_ENCRYPTION_KEY). */
  encryptionKey: string;
};

const isEmail = (v: string) => z.string().email().safeParse(v).success;

/** Reads the settings from server-side environment variables; on failure returns variable names only (safe to log). */
export function readOutlookConfig(
  env: NodeJS.ProcessEnv = process.env
): { ok: true; config: OutlookConfig } | { ok: false; problems: string[] } {
  const v = (name: string) => env[name]?.trim() ?? "";
  const tenantId = v("MS_TENANT_ID");
  const clientId = v("MS_CLIENT_ID");
  const clientSecret = v("MS_CLIENT_SECRET");
  const sender = v("OUTLOOK_SENDER");
  const recipient = v("CONTACT_EMAIL");
  const encryptionKey = v("OUTLOOK_TOKEN_ENCRYPTION_KEY");

  const problems: string[] = [];
  if (!tenantId) problems.push("MS_TENANT_ID is missing");
  else if (NON_TENANT_AUTHORITIES.has(tenantId.toLowerCase())) problems.push("MS_TENANT_ID must be the tenant ID, not a multi-tenant alias");
  // A domain name would work for the sign-in URL, but tokens carry the tenant GUID (tid), which the callback compares.
  else if (!GUID.test(tenantId)) problems.push("MS_TENANT_ID must be the Directory (tenant) ID, a GUID (not a domain name)");
  if (!clientId) problems.push("MS_CLIENT_ID is missing");
  if (!clientSecret) problems.push("MS_CLIENT_SECRET is missing");
  if (!sender) problems.push("OUTLOOK_SENDER is missing");
  else if (!isEmail(sender)) problems.push("OUTLOOK_SENDER is not an email address");
  if (!recipient) problems.push("CONTACT_EMAIL is missing");
  else if (!isEmail(recipient)) problems.push("CONTACT_EMAIL is not an email address");
  if (!encryptionKey) problems.push("OUTLOOK_TOKEN_ENCRYPTION_KEY is missing");
  else if (encryptionKey.length < MIN_SECRET_LENGTH) problems.push(`OUTLOOK_TOKEN_ENCRYPTION_KEY must be at least ${MIN_SECRET_LENGTH} characters`);

  return problems.length
    ? { ok: false, problems }
    : { ok: true, config: { tenantId, clientId, clientSecret, sender, recipient, encryptionKey } };
}

const authority = (c: OutlookConfig) => `https://login.microsoftonline.com/${encodeURIComponent(c.tenantId)}/oauth2/v2.0`;

/** PKCE (RFC 7636) verifier and its S256 challenge. */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url"); // 43 characters
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

/** The Microsoft sign-in URL for the admin's browser. */
export function buildAuthorizeUrl(
  c: OutlookConfig,
  p: { redirectUri: string; state: string; nonce: string; codeChallenge: string }
): string {
  const url = new URL(`${authority(c)}/authorize`);
  url.search = new URLSearchParams({
    client_id: c.clientId,
    response_type: "code",
    redirect_uri: p.redirectUri,
    response_mode: "query",
    scope: OAUTH_SCOPES.join(" "),
    state: p.state,
    nonce: p.nonce,
    code_challenge: p.codeChallenge,
    code_challenge_method: "S256",
    login_hint: c.sender,
    prompt: "select_account",
  }).toString();
  return url.toString();
}

export type TokenSet = {
  accessToken: string;
  refreshToken: string | null;
  idToken: string | null;
  /** Absolute expiry of the access token (epoch ms). */
  expiresAt: number;
  /** Granted scopes as reported by Microsoft. */
  scope: string;
};

/**
 * A failed token request. `kind` drives what happens next:
 * - "reconnect": the stored grant is dead (expired, revoked, password reset, consent removed, MFA/CA re-prompt);
 *   only the mailbox owner signing in again fixes it.
 * - "config": the app's own credentials or registration are wrong (e.g. expired client secret); fix the settings.
 * - "transient": network trouble or a Microsoft outage; retrying later may work.
 * The message carries only Microsoft's error name, AADSTS numbers and trace IDs, never tokens or secrets.
 */
export class OAuthError extends Error {
  constructor(
    readonly kind: "reconnect" | "config" | "transient",
    readonly code: string,
    detail: string
  ) {
    super(detail);
    this.name = "OAuthError";
  }
}

const RECONNECT_ERRORS = new Set(["invalid_grant", "interaction_required", "consent_required", "login_required"]);
const CONFIG_ERRORS = new Set(["invalid_client", "unauthorized_client", "invalid_scope", "invalid_request", "unsupported_grant_type"]);
// Microsoft: "Retry the request after a small delay" (these can arrive with a 4xx status too).
const TRANSIENT_ERRORS = new Set(["temporarily_unavailable", "server_error"]);

type TokenErrorBody = { error?: string; error_codes?: number[]; trace_id?: string; correlation_id?: string };

/** Turns a token-endpoint error response into an OAuthError without copying error_description (it can echo account details). */
export function classifyTokenError(status: number, body: TokenErrorBody | null): OAuthError {
  const error = typeof body?.error === "string" ? body.error : `http_${status}`;
  const aadsts = Array.isArray(body?.error_codes) ? body!.error_codes.filter((n) => Number.isInteger(n)).map((n) => `AADSTS${n}`) : [];
  const code = [error, ...aadsts].join(" ");
  const ids = [body?.trace_id && `traceId=${body.trace_id}`, body?.correlation_id && `correlationId=${body.correlation_id}`]
    .filter(Boolean)
    .join(" ");
  const detail = `${code}${ids ? ` ${ids}` : ""}`;
  // AADSTS54005: authorization code already redeemed (e.g. the callback was reloaded); starting over fixes it.
  if (RECONNECT_ERRORS.has(error)) return new OAuthError("reconnect", code, detail);
  if (CONFIG_ERRORS.has(error)) return new OAuthError("config", code, detail);
  if (TRANSIENT_ERRORS.has(error)) return new OAuthError("transient", code, detail);
  return new OAuthError(status >= 500 || status === 429 ? "transient" : "config", code, detail);
}

async function tokenRequest(c: OutlookConfig, params: Record<string, string>, fetchImpl: typeof fetch, now: () => number): Promise<TokenSet> {
  const startedAt = now();
  let res: Response;
  try {
    res = await fetchImpl(`${authority(c)}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }).toString(),
      cache: "no-store",
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch (err) {
    const name = (err as { name?: string })?.name;
    throw new OAuthError("transient", "network", name === "TimeoutError" ? `token request timed out after ${TOKEN_TIMEOUT_MS}ms` : "token endpoint unreachable");
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || typeof body?.access_token !== "string") throw classifyTokenError(res.status, body as TokenErrorBody | null);
  const expiresIn = Number(body.expires_in);
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
    idToken: typeof body.id_token === "string" ? body.id_token : null,
    // Counted from when the request started (callers also keep a safety margin before expiry).
    expiresAt: startedAt + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000,
    scope: typeof body.scope === "string" ? body.scope : "",
  };
}

/** Redeems the authorization code from the callback (with the PKCE verifier). */
export const redeemAuthorizationCode = (
  c: OutlookConfig,
  p: { code: string; redirectUri: string; codeVerifier: string },
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now
) =>
  tokenRequest(c, { grant_type: "authorization_code", code: p.code, redirect_uri: p.redirectUri, code_verifier: p.codeVerifier, scope: OAUTH_SCOPES.join(" ") }, fetchImpl, now);

/** Exchanges the stored refresh token for a new access token (and, normally, a rotated refresh token). */
export const redeemRefreshToken = (c: OutlookConfig, refreshToken: string, fetchImpl: typeof fetch = fetch, now: () => number = Date.now) =>
  tokenRequest(c, { grant_type: "refresh_token", refresh_token: refreshToken, scope: OAUTH_SCOPES.join(" ") }, fetchImpl, now);

export type IdTokenClaims = { tid?: string; oid?: string; nonce?: string; preferred_username?: string; name?: string };

/**
 * Reads the claims of an ID token received directly from the token endpoint over TLS (with client authentication).
 * OpenID Connect Core 3.1.3.7 allows TLS server validation in place of a signature check for this case; the
 * identity is additionally confirmed against Microsoft Graph /me before anything is stored.
 */
export function readIdTokenClaims(idToken: string | null): IdTokenClaims | null {
  if (!idToken) return null;
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    const s = (k: string) => (typeof claims[k] === "string" ? (claims[k] as string) : undefined);
    return { tid: s("tid"), oid: s("oid"), nonce: s("nonce"), preferred_username: s("preferred_username"), name: s("name") };
  } catch {
    return null;
  }
}

export type GraphMe = { id: string; userPrincipalName: string; mail: string | null; displayName: string | null };

/** GET /me (User.Read): who actually signed in. */
export async function fetchSignedInUser(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<GraphMe> {
  let res: Response;
  try {
    res = await fetchImpl(`${GRAPH_BASE}/me?$select=id,userPrincipalName,mail,displayName`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch {
    throw new OAuthError("transient", "network", "Graph /me unreachable");
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || typeof body?.id !== "string" || typeof body.userPrincipalName !== "string") {
    const code = (body?.error as { code?: string } | undefined)?.code ?? "unknown";
    throw new OAuthError(res.status >= 500 ? "transient" : "config", `graph_me_${res.status}`, `Graph /me failed: status=${res.status} code=${code}`);
  }
  return {
    id: body.id,
    userPrincipalName: body.userPrincipalName,
    mail: typeof body.mail === "string" ? body.mail : null,
    displayName: typeof body.displayName === "string" ? body.displayName : null,
  };
}

/** True when `scope` (space-separated, as returned by the token endpoint) includes Mail.Send. */
export function grantsMailSend(scope: string): boolean {
  return scope.split(/\s+/).some((s) => s.toLowerCase() === "mail.send" || s.toLowerCase() === "https://graph.microsoft.com/mail.send");
}
