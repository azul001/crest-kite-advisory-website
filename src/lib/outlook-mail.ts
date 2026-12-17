import { ConfidentialClientApplication, LogLevel } from "@azure/msal-node";
import { Client, RetryHandlerOptions } from "@microsoft/microsoft-graph-client";
import { z } from "zod";
import type { ContactInput } from "@/lib/contact-schema";

// Sends website enquiries through Microsoft Graph as the firm's own Microsoft 365 mailbox, using app-only OAuth
// (client credentials). No SMTP and no third-party mail provider. Server-only: it reads secrets from the environment.
//
// Setup (Entra app registration, Exchange "Application Mail.Send" scoped to the sender mailbox, Vercel variables):
// see docs/microsoft-365-email-setup.md.

const GRAPH_SCOPE = "https://graph.microsoft.com/.default";
// MSAL accepts these multi-tenant aliases, but client credentials must target the firm's own tenant.
const NON_TENANT_AUTHORITIES = new Set(["common", "organizations", "consumers"]);
// Upper bounds for each network step, so a stalled Microsoft endpoint can't leave the visitor on "PROCESSING…"
// indefinitely. MSAL exposes no timeout for its token POST, so that step is raced against a timer instead.
export const TOKEN_TIMEOUT_MS = 10_000;
export const GRAPH_TIMEOUT_MS = 25_000;

export type MailConfig = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  /** Mailbox the email is sent from (UPN / primary SMTP address). Must be in the Exchange RBAC scope. */
  sender: string;
  /** Inbox that receives enquiries. */
  recipient: string;
};

const isEmail = (v: string) => z.string().email().safeParse(v).success;

/**
 * Reads the mail settings from server-side environment variables. On failure, returns only the names of the
 * offending variables (never their values), so the result is safe to log.
 */
export function readMailConfig(
  env: NodeJS.ProcessEnv = process.env
): { ok: true; config: MailConfig } | { ok: false; problems: string[] } {
  const tenantId = env.MS_TENANT_ID?.trim() ?? "";
  const clientId = env.MS_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.MS_CLIENT_SECRET?.trim() ?? "";
  const sender = env.OUTLOOK_SENDER?.trim() ?? "";
  const recipient = env.CONTACT_EMAIL?.trim() ?? "";

  const problems: string[] = [];
  if (!tenantId) problems.push("MS_TENANT_ID is missing");
  else if (NON_TENANT_AUTHORITIES.has(tenantId.toLowerCase())) problems.push("MS_TENANT_ID must be the tenant ID, not a multi-tenant alias");
  if (!clientId) problems.push("MS_CLIENT_ID is missing");
  if (!clientSecret) problems.push("MS_CLIENT_SECRET is missing");
  if (!sender) problems.push("OUTLOOK_SENDER is missing");
  else if (!isEmail(sender)) problems.push("OUTLOOK_SENDER is not an email address");
  if (!recipient) problems.push("CONTACT_EMAIL is missing");
  else if (!isEmail(recipient)) problems.push("CONTACT_EMAIL is not an email address");

  return problems.length ? { ok: false, problems } : { ok: true, config: { tenantId, clientId, clientSecret, sender, recipient } };
}

/** A failed send, carrying only non-sensitive diagnostics (error codes and Microsoft request IDs). */
export class MailSendError extends Error {
  constructor(
    readonly stage: "token" | "graph",
    readonly detail: string
  ) {
    super(`${stage}: ${detail}`);
    this.name = "MailSendError";
  }
}

// One MSAL client per credential set, kept for the life of the server instance so its in-memory cache reuses the
// app token (about an hour) instead of requesting a new one for every enquiry.
let msal: { key: string; app: ConfidentialClientApplication } | null = null;

function confidentialClient(config: MailConfig): ConfidentialClientApplication {
  const key = `${config.tenantId}\n${config.clientId}\n${config.clientSecret}`;
  if (!msal || msal.key !== key) {
    msal = {
      key,
      app: new ConfidentialClientApplication({
        auth: {
          clientId: config.clientId,
          authority: `https://login.microsoftonline.com/${config.tenantId}`,
          clientSecret: config.clientSecret,
        },
        // MSAL's own logging is silenced; failures are reported below with error codes only.
        system: { loggerOptions: { logLevel: LogLevel.Error, piiLoggingEnabled: false, loggerCallback: () => {} } },
      }),
    };
  }
  return msal.app;
}

