import { hasAdminSession, isSameOrigin } from "@/lib/admin-session";
import { outlookDepsFromEnv, type OutlookDeps } from "@/lib/outlook-connection";

// Shared guard for the admin API routes under /api/admin/outlook. Responses are never cached.

export const noStore = { "Cache-Control": "no-store" } as const;

export const adminJson = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });

/**
 * Admin-only access: settings must be complete and the request must carry a valid admin session. State-changing
 * requests (POST) must also come from this site's own pages (Origin check; the session cookie is SameSite=Strict too).
 */
export function requireAdmin(request: Request, opts: { mutating: boolean }): { ok: true; deps: OutlookDeps } | { ok: false; response: Response } {
  const outlook = outlookDepsFromEnv();
  if (!outlook.ok) return { ok: false, response: adminJson({ error: "not_configured" }, 503) };
  if (opts.mutating && !isSameOrigin(request)) return { ok: false, response: adminJson({ error: "forbidden" }, 403) };
  if (!hasAdminSession(request, outlook.deps.config, outlook.deps.now())) return { ok: false, response: adminJson({ error: "sign_in_required" }, 401) };
  return { ok: true, deps: outlook.deps };
}
