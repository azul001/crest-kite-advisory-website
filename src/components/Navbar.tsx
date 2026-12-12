"use client";

import { useState, useEffect } from "react";
import { Menu, X, Phone } from "lucide-react";
import { NAV_LINKS, COMPANY } from "@/lib/data";
import Logo from "@/components/Logo";

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const handleNav = (href: string) => {
    setMenuOpen(false);
    if (href.startsWith("#")) {
      const el = document.querySelector(href);
      if (el) el.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <>
      <nav
        className={`${scrolled ? "" : "on-sky "}sticky top-0 z-50 w-full transition-all duration-400`}
        style={{
          backgroundColor: scrolled ? "var(--color-ivory)" : "var(--color-primary-deep)",
          borderBottom: scrolled ? "1px solid color-mix(in srgb, var(--color-line) 40%, transparent)" : "1px solid color-mix(in srgb, var(--color-line) 15%, transparent)",
          boxShadow: scrolled ? "0 2px 20px rgba(8,47,73,0.08)" : "none",
        }}
      >
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          {/* Logo */}
          <button
            onClick={() => handleNav("#home")}
            className="shrink-0"
            aria-label="Crest Line Finance & Tax Consultants LLC — back to top"
          >
            <Logo variant={scrolled ? "light" : "dark"} idPrefix="nav-logo" />
          </button>

          {/* Centre nav */}
          <div className="hidden lg:flex items-center gap-6">
            {NAV_LINKS.map((link) => (
              <button
                key={link.label}
                onClick={() => handleNav(link.href)}
                className="text-xs tracking-wide font-medium transition-colors hover:opacity-70 whitespace-nowrap"
                style={{
                  color: scrolled ? "var(--color-dark-slate)" : "rgba(247,249,252,0.85)",
                  fontFamily: "var(--font-inter)",
                }}
              >
                {link.label}
              </button>
            ))}
          </div>

          {/* Right */}
          <div className="hidden lg:flex items-center gap-4 shrink-0">
            <a
              href={`tel:${COMPANY.phone.replace(/\s/g, "")}`}
              className="flex items-center gap-1.5 text-xs"
              style={{ color: scrolled ? "var(--color-muted-grey)" : "rgba(247,249,252,0.90)" }}
            >
              <Phone size={12} />
              {COMPANY.phone}
            </a>
            <span
              className="text-xs font-medium border px-2 py-1 rounded-sm cursor-pointer"
              style={{
                borderColor: "var(--color-accent)",
                color: scrolled ? "var(--color-muted-grey)" : "rgba(247,249,252,0.92)",
              }}
            >
              EN
            </span>
            <button
              onClick={() => handleNav("#contact")}
              className="text-xs font-medium tracking-widest px-4 py-2 rounded-sm font-cinzel transition-colors"
              style={{
                backgroundColor: "var(--color-button)",
                color: "var(--color-button-text)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = "var(--color-button-hover)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = "var(--color-button)";
              }}
            >
              BOOK CONSULTATION
            </button>
          </div>

          {/* Mobile hamburger */}
          <button
            className="lg:hidden p-2"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label="Toggle menu"
            style={{ color: scrolled ? "var(--color-sky-blue)" : "var(--color-ivory)" }}
          >
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </nav>

      {/* Mobile overlay */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-40 flex flex-col pt-24 px-8 gap-6 lg:hidden"
          style={{ backgroundColor: "var(--color-ivory)" }}
        >
          {NAV_LINKS.map((link) => (
            <button
              key={link.label}
              onClick={() => handleNav(link.href)}
              className="text-left text-lg font-medium border-b pb-3"
              style={{
                color: "var(--color-dark-slate)",
                borderColor: "var(--color-cream)",
              }}
            >
              {link.label}
            </button>
          ))}
          <button
            onClick={() => handleNav("#contact")}
            className="mt-4 text-sm font-medium tracking-widest px-6 py-3 rounded-sm font-cinzel"
            style={{
              backgroundColor: "var(--color-button)",
              color: "var(--color-ivory)",
            }}
          >
            BOOK CONSULTATION
          </button>
        </div>
      )}
    </>
  );
}
