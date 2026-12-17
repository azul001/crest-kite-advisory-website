import { contactSchema } from "@/lib/contact-schema";
import { MailSendError, readMailConfig, sendEnquiry } from "@/lib/outlook-mail";
import { clientKey, contactRateLimiter } from "@/lib/rate-limit";

// POST /api/contact — validates a consultation request and emails it to the firm's enquiries inbox through
// Microsoft Graph, sent as the firm's own Microsoft 365 mailbox (see src/lib/outlook-mail.ts).
//
// Server-side environment variables (never NEXT_PUBLIC_): MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET,
// OUTLOOK_SENDER, CONTACT_EMAIL. Locally in .env.local; in production in the Vercel project settings.
//
// No `runtime` export: with cacheComponents enabled, route handlers always run on the Node.js runtime, which MSAL needs.
//
// Responses: 200 { ok: true } only after Graph accepted the message; otherwise { error, retryable } with
// 400 (invalid input), 413 (too large), 415 (not JSON), 429 (rate limited), 500 (not configured) or 502 (send failed).
// Logs never contain credentials, tokens or enquiry contents.

const MAX_BODY_BYTES = 20_000;

const fail = (status: number, error: string, retryable: boolean, headers?: HeadersInit) =>
  Response.json({ error, retryable }, { status, headers });

/**
 * Reads the body as UTF-8 text, giving up as soon as it exceeds `maxBytes`. Unlike request.text(), this also bounds
 * chunked uploads, which carry no Content-Length.
 */
async function readBodyCapped(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function POST(request: Request) {
  const limit = contactRateLimiter.check(clientKey(request));
  if (!limit.allowed) {
    return fail(429, "Too many requests. Please wait a few minutes and try again.", true, {
      "Retry-After": String(limit.retryAfterSeconds),
    });
  }

  // Requiring JSON also means a plain cross-site HTML form can't post here (browsers preflight JSON requests).
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return fail(415, "Unsupported request.", false);
  }
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return fail(413, "Request too large.", false);
  }
  const raw = await readBodyCapped(request, MAX_BODY_BYTES);
  if (raw === null) {
    return fail(413, "Request too large.", false);
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "Invalid request.", false);
  }

  const parsed = contactSchema.safeParse(body);
  if (!parsed.success) {
    return fail(400, "Please check the form and try again.", false);
  }

  const mail = readMailConfig();
  if (!mail.ok) {
    console.error(`[contact] Email is not configured (${mail.problems.join("; ")}); enquiry not sent.`);
    return fail(500, "We couldn't send your request just now. Please try again later.", true);
  }

  try {
    await sendEnquiry(mail.config, parsed.data);
  } catch (err) {
    const detail = err instanceof MailSendError ? err.message : "unexpected error";
    console.error(`[contact] Sending failed (${detail}); enquiry not sent.`);
    return fail(502, "We couldn't send your request just now. Please try again.", true);
  }

  return Response.json({ ok: true });
}
