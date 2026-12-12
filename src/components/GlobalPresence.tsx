"use client";

import { MapPin, Phone, Mail, ArrowUpRight } from "lucide-react";
import { motion } from "framer-motion";
import { COMPANY } from "@/lib/data";

const DIRECTIONS_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
  "The Exchange Tower, Business Bay, Dubai"
)}`;

/** Line-art skyline for the light-blue city panel. Colours come from the theme tokens (accent towers,
    line-colour ground line) via style props, since SVG presentation attributes cannot read CSS variables. */
function SkylineSketch() {
  const towers = [
    [10, 50, 18], [32, 38, 16], [52, 46, 20], [76, 30, 14], [94, 42, 18], [116, 22, 14],
    [158, 36, 18], [180, 26, 16], [200, 44, 20], [224, 34, 14], [242, 48, 20], [266, 40, 16], [286, 54, 12],
  ];
  return (
    <svg viewBox="0 0 300 80" className="w-full h-auto" aria-hidden="true">
      {towers.map(([x, top, w]) => (
        <rect key={x} x={x} y={top} width={w} height={80 - top} strokeWidth="0.8"
          style={{ fill: "color-mix(in srgb, var(--color-accent) 24%, transparent)", stroke: "color-mix(in srgb, var(--color-accent) 50%, transparent)" }} />
      ))}
      {/* Burj Khalifa */}
      <polygon points="138,80 138,34 142,34 142,20 145,20 147,0 149,20 152,20 152,34 156,34 156,80"
        strokeWidth="0.8"
        style={{ fill: "color-mix(in srgb, var(--color-accent) 36%, transparent)", stroke: "color-mix(in srgb, var(--color-accent) 70%, transparent)" }} />
      <line x1="0" y1="79.5" x2="300" y2="79.5" strokeWidth="1"
        style={{ stroke: "color-mix(in srgb, var(--color-line) 75%, transparent)" }} />
    </svg>
  );
}

export default function GlobalPresence() {
  const details = [
    { Icon: MapPin, label: "Address", text: COMPANY.addressFull, href: DIRECTIONS_URL },
    { Icon: Phone, label: "Phone", text: COMPANY.phone, href: `tel:${COMPANY.phone.replace(/\s/g, "")}` },
    { Icon: Mail, label: "Email", text: COMPANY.email, href: `mailto:${COMPANY.email}` },
  ];

  return (
    <section id="presence" className="w-full" style={{ backgroundColor: "var(--color-ivory)" }}>

      {/* Light-blue header band */}
      <div
        className="on-sky w-full py-16"
        style={{
          background: "linear-gradient(135deg, var(--color-primary) 0%, var(--color-primary-light) 60%, var(--color-primary-deep) 100%)",
        }}
      >
        <div className="max-w-7xl mx-auto px-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 items-end">
            <motion.div
              initial={{ opacity: 0, x: -20 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.6 }}
            >
              <p className="text-xs tracking-[0.3em] mb-4 font-cinzel"
                style={{ color: "var(--color-accent)" }}>
                OUR OFFICE
              </p>
              <h2 className="font-playfair text-4xl md:text-5xl font-bold leading-tight"
                style={{ color: "var(--sky-ink)" }}>
                Headquartered in Dubai,{" "}
                <span style={{ color: "var(--color-accent)" }}>Serving the UAE &amp; Beyond</span>
              </h2>
            </motion.div>
            <motion.p
              className="text-base leading-relaxed"
              style={{ color: "color-mix(in srgb, var(--sky-ink) 92%, transparent)" }}
              initial={{ opacity: 0, x: 20 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.6, delay: 0.1 }}
            >
              From our office in Business Bay, our team advises businesses across the UAE, GCC and
              international markets — delivering consistent counsel wherever your business operates.
            </motion.p>
          </div>
        </div>
      </div>

      {/* Head office card */}
      <div className="max-w-5xl mx-auto px-6 py-16">
        <motion.div
          className="grid grid-cols-1 md:grid-cols-5 overflow-hidden rounded-sm"
          style={{
            border: "1px solid color-mix(in srgb, var(--color-line) 25%, transparent)",
            boxShadow: "0 12px 40px rgba(8,47,73,0.08)",
          }}
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
        >
          {/* Left: city panel */}
          <div
            className="on-sky md:col-span-2 relative p-8 md:p-10 flex flex-col justify-between gap-10 overflow-hidden"
            style={{ background: "linear-gradient(150deg, var(--color-primary-deep) 0%, var(--color-primary) 55%, var(--color-primary-light) 100%)" }}
          >
            <div className="absolute inset-0 opacity-[0.07] pointer-events-none"
              style={{
                backgroundImage: "repeating-linear-gradient(45deg, color-mix(in srgb, var(--color-line) 60%, transparent) 0px, color-mix(in srgb, var(--color-line) 60%, transparent) 1px, transparent 1px, transparent 40px)",
              }} />
            <div className="relative">
              <div className="flex items-center gap-3 mb-8">
                <span className="w-9 h-9 rounded-full flex items-center justify-center"
                  style={{ border: "1px solid color-mix(in srgb, var(--color-line) 50%, transparent)", backgroundColor: "color-mix(in srgb, var(--color-line) 10%, transparent)" }}>
                  <MapPin size={16} style={{ color: "var(--color-accent)" }} />
                </span>
                <span className="text-xs tracking-[0.3em] font-cinzel" style={{ color: "var(--color-accent)" }}>
                  HEAD OFFICE
                </span>
              </div>
              <h3 className="font-playfair text-5xl font-bold leading-none mb-3" style={{ color: "var(--sky-ink)" }}>
                Dubai
              </h3>
              <p className="text-sm" style={{ color: "color-mix(in srgb, var(--sky-ink) 92%, transparent)" }}>
                United Arab Emirates
              </p>
              <div className="w-12 h-0.5 mt-6" style={{ backgroundColor: "var(--color-line)" }} />
            </div>
            <div className="relative">
              <SkylineSketch />
            </div>
          </div>

          {/* Right: contact details */}
          <div className="md:col-span-3 p-8 md:p-10 flex flex-col justify-between gap-8"
            style={{ backgroundColor: "var(--color-white)" }}>
            <ul className="space-y-6">
              {details.map(({ Icon, label, text, href }) => (
                <li key={label} className="flex items-start gap-4">
                  <span className="mt-0.5 w-9 h-9 shrink-0 rounded-full flex items-center justify-center"
                    style={{ backgroundColor: "color-mix(in srgb, var(--color-line) 12%, transparent)" }}>
                    <Icon size={15} style={{ color: "var(--color-accent)" }} />
                  </span>
                  <div>
                    <p className="text-[11px] tracking-[0.25em] font-cinzel mb-1" style={{ color: "var(--color-muted-grey)" }}>
                      {label.toUpperCase()}
                    </p>
                    <a
                      href={href}
                      {...(href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                      className="text-base leading-snug hover:underline underline-offset-4"
                      style={{ color: "var(--color-dark-slate)" }}
                    >
                      {text}
                    </a>
                  </div>
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap gap-3 pt-6 border-t" style={{ borderColor: "color-mix(in srgb, var(--color-line) 20%, transparent)" }}>
              <a
                href={DIRECTIONS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-6 py-3 text-xs font-medium tracking-widest font-cinzel transition-colors"
                style={{ backgroundColor: "var(--color-button)", color: "var(--color-button-text)" }}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "var(--color-button-hover)")}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "var(--color-button)")}
              >
                GET DIRECTIONS <ArrowUpRight size={14} />
              </a>
              <button
                onClick={() => document.querySelector("#contact")?.scrollIntoView({ behavior: "smooth" })}
                className="px-6 py-3 text-xs font-medium tracking-widest font-cinzel border transition-colors"
                style={{ borderColor: "var(--color-button)", color: "var(--color-button)" }}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "color-mix(in srgb, var(--color-button) 8%, transparent)")}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "transparent")}
              >
                BOOK A CONSULTATION
              </button>
            </div>
          </div>
        </motion.div>
      </div>

    </section>
  );
}
