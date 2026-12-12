import { Mail, Phone, MapPin } from "lucide-react";
import { COMPANY } from "@/lib/data";
import Logo from "@/components/Logo";

export default function Footer() {
  return (
    <footer className="on-sky" style={{ backgroundColor: "var(--color-primary-deep)" }}>
      {/* Top border in the line colour */}
      <div className="w-full h-px" style={{ background: "linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--color-line) 60%, transparent) 30%, color-mix(in srgb, var(--color-line) 60%, transparent) 70%, transparent 100%)" }} />

      <div className="max-w-7xl mx-auto px-6 pt-16 pb-8">
        {/* Main grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-10 mb-14">

          {/* Col 1 — Brand */}
          <div className="xl:col-span-1">
            <div className="mb-5">
              <Logo variant="light" idPrefix="footer-logo" />
            </div>
            <p className="text-xs leading-relaxed mb-6"
              style={{ color: "color-mix(in srgb, var(--sky-ink) 85%, transparent)" }}>
              Strategic financial advisory, tax, audit and accounting solutions
              supporting business confidence and sustainable growth across the UAE,
              GCC and international markets.
            </p>
            <div className="flex gap-3">
              {["in", "tw", "wb"].map((s) => (
                <div key={s}
                  className="w-7 h-7 flex items-center justify-center rounded-sm text-xs font-bold font-cinzel cursor-pointer hover:opacity-80 transition-opacity"
                  style={{
                    border: "1px solid color-mix(in srgb, var(--color-line) 60%, transparent)",
                    color: "var(--color-accent)",
                  }}>
                  {s}
                </div>
              ))}
            </div>
          </div>

          {/* Col 2 — Advisory Practices */}
          <div>
            <h4 className="text-xs tracking-[0.25em] font-cinzel mb-6 pb-3"
              style={{
                color: "var(--color-accent)",
                borderBottom: "1px solid color-mix(in srgb, var(--color-line) 45%, transparent)",
              }}>
              ADVISORY PRACTICES
            </h4>
            <ul className="space-y-3">
              {[
                "Tax Advisory & Compliance",
                "Corporate Tax",
                "Transfer Pricing",
                "Statutory Audit",
                "Accounting & Bookkeeping",
                "Virtual CFO",
              ].map((item) => (
                <li key={item} className="flex items-center gap-2">
                  <span style={{ color: "var(--color-line)", fontSize: 7 }}>◆</span>
                  <span className="text-xs cursor-pointer hover:opacity-90 transition-opacity"
                    style={{ color: "color-mix(in srgb, var(--sky-ink) 72%, transparent)" }}>
                    {item}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Col 3 — Regional HQ */}
          <div>
            <h4 className="text-xs tracking-[0.25em] font-cinzel mb-6 pb-3"
              style={{
                color: "var(--color-accent)",
                borderBottom: "1px solid color-mix(in srgb, var(--color-line) 45%, transparent)",
              }}>
              REGIONAL HEADQUARTERS
            </h4>
            <ul className="space-y-3">
              {[
                { city: "Dubai", country: "UAE — Primary Office" },
                // { city: "Abu Dhabi", country: "UAE" },
                // { city: "Riyadh", country: "Saudi Arabia" },
                // { city: "London", country: "United Kingdom" },
                // { city: "Singapore", country: "Singapore" },
              ].map((loc) => (
                <li key={loc.city} className="flex flex-col">
                  <span className="text-xs font-medium" style={{ color: "color-mix(in srgb, var(--sky-ink) 92%, transparent)" }}>
                    {loc.city}
                  </span>
                  <span className="text-xs" style={{ color: "color-mix(in srgb, var(--sky-ink) 72%, transparent)" }}>
                    {loc.country}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Col 4 — Contact */}
          <div>
            <h4 className="text-xs tracking-[0.25em] font-cinzel mb-6 pb-3"
              style={{
                color: "var(--color-accent)",
                borderBottom: "1px solid color-mix(in srgb, var(--color-line) 45%, transparent)",
              }}>
              CONTACT US
            </h4>
            <div className="space-y-4 mb-6">
              {[
                { Icon: Mail, text: COMPANY.email },
                { Icon: Phone, text: COMPANY.phone },
                { Icon: MapPin, text: COMPANY.addressFull },
              ].map(({ Icon, text }) => (
                <div key={text} className="flex items-start gap-3 text-xs"
                  style={{ color: "color-mix(in srgb, var(--sky-ink) 72%, transparent)" }}>
                  <Icon size={12} className="mt-0.5 shrink-0" style={{ color: "var(--color-accent)" }} />
                  {text}
                </div>
              ))}
            </div>
            <div className="p-3 rounded-sm text-xs leading-relaxed"
              style={{
                color: "color-mix(in srgb, var(--sky-ink) 72%, transparent)",
                border: "1px solid color-mix(in srgb, var(--color-line) 45%, transparent)",
                backgroundColor: "rgba(255,255,255,0.35)",
              }}>
              Registered professional services firm operating in compliance with UAE regulatory requirements.
            </div>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-4"
          style={{ borderTop: "1px solid color-mix(in srgb, var(--color-line) 45%, transparent)" }}>
          <p className="text-xs" style={{ color: "color-mix(in srgb, var(--sky-ink) 72%, transparent)" }}>
            © 2026 {COMPANY.name}. All rights reserved.
          </p>
          <div className="flex flex-wrap gap-5 justify-center">
            {["Privacy Policy", "Cookie Policy", "Terms of Engagement", "Disclaimer"].map((link) => (
              <span key={link}
                className="text-xs cursor-pointer hover:opacity-80 transition-opacity"
                style={{ color: "color-mix(in srgb, var(--sky-ink) 72%, transparent)" }}>
                {link}
              </span>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}
