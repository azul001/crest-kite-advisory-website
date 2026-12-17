import { adminJson, requireAdmin } from "@/lib/admin-api";
import { StoreError } from "@/lib/kv-store";
import { deleteConnection } from "@/lib/outlook-connection";

// POST /api/admin/outlook/disconnect (admin only): deletes the stored Outlook connection. The website stops sending
// until Outlook is connected again. To also cut Microsoft's side, remove the app's access for the mailbox account
// (see the setup guide).

export async function POST(request: Request) {
  const admin = requireAdmin(request, { mutating: true });
  if (!admin.ok) return admin.response;
  try {
    await deleteConnection(admin.deps);
  } catch (err) {
    console.error(`[outlook] Disconnect failed (${err instanceof StoreError ? err.message : "unexpected error"}).`);
    return adminJson({ error: "storage_error" }, 503);
  }
  console.info("[outlook] Outlook disconnected by the admin.");
  return adminJson({ ok: true });
}
