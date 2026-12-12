import type { Metadata } from "next";
import { Carlito } from "next/font/google";
import "./globals.css";
import TopBar from "@/components/TopBar";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

const carlito = Carlito({
  subsets: ["latin"],
  weight: ["400", "700"],
  style: ["normal", "italic"],
  variable: "--font-carlito",
  display: "swap",
});

// Dev only: the Urban VPN extension stamps these attributes on every element before React hydrates,
// flooding the console with false hydration-mismatch errors. Strip them until hydration is over.
const EXTENSION_ATTRS = ["bis_skin_checked", "bis_register"];
const STRIP_EXTENSION_ATTRS = `(() => {
  const names = ${JSON.stringify(EXTENSION_ATTRS)};
  const strip = (el) => names.forEach((n) => el.removeAttribute(n));
  document.querySelectorAll(names.map((n) => "[" + n + "]").join(",")).forEach(strip);
  const observer = new MutationObserver((records) => records.forEach((r) => strip(r.target)));
  observer.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: names });
  addEventListener("load", () => setTimeout(() => observer.disconnect(), 3000));
})();`;

export const metadata: Metadata = {
  title: "Crest Line Finance and Tax Consultants LLC | Tax, Audit & Accounting UAE",
  description:
    "Your trusted partner in tax advisory, corporate tax, VAT, audit & assurance, and accounting services for businesses across the UAE.",
  keywords: [
    "UAE tax advisory",
    "corporate tax UAE",
    "VAT advisory Dubai",
    "audit assurance UAE",
    "transfer pricing UAE",
    "IFRS accounting",
    "financial advisory Dubai",
    "tax consultants Dubai",
  ],
  openGraph: {
    title: "Crest Line Finance and Tax Consultants LLC",
    description:
      "Your trusted partner in tax, audit, accounting and consulting in the UAE.",
    type: "website",
    locale: "en_AE",
    siteName: "Crest Line Finance and Tax Consultants LLC",
  },
  twitter: {
    card: "summary_large_image",
    title: "Crest Line Finance and Tax Consultants LLC",
    description: "Your trusted partner in tax, audit, accounting and consulting in the UAE.",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // Browser extensions (e.g. Urban VPN) inject attributes into <html>/<body> before React hydrates.
    <html lang="en" className={carlito.variable} suppressHydrationWarning>
      {process.env.NODE_ENV === "development" && (
        <head>
          <script dangerouslySetInnerHTML={{ __html: STRIP_EXTENSION_ATTRS }} />
        </head>
      )}
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <TopBar />
        <Navbar />
        <main className="flex-1">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
