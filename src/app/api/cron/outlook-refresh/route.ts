import { connection } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { StoreError } from "@/lib/kv-store";
import { OutlookUnavailableError, getAccessToken, outlookDepsFromEnv } from "@/lib/outlook-connection";

// GET /api/cron/outlook-refresh: run weekly by Vercel Cron (see vercel.json). Refreshes the stored Outlook connection so
// its refresh token keeps rotating even when nobody uses the contact form for a long time (Microsoft expires refresh
// tokens after a period of inactivity). Vercel sends "Authorization: Bearer <CRON_SECRET>"; anything else gets 401.
// Without a CRON_SECRET of at least 16 characters the job is refused, so set one in Vercel.

const sameString = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function GET(request: Request) {
  await connection(); // never prerender
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (secret.length < 16 || !sameString(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const outlook = outlookDepsFromEnv();
  if (!outlook.ok) {
    console.error(`[outlook] Scheduled refresh skipped: not configured (${outlook.problems.join("; ")}).`);
    return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  }

  try {
    await getAccessToken(outlook.deps, { forceRefresh: true });
  } catch (err) {
    if (err instanceof OutlookUnavailableError) {
      const log = err.reason === "not_connected" ? console.info : console.error;
      log(`[outlook] Scheduled refresh: ${err.reason} (${err.message}). Admin page: /admin/outlook`);
      return Response.json({ ok: false, error: err.reason }, { status: err.reason === "not_connected" ? 200 : 503 });
    }
    console.error(`[outlook] Scheduled refresh failed (${err instanceof StoreError ? err.message : "unexpected error"}).`);
    return Response.json({ ok: false, error: "failed" }, { status: 503 });
  }

  console.info("[outlook] Scheduled refresh: token refreshed.");
  return Response.json({ ok: true });
}
