import { connection } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { ADMIN_PAGE_PATH, clearStateCookie, readStateCookie, redirectWithCookies, sessionCookie } from "@/lib/admin-session";
import { StoreError } from "@/lib/kv-store";
import { isConfiguredSender, outlookDepsFromEnv, saveNewConnection } from "@/lib/outlook-connection";
import { OAuthError, fetchSignedInUser, grantsMailSend, readIdTokenClaims, redeemAuthorizationCode } from "@/lib/outlook-oauth";

// GET /api/admin/outlook/callback: Microsoft redirects here after the sign-in started by /api/admin/outlook/connect.
//
// Nothing is stored unless every check passes:
//   state matches the encrypted state cookie (CSRF) → code redeemed with the PKCE verifier → ID token tenant = MS_TENANT_ID
//   and nonce matches → a refresh token was issued (offline_access) → Mail.Send was granted → Graph /me is the same user
//   as the ID token AND is OUTLOOK_SENDER.
// On success the encrypted connection is saved and the browser gets an admin session cookie. Tokens never appear in
// URLs, responses or logs. The result is shown on /admin/outlook via ?result=.

const sameString = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Microsoft's `error` value, reduced to a safe token for logs (the query string is attacker-controllable). */
const safeCode = (v: string | null) => (v ?? "").replace(/[^a-z0-9_]/gi, "").slice(0, 40) || "unknown";

export async function GET(request: Request) {
  await connection(); // never prerender
  const page = (result: string) => new URL(`${ADMIN_PAGE_PATH}?result=${result}`, request.url).toString();
  const clear = [clearStateCookie(request)];
  const done = (result: string, extraCookies: string[] = []) => redirectWithCookies(page(result), [...clear, ...extraCookies]);

  const outlook = outlookDepsFromEnv();
  if (!outlook.ok) {
    console.error(`[outlook] Sign-in callback: not configured (${outlook.problems.join("; ")}).`);
    return done("not_configured");
  }
  const { deps } = outlook;
  const { config } = deps;
  const params = new URL(request.url).searchParams;

  const error = params.get("error");
  if (error) {
    console.warn(`[outlook] Sign-in was not completed (${safeCode(error)}).`);
    return done(error === "access_denied" ? "cancelled" : "signin_failed");
  }

  const saved = readStateCookie(request, config, deps.now());
  const state = params.get("state");
  const code = params.get("code");
  if (!saved || !state || !code || !sameString(state, saved.state)) {
    console.warn("[outlook] Sign-in callback rejected: state missing, expired or mismatched.");
    return done("expired");
  }

  try {
    const tokens = await redeemAuthorizationCode(config, { code, redirectUri: saved.redirectUri, codeVerifier: saved.verifier }, deps.fetchImpl, deps.now);

    const claims = readIdTokenClaims(tokens.idToken);
    if (!claims?.tid || !claims.oid || claims.tid.toLowerCase() !== config.tenantId.toLowerCase() || !claims.nonce || !sameString(claims.nonce, saved.nonce)) {
      console.warn("[outlook] Sign-in rejected: ID token tenant or nonce did not match; nothing stored.");
      return done("signin_failed");
    }
    if (!tokens.refreshToken) {
      console.warn("[outlook] Sign-in rejected: no refresh token (offline_access not granted); nothing stored.");
      return done("no_offline_access");
    }
    if (!grantsMailSend(tokens.scope)) {
      console.warn("[outlook] Sign-in rejected: Mail.Send was not granted; nothing stored.");
      return done("no_mail_send");
    }

    const me = await fetchSignedInUser(tokens.accessToken, deps.fetchImpl);
    if (me.id !== claims.oid || !isConfiguredSender(config, me)) {
      console.warn("[outlook] Sign-in rejected: the account is not OUTLOOK_SENDER; nothing stored.");
      return done("wrong_account");
    }

    await saveNewConnection(deps, tokens, me, claims.tid);
    console.info("[outlook] Outlook connected for OUTLOOK_SENDER.");
    return done("connected", [sessionCookie(request, config, deps.now())]);
  } catch (err) {
    if (err instanceof OAuthError) {
      console.error(`[outlook] Sign-in failed (${err.message}).`);
      return done(err.kind === "config" ? "config_error" : "signin_failed");
    }
    if (err instanceof StoreError) {
      console.error(`[outlook] Sign-in succeeded but the connection could not be stored (${err.message}).`);
      return done("storage_error");
    }
    console.error("[outlook] Sign-in failed (unexpected error).");
    return done("signin_failed");
  }
}
