import { connection } from "next/server";
import { ADMIN_PAGE_PATH, STATE_TTL_MS, redirectUriFor, redirectWithCookies, stateCookie } from "@/lib/admin-session";
import { outlookDepsFromEnv } from "@/lib/outlook-connection";
import { buildAuthorizeUrl, createPkcePair, randomToken } from "@/lib/outlook-oauth";
import { CONNECT_RULE, checkRateLimit, clientKey } from "@/lib/rate-limit";

// GET /api/admin/outlook/connect: starts the Microsoft sign-in (authorization code flow + PKCE) for the mailbox owner.
// Anyone can start it, but only the OUTLOOK_SENDER account can finish it: the callback rejects every other account and
// stores nothing. The one-time state, nonce and PKCE verifier travel in an encrypted, HttpOnly cookie scoped to the
// callback path, never in the URL.

export async function GET(request: Request) {
  await connection(); // never prerender: every sign-in needs a fresh state, nonce and PKCE pair
  const page = (result: string) => new URL(`${ADMIN_PAGE_PATH}?result=${result}`, request.url).toString();

  const outlook = outlookDepsFromEnv();
  if (!outlook.ok) {
    console.error(`[outlook] Can't start sign-in: not configured (${outlook.problems.join("; ")}).`);
    return redirectWithCookies(page("not_configured"));
  }
  const { config, store, now } = outlook.deps;

  const limit = await checkRateLimit(CONNECT_RULE, clientKey(request), store);
  if (!limit.allowed) return redirectWithCookies(page("rate_limited"));

  const { verifier, challenge } = createPkcePair();
  const state = randomToken();
  const nonce = randomToken();
  const redirectUri = redirectUriFor(request);

  return redirectWithCookies(buildAuthorizeUrl(config, { redirectUri, state, nonce, codeChallenge: challenge }), [
    stateCookie(request, config, { state, nonce, verifier, redirectUri, exp: now() + STATE_TTL_MS }),
  ]);
}
