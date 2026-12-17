import { noStore } from "@/lib/admin-api";
import { clearSessionCookie, isSameOrigin } from "@/lib/admin-session";

// POST /api/admin/outlook/logout: ends the admin session in this browser. The Outlook connection stays in place.

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "forbidden" }, { status: 403, headers: noStore });
  const headers = new Headers(noStore);
  headers.append("Set-Cookie", clearSessionCookie(request));
  return Response.json({ ok: true }, { headers });
}
