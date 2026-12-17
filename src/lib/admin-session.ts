import { openJson, sealJson } from "@/lib/secure-box";
import type { OutlookConfig } from "@/lib/outlook-oauth";

// Admin access for /admin/outlook. There is no separate admin password: you become "admin" by signing in with
// Microsoft as the configured sender (OUTLOOK_SENDER) through the Connect flow. The callback then issues this
// short-lived, encrypted, HttpOnly session cookie. Admin POST endpoints also require a same-origin request.
//
// Cookies are built by hand as Set-Cookie headers, so route handlers can attach several to one redirect response.

const SESSION_PURPOSE = "admin-session";
const STATE_PURPOSE = "oauth-state";
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
export const STATE_TTL_MS = 10 * 60 * 1000;
export const CALLBACK_PATH = "/api/admin/outlook/callback";
export const ADMIN_PAGE_PATH = "/admin/outlook";

const isHttps = (request: Request) => new URL(request.url).protocol === "https:";

// __Host- / __Secure- prefixes make browsers refuse the cookie unless it is Secure (and, for __Host-, host-only with
// Path=/). They need HTTPS, so plain names are used on http://localhost during development.
const sessionCookieName = (request: Request) => (isHttps(request) ? "__Host-cl_admin" : "cl_admin");
const stateCookieName = (request: Request) => (isHttps(request) ? "__Secure-cl_oauth" : "cl_oauth");

type CookieOptions = { maxAgeSeconds: number; path: string; sameSite: "Strict" | "Lax"; secure: boolean };

export function serializeCookie(name: string, value: string, o: CookieOptions): string {
  return [
    `${name}=${value}`,
    `Path=${o.path}`,
    `Max-Age=${Math.max(0, Math.floor(o.maxAgeSeconds))}`,
    "HttpOnly",
    `SameSite=${o.sameSite}`,
    ...(o.secure ? ["Secure"] : []),
  ].join("; ");
}

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

// --- Admin session ---------------------------------------------------------------------------------------------------

type SessionPayload = { sub: string; exp: number };

export function sessionCookie(request: Request, config: OutlookConfig, now: number): string {
  const payload: SessionPayload = { sub: config.sender.toLowerCase(), exp: now + SESSION_TTL_MS };
  return serializeCookie(sessionCookieName(request), sealJson(payload, config.encryptionKey, SESSION_PURPOSE), {
    maxAgeSeconds: SESSION_TTL_MS / 1000,
    path: "/",
    sameSite: "Strict",
    secure: isHttps(request),
  });
}

export const clearSessionCookie = (request: Request) =>
  serializeCookie(sessionCookieName(request), "", { maxAgeSeconds: 0, path: "/", sameSite: "Strict", secure: isHttps(request) });

/** True when the request carries a valid, unexpired admin session for the current OUTLOOK_SENDER. */
export function hasAdminSession(request: Request, config: OutlookConfig, now: number): boolean {
  const payload = openJson<SessionPayload>(readCookie(request, sessionCookieName(request)), config.encryptionKey, SESSION_PURPOSE);
  return !!payload && typeof payload.exp === "number" && payload.exp > now && payload.sub === config.sender.toLowerCase();
}

/**
 * CSRF guard for admin POSTs: the browser's Origin header must be this site. (The session cookie is also
 * SameSite=Strict.) Requests without an Origin header are refused.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return !!origin && origin === new URL(request.url).origin;
}

// --- OAuth state (CSRF protection + PKCE verifier for one sign-in attempt) -------------------------------------------

export type OAuthState = { state: string; nonce: string; verifier: string; redirectUri: string; exp: number };

export function stateCookie(request: Request, config: OutlookConfig, value: OAuthState): string {
  return serializeCookie(stateCookieName(request), sealJson(value, config.encryptionKey, STATE_PURPOSE), {
    maxAgeSeconds: STATE_TTL_MS / 1000,
    path: CALLBACK_PATH,
    // Lax, not Strict: the callback is a top-level redirect back from login.microsoftonline.com.
    sameSite: "Lax",
    secure: isHttps(request),
  });
}

export const clearStateCookie = (request: Request) =>
  serializeCookie(stateCookieName(request), "", { maxAgeSeconds: 0, path: CALLBACK_PATH, sameSite: "Lax", secure: isHttps(request) });

export function readStateCookie(request: Request, config: OutlookConfig, now: number): OAuthState | null {
  const value = openJson<OAuthState>(readCookie(request, stateCookieName(request)), config.encryptionKey, STATE_PURPOSE);
  return value && typeof value.exp === "number" && value.exp > now ? value : null;
}

/** The OAuth redirect URI for this deployment. Entra only accepts URIs registered on the app, so a forged Host can't redirect codes elsewhere. */
export const redirectUriFor = (request: Request) => `${new URL(request.url).origin}${CALLBACK_PATH}`;

/** A 303 redirect that can carry several Set-Cookie headers (Response.redirect() has immutable headers). */
export function redirectWithCookies(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers });
}
