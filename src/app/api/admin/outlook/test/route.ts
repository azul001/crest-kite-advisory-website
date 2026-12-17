import { adminJson, requireAdmin } from "@/lib/admin-api";
import { buildTestEmail } from "@/lib/enquiry-email";
import { StoreError } from "@/lib/kv-store";
import { MailSendError, OutlookUnavailableError, loadConnection, sendAsConnectedMailbox } from "@/lib/outlook-connection";

// POST /api/admin/outlook/test (admin only): sends one clearly labelled test email to CONTACT_EMAIL through the same
// path as real enquiries. Success means Graph accepted it (202), not that it was delivered: check the inbox.
// The response carries only status/error codes, which the admin page shows for troubleshooting.

export async function POST(request: Request) {
  const admin = requireAdmin(request, { mutating: true });
  if (!admin.ok) return admin.response;
  const { deps } = admin;

  try {
    const loaded = await loadConnection(deps);
    const connectedAs = loaded.state === "ok" ? loaded.record.account.upn : deps.config.sender;
    const { subject, html } = buildTestEmail(connectedAs, new Date(deps.now()));
    await sendAsConnectedMailbox(deps, {
      subject,
      body: { contentType: "HTML", content: html },
      toRecipients: [{ emailAddress: { address: deps.config.recipient } }],
    });
  } catch (err) {
    if (err instanceof OutlookUnavailableError) {
      console.error(`[outlook] Test email not sent (${err.reason}: ${err.message}).`);
      return adminJson({ error: err.reason, detail: err.message }, 503);
    }
    if (err instanceof MailSendError) {
      console.error(`[outlook] Test email refused by Graph (${err.message}).`);
      return adminJson({ error: "graph_error", detail: err.message }, 502);
    }
    const detail = err instanceof StoreError ? err.message : "unexpected error";
    console.error(`[outlook] Test email failed (${detail}).`);
    return adminJson({ error: "failed", detail }, 502);
  }

  console.info("[outlook] Test email accepted by Microsoft Graph (202).");
  return adminJson({ ok: true, sentTo: deps.config.recipient });
}