/** Plain-text Graph message with every enquiry field. No `from`: Graph sends as the mailbox in the request URL. */
export function buildEnquiryMessage(d: ContactInput, recipient: string) {
  const content = [
    `Full name: ${d.fullName}`,
    `Email: ${d.email}`,
    `Phone: ${d.phone}`,
    `Entity: ${d.entityName}`,
    `Advisory scope: ${d.scope}`,
    `Privacy notice acknowledged: ${d.consent ? "Yes" : "No"}`,
    "",
    "Engagement context / briefing:",
    d.briefing,
    "",
    "--",
    "Sent from the contact form on the Crest Line website. Reply to this email to answer the enquirer directly.",
  ].join("\n");

  return {
    subject: `New consultation request: ${d.entityName} (${d.scope})`.replace(/[\r\n]+/g, " "),
    body: { contentType: "Text", content },
    toRecipients: [{ emailAddress: { address: recipient } }],
    // The visitor's validated address goes in Reply-To only; it is never used as the sender.
    replyTo: [{ emailAddress: { address: d.email, name: d.fullName } }],
  };
}

function describeAuthError(err: unknown): string {
  const e = err as { errorCode?: unknown; correlationId?: unknown } | null;
  const code = typeof e?.errorCode === "string" && e.errorCode ? e.errorCode : "unknown_error";
  const correlation = typeof e?.correlationId === "string" && e.correlationId ? ` correlationId=${e.correlationId}` : "";
  return `code=${code}${correlation}`;
}

function describeGraphError(err: unknown): string {
  const e = err as {
    statusCode?: unknown;
    code?: unknown;
    requestId?: unknown;
    name?: unknown;
    headers?: { get?: (name: string) => string | null };
  } | null;
  // The Graph client wraps network errors in a GraphError whose `code` is the original error's name.
  const timedOut = [e?.name, e?.code].some((v) => v === "TimeoutError" || v === "AbortError");
  if (timedOut) return `timeout after ${GRAPH_TIMEOUT_MS}ms`;
  const status = typeof e?.statusCode === "number" ? e.statusCode : "unknown";
  const code = typeof e?.code === "string" && e.code ? e.code : "unknown";
  // requestId is only parsed from some error bodies; the response header is the fallback (quote it to Microsoft support).
  const id = typeof e?.requestId === "string" && e.requestId ? e.requestId : e?.headers?.get?.("request-id");
  const requestId = id ? ` requestId=${id}` : "";
  return `status=${status} code=${code}${requestId}`;
}

/**
 * Acquires an app-only token and calls POST /users/{sender}/sendMail. Resolves once Graph accepts the message
 * (202 Accepted). Acceptance means Exchange has queued it, not that it has reached the inbox.
 */
export async function sendEnquiry(config: MailConfig, enquiry: ContactInput): Promise<void> {
  let accessToken: string;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new MailSendError("token", `timeout after ${TOKEN_TIMEOUT_MS}ms`)), TOKEN_TIMEOUT_MS);
    });
    const result = await Promise.race([
      confidentialClient(config).acquireTokenByClientCredential({ scopes: [GRAPH_SCOPE] }),
      timeout,
    ]);
    if (!result?.accessToken) throw new Error("No access token returned");
    accessToken = result.accessToken;
  } catch (err) {
    throw err instanceof MailSendError ? err : new MailSendError("token", describeAuthError(err));
  } finally {
    clearTimeout(timer);
  }

  const graph = Client.init({
    defaultVersion: "v1.0",
    authProvider: (done) => done(null, accessToken),
  });

  try {
    await graph
      .api(`/users/${encodeURIComponent(config.sender)}/sendMail`)
      // sendMail is not idempotent: an automatic retry after a lost 503/504 response could deliver the enquiry
      // twice, so retries are off and the visitor gets a retryable error instead.
      .middlewareOptions([new RetryHandlerOptions(0, 0)])
      .option("signal", AbortSignal.timeout(GRAPH_TIMEOUT_MS))
      .post({ message: buildEnquiryMessage(enquiry, config.recipient), saveToSentItems: true });
  } catch (err) {
    throw new MailSendError("graph", describeGraphError(err));
  }
}
