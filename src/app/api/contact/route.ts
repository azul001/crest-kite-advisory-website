import { contactSchema } from "@/lib/contact-schema";
import { isLocalDevServer } from "@/lib/dev-mode";
import { buildEnquiryEmail } from "@/lib/enquiry-email";
import { StoreError, storeFromEnv } from "@/lib/kv-store";
import { MailSendError, OutlookUnavailableError, outlookDepsFromEnv, sendAsConnectedMailbox } from "@/lib/outlook-connection";
import { CONTACT_RULE, checkRateLimit, clientKey } from "@/lib/rate-limit";

// POST /api/contact: validates a consultation request and emails it to CONTACT_EMAIL through Microsoft Graph
// (POST /me/sendMail), sent as the Outlook mailbox the admin connected on /admin/outlook (delegated OAuth; visitors
// never sign in). Reply-To is the visitor's validated address; they are never the sender.
//
// Order: rate limit → JSON/size checks → spam checks → validation → send. 200 { ok: true } only after Graph accepted
// the message (202). Otherwise { error, retryable } with 400 (invalid input), 413 (too large), 415 (not JSON),
// 429 (rate limited), 500 (not configured), 502 (Graph refused or failed) or 503 (Outlook not connected / storage down).
// Likely spam gets a normal-looking 200 so bots learn nothing, but nothing is sent.
//
// Logs never contain credentials, tokens or what the visitor typed. No `runtime` export: with cacheComponents
// enabled, route handlers run on the Node.js runtime, which node:crypto needs.
//
// Under `npm run dev` on your own computer (never on Vercel; see dev-mode.ts) there is no rate limit and no minimum
// fill time, and failures carry a `devHint` saying why, which the form shows to the developer.

const MAX_BODY_BYTES = 20_000;
/** People take far longer than this to fill in six fields; scripts post instantly. */
const MIN_FILL_MS = 3_000;
const RETRY_LATER = "We couldn't send your request just now. Please try again.";

const fail = (status: number, error: string, retryable: boolean, init: { headers?: HeadersInit; devHint?: string } = {}) =>
  Response.json(
    init.devHint && isLocalDevServer() ? { error, retryable, devHint: init.devHint } : { error, retryable },
    { status, headers: init.headers }
  );

/** What the site owner should do about each kind of Outlook outage (logged with the failure). */
const OUTLOOK_FIX: Record<OutlookUnavailableError["reason"], string> = {
  not_connected: "To fix: open /admin/outlook on this site and sign in with Microsoft once to connect Outlook.",
  reconnect_required: "To fix: open /admin/outlook and sign in with Microsoft again to reconnect Outlook.",
  wrong_account: "To fix: open /admin/outlook and connect Outlook as the OUTLOOK_SENDER account.",
  config: "To fix: check MS_CLIENT_ID / MS_CLIENT_SECRET (docs/microsoft-365-email-setup.md, Troubleshooting).",
  transient: "Microsoft or the network failed; this usually clears by itself.",
};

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

/** Why a submission looks automated, or null. Uses the form's hidden trap field and its fill time. */
function spamReason(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null; // validation rejects it anyway
  const { company_url: trap, fillMs } = body as Record<string, unknown>;
  if (trap !== undefined && (typeof trap !== "string" || trap.trim() !== "")) return "trap field filled";
  if (typeof fillMs !== "number" || !Number.isFinite(fillMs)) return "no fill time";
  if (fillMs < MIN_FILL_MS && !isLocalDevServer()) return "sent too quickly"; // no waiting when testing locally
  return null;
}

export async function POST(request: Request) {
  const storage = storeFromEnv();
  const limit = await checkRateLimit(CONTACT_RULE, clientKey(request), storage.ok ? storage.store : null);
  if (!limit.allowed) {
    return fail(429, "Too many requests. Please wait a few minutes and try again.", true, {
      headers: { "Retry-After": String(limit.retryAfterSeconds) },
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

  const spam = spamReason(body);
  if (spam) {
    console.warn(`[contact] Dropped a likely automated submission (${spam}); nothing sent.`);
    return Response.json({ ok: true });
  }

  const parsed = contactSchema.safeParse(body);
  if (!parsed.success) {
    return fail(400, "Please check the form and try again.", false);
  }

  const outlook = outlookDepsFromEnv();
  if (!outlook.ok) {
    console.error(`[contact] Email is not configured (${outlook.problems.join("; ")}); enquiry not sent.`);
    return fail(500, "We couldn't send your request just now. Please try again later.", true, {
      devHint: `Email settings are incomplete (${outlook.problems.join("; ")}). Fix .env; the dev server reloads it by itself.`,
    });
  }

  const { config } = outlook.deps;
  const { subject, html } = buildEnquiryEmail(parsed.data, new Date());
  try {
    await sendAsConnectedMailbox(outlook.deps, {
      subject,
      body: { contentType: "HTML", content: html },
      toRecipients: [{ emailAddress: { address: config.recipient } }],
      replyTo: [{ emailAddress: { address: parsed.data.email, name: parsed.data.fullName } }],
    });
  } catch (err) {
    if (err instanceof OutlookUnavailableError) {
      console.error(`[contact] Outlook is unavailable (${err.reason}: ${err.message}); enquiry not sent. ${OUTLOOK_FIX[err.reason]}`);
      return fail(503, RETRY_LATER, true, { devHint: `Outlook is unavailable (${err.reason}). ${OUTLOOK_FIX[err.reason]}` });
    }
    if (err instanceof StoreError) {
      console.error(`[contact] Token storage failed (${err.message}); enquiry not sent.`);
      return fail(503, RETRY_LATER, true, { devHint: "The token storage failed; see the terminal." });
    }
    const detail = err instanceof MailSendError ? `graph: ${err.message}` : "unexpected error";
    console.error(`[contact] Sending failed (${detail}); enquiry not sent.`);
    return fail(502, RETRY_LATER, true, { devHint: `Sending failed (${detail}); see the terminal.` });
  }

  return Response.json({ ok: true });
}
