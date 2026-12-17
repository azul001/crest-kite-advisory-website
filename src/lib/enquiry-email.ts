import type { ContactInput } from "@/lib/contact-schema";
import { COMPANY } from "@/lib/data";

// HTML email for a website enquiry, in the site's colours (light blue band, royal blue labels, amber rule, navy text).
// Table-based with inline styles so it renders in Outlook desktop, Outlook on the web and phone mail apps; a small media
// query stacks the label/value columns on narrow screens. Every visitor-supplied value is HTML-escaped.

export type EmailContent = { subject: string; html: string };

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes text for use in HTML element content and in double- or single-quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** Escapes text and keeps the visitor's line breaks (Outlook desktop ignores CSS white-space). */
const multiline = (value: string) => escapeHtml(value.replace(/\r\n?/g, "\n")).replace(/\n/g, "<br>");

/** One-line subject text: control characters (including CR/LF) become spaces, whitespace collapses, length is capped. */
export function subjectText(value: string, max = 200): string {
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * A visitor's name made safe to show as an email display name (Reply-To): no control characters, and none of the
 * characters that could make it look like a different address in Outlook (< > " @ , ; \).
 */
export function displayName(value: string): string {
  return subjectText(value.replace(/[<>"@,;\\]/g, " "), 100);
}

export function formatDubaiTime(date: Date): string {
  return `${new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", dateStyle: "medium", timeStyle: "short" }).format(date)} (Dubai time)`;
}

const FONT = "Arial, Helvetica, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";
const C = { navy: "#0F172A", slate: "#334155", muted: "#64748B", royal: "#1D4ED8", sky: "#D3E6FF", amber: "#F59E0B", line: "#E2E8F0", page: "#F1F5F9", panel: "#F8FAFC" };

function row(label: string, valueHtml: string): string {
  return `<tr>
<td class="cl-label" width="34%" valign="top" style="padding:9px 12px 9px 0;border-bottom:1px solid ${C.line};font:700 11px/1.5 ${FONT};letter-spacing:1px;text-transform:uppercase;color:${C.royal};">${label}</td>
<td class="cl-value" valign="top" style="padding:9px 0;border-bottom:1px solid ${C.line};font:15px/1.5 ${FONT};color:${C.navy};word-break:break-word;">${valueHtml}</td>
</tr>`;
}

function layout({ title, preheader, kicker, heading, subheading, bodyHtml, footerHtml }: {
  title: string; preheader: string; kicker: string; heading: string; subheading: string; bodyHtml: string; footerHtml: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<title>${title}</title>
<style>
@media only screen and (max-width: 620px) {
  .cl-container { width: 100% !important; }
  .cl-px { padding-left: 20px !important; padding-right: 20px !important; }
  .cl-label, .cl-value { display: block !important; width: 100% !important; }
  .cl-label { padding-bottom: 0 !important; border-bottom: 0 !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="cl-container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#FFFFFF;border:1px solid ${C.line};">
<tr><td class="cl-px" style="background:${C.sky};padding:28px 32px 22px;border-bottom:3px solid ${C.amber};">
<p style="margin:0 0 8px;font:700 11px/1.4 ${FONT};letter-spacing:2px;text-transform:uppercase;color:${C.royal};">${kicker}</p>
<h1 style="margin:0;font:700 22px/1.3 ${SERIF};color:${C.navy};">${heading}</h1>
<p style="margin:8px 0 0;font:14px/1.5 ${FONT};color:${C.slate};">${subheading}</p>
</td></tr>
${bodyHtml}
<tr><td class="cl-px" style="background:${C.panel};border-top:1px solid ${C.line};padding:16px 32px;font:12px/1.6 ${FONT};color:${C.muted};">${footerHtml}</td></tr>
</table>
<p style="margin:14px 0 0;font:11px/1.5 ${FONT};color:${C.muted};">${escapeHtml(COMPANY.name)} · ${escapeHtml(COMPANY.addressFull)}</p>
</td></tr>
</table>
</body>
</html>`;
}

/** The email the firm receives for one enquiry. `data` must already have passed contactSchema. */
export function buildEnquiryEmail(data: ContactInput, receivedAt: Date): EmailContent {
  const name = escapeHtml(data.fullName);
  const email = escapeHtml(data.email);
  const entity = escapeHtml(data.entityName);
  const scope = escapeHtml(data.scope);
  const when = escapeHtml(formatDubaiTime(receivedAt));
  const tel = data.phone.replace(/[^+\d]/g, "");
  const replySubject = encodeURIComponent(`Re: Your consultation request – ${COMPANY.name}`);
  const linkStyle = `color:${C.royal};text-decoration:underline;`;

  const bodyHtml = `<tr><td class="cl-px" style="padding:22px 32px 6px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${row("Full name", name)}
${row("Email", `<a href="mailto:${email}" style="${linkStyle}">${email}</a>`)}
${row("Phone", tel ? `<a href="tel:${escapeHtml(tel)}" style="${linkStyle}">${escapeHtml(data.phone)}</a>` : escapeHtml(data.phone))}
${row("Entity name", entity)}
${row("Advisory scope", scope)}
${row("Privacy notice", "Acknowledged")}
${row("Received", when)}
</table>
</td></tr>
<tr><td class="cl-px" style="padding:18px 32px 6px;">
<p style="margin:0 0 8px;font:700 11px/1.5 ${FONT};letter-spacing:1px;text-transform:uppercase;color:${C.royal};">Engagement context / briefing</p>
<div style="background:${C.panel};border-left:3px solid ${C.royal};padding:14px 16px;font:15px/1.6 ${FONT};color:${C.navy};word-break:break-word;">${multiline(data.briefing)}</div>
</td></tr>
<tr><td class="cl-px" style="padding:20px 32px 28px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="background:${C.royal};"><a href="mailto:${email}?subject=${replySubject}" style="display:inline-block;padding:12px 22px;font:700 13px/1 ${FONT};letter-spacing:1px;color:#FFFFFF;text-decoration:none;">REPLY TO ${escapeHtml(data.fullName.toUpperCase())}</a></td>
</tr></table>
</td></tr>`;

  return {
    subject: subjectText(`New consultation request: ${data.entityName} (${data.scope})`),
    html: layout({
      title: "New consultation request",
      preheader: `${name} · ${entity} · ${scope}`,
      kicker: "Website consultation request",
      heading: entity,
      subheading: `${scope} · from ${name}`,
      bodyHtml,
      footerHtml: `Sent automatically by the contact form on the ${escapeHtml(COMPANY.name)} website. Pressing <strong>Reply</strong> answers ${email} directly.`,
    }),
  };
}

/** A clearly labelled test message, sent from the admin page to confirm the Outlook connection end to end. */
export function buildTestEmail(connectedAs: string, sentAt: Date): EmailContent {
  const when = escapeHtml(formatDubaiTime(sentAt));
  return {
    subject: subjectText(`[TEST] Website contact form email test – ${formatDubaiTime(sentAt)}`),
    html: layout({
      title: "Contact form test",
      preheader: "Test message from the website's Outlook connection",
      kicker: "Test message",
      heading: "Website contact form email test",
      subheading: `Sent ${when}`,
      bodyHtml: `<tr><td class="cl-px" style="padding:22px 32px 26px;font:15px/1.6 ${FONT};color:${C.navy};">
<p style="margin:0 0 10px;">This test was sent from the website's admin page through Microsoft Graph, using the Outlook connection for <strong>${escapeHtml(connectedAs)}</strong>.</p>
<p style="margin:0;">If it reached this inbox, website enquiries will arrive here in the same way. No action is needed.</p>
</td></tr>`,
      footerHtml: "Sent from the Outlook connection page on the website (admin only).",
    }),
  };
}
