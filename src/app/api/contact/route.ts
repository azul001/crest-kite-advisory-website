import nodemailer from "nodemailer";
import { contactSchema } from "@/lib/contact-schema";

// POST /api/contact — validates a consultation request and emails it to the firm through Gmail SMTP.
//
// Credentials come from the environment and never reach the browser:
//   GMAIL_USER          the Gmail account that sends the email
//   GMAIL_APP_PASSWORD  a Google "app password" for that account (not its normal password)
//   CONTACT_EMAIL       where requests are delivered (falls back to GMAIL_USER)
// Locally they live in .env (git-ignored); in production they must be added in the Vercel project settings.
//
// No `runtime` export: with cacheComponents enabled, route handlers always use the Node.js runtime, which nodemailer needs.

const MAX_BODY_BYTES = 20_000;

function mailConfig() {
  const user = process.env.GMAIL_USER?.trim();
  // Google displays app passwords in groups of four ("abcd efgh ..."); SMTP wants the 16 characters without spaces.
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  const to = process.env.CONTACT_EMAIL?.trim() || user;
  return user && pass && to ? { user, pass, to } : null;
}

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return Response.json({ error: "Request too large." }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const parsed = contactSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Please check the form and try again." }, { status: 400 });
  }

  const config = mailConfig();
  if (!config) {
    console.error("[contact] GMAIL_USER, GMAIL_APP_PASSWORD or CONTACT_EMAIL is not set; request not sent.");
    return Response.json({ error: "Email is not configured." }, { status: 500 });
  }

  const d = parsed.data;
  const fields: [string, string][] = [
    ["Full name", d.fullName],
    ["Corporate email", d.email],
    ["Phone", d.phone],
    ["Entity", d.entityName],
    ["Advisory scope", d.scope],
  ];

  const text = [...fields.map(([k, v]) => `${k}: ${v}`), "", "Engagement context / briefing:", d.briefing].join("\n");

  // Every visitor-supplied value is HTML-escaped so a submission can't inject markup or links into the email.
  const html = `
<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0F172A;max-width:640px">
  <h2 style="font-size:18px;margin:0 0 16px">New consultation request</h2>
  <table cellpadding="6" style="border-collapse:collapse">
    ${fields
      .map(
        ([k, v]) =>
          `<tr><td style="color:#475569;padding-right:16px;vertical-align:top">${k}</td><td>${escapeHtml(v)}</td></tr>`
      )
      .join("")}
  </table>
  <h3 style="font-size:15px;margin:20px 0 8px">Engagement context / briefing</h3>
  <p style="white-space:pre-wrap;margin:0">${escapeHtml(d.briefing)}</p>
  <p style="color:#475569;font-size:12px;margin-top:24px">Sent from the contact form on the Crest Line website. Reply to
  this email to answer ${escapeHtml(d.fullName)} directly.</p>
</div>`;

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: config.user, pass: config.pass },
  });

  try {
    await transporter.sendMail({
      // Gmail only sends as the authenticated account, so the visitor goes in Reply-To instead of From.
      from: { name: "Crest Line Website", address: config.user },
      to: config.to,
      replyTo: { name: d.fullName, address: d.email },
      subject: `New consultation request: ${d.entityName} (${d.scope})`.replace(/[\r\n]+/g, " "),
      text,
      html,
    });
  } catch (err) {
    // Log only the message: nodemailer errors carry SMTP response text, never the password.
    console.error("[contact] Sending failed:", err instanceof Error ? err.message : err);
    return Response.json({ error: "Could not send the request." }, { status: 502 });
  }

  return Response.json({ ok: true });
}
