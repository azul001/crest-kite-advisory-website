import { connection } from "next/server";
import { adminJson } from "@/lib/admin-api";
import { hasAdminSession, redirectUriFor } from "@/lib/admin-session";
import { StoreError } from "@/lib/kv-store";
import { connectionStatus, outlookDepsFromEnv } from "@/lib/outlook-connection";

// GET /api/admin/outlook/status: what /admin/outlook shows. Without an admin session it reveals only whether the
// settings are complete (which variable NAMES are missing) and the redirect URI this address uses (the public callback
// URL that must be registered in Entra before the first sign-in). It never returns tokens.

export async function GET(request: Request) {
  await connection(); // never prerender: this must read settings and storage at request time
  const redirectUri = redirectUriFor(request);
  const outlook = outlookDepsFromEnv();
  if (!outlook.ok) return adminJson({ configured: false, signedIn: false, problems: outlook.problems, redirectUri });

  const { deps } = outlook;
  if (!hasAdminSession(request, deps.config, deps.now())) return adminJson({ configured: true, signedIn: false, redirectUri });

  try {
    return adminJson({
      configured: true,
      signedIn: true,
      sender: deps.config.sender,
      recipient: deps.config.recipient,
      storage: deps.store.kind,
      connection: await connectionStatus(deps),
    });
  } catch (err) {
    const detail = err instanceof StoreError ? err.message : "unexpected error";
    console.error(`[outlook] Status check failed (${detail}).`);
    return adminJson({ configured: true, signedIn: true, error: "storage_error" }, 503);
  }
}
