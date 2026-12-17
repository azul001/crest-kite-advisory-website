import type { Metadata } from "next";
import OutlookAdminPanel from "@/components/admin/OutlookAdminPanel";

// Admin page for the website's Outlook connection. Not linked from the site and not indexed. The page itself is a
// static shell; everything sensitive happens in /api/admin/outlook/*, which checks the admin session.

export const metadata: Metadata = {
  title: "Outlook connection | Crest Line website admin",
  robots: { index: false, follow: false },
};

export default function OutlookAdminPage() {
  return <OutlookAdminPanel />;
}
