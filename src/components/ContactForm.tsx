"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Mail, Phone, MapPin, CheckCircle } from "lucide-react";
import { COMPANY, ADVISORY_SCOPES } from "@/lib/data";
import { contactSchema, type ContactInput } from "@/lib/contact-schema";

// Error red, deep enough to stay legible (>4.5:1) on the light-blue surface.
const ERROR_RED = "#B91C1C";

function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return <p className="text-xs mt-1" style={{ color: ERROR_RED }}>{msg}</p>;
}

function inputCls(err: boolean): React.CSSProperties {
  return {
    width: "100%",
    padding: "11px 14px",
    fontSize: "0.875rem",
    border: `1px solid ${err ? ERROR_RED : "color-mix(in srgb, var(--sky-ink) 20%, transparent)"}`,
    borderRadius: 2,
    outline: "none",
    backgroundColor: "rgba(255,255,255,0.8)",
    color: "var(--sky-ink)",
    fontFamily: "var(--font-inter)",
    transition: "border-color 0.2s",
  };
}

export default function ContactForm() {
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Spam protection (checked on the server): a trap field people never see, and how long the form was open before it
  // was sent. Only clear bots are dropped (trap filled AND sent instantly, or posting without this form); anything less
  // certain is delivered marked "[Possible spam]" or asked to send again, so a real enquiry is never silently lost.
  const honeypotRef = useRef<HTMLInputElement>(null);
  const openedAtRef = useRef<number | null>(null);
  useEffect(() => {
    openedAtRef.current = performance.now();
  }, []);

  const { register, handleSubmit, formState: { errors } } = useForm<ContactInput>({
    resolver: zodResolver(contactSchema),
  });

  // Emails the request via /api/contact; the confirmation only shows once the server reports Microsoft 365 accepted it.
  const onSubmit = async (data: ContactInput) => {
    setLoading(true);
    setSendError(null);
    const contactDirect = `contact us directly at ${COMPANY.email} or ${COMPANY.phone}`;
    const fillMs = openedAtRef.current === null ? 0 : Math.round(performance.now() - openedAtRef.current);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, cl_ref: honeypotRef.current?.value ?? "", fillMs }),
        // Well above the server's worst case (about 60 s: every Microsoft call at its own time limit plus one token
        // retry), so it only fires if the server hangs, never while an enquiry may still be going out.
        signal: AbortSignal.timeout(90_000),
      });
      if (res.status === 429) {
        setSendError(`Too many requests from your connection. Please wait a few minutes and try again, or ${contactDirect}.`);
        return;
      }
      if (!res.ok) {
        // `npm run dev` only: the server says why it failed (devHint), so testing isn't guesswork. Production builds
        // never show it, and the server never sends it outside the local dev server.
        const devHint =
          process.env.NODE_ENV === "development"
            ? await res.json().then((b: { devHint?: unknown }) => (typeof b?.devHint === "string" ? b.devHint : null), () => null)
            : null;
        setSendError(`We couldn't send your request just now. Please try again, or ${contactDirect}.${devHint ? ` [Developer note: ${devHint}]` : ""}`);
        return;
      }
      setSubmitted(true);
    } catch {
      setSendError(`We couldn't send your request just now. Please try again, or ${contactDirect}.`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section
      id="contact"
      className="on-sky w-full relative overflow-hidden"
      style={{
        background: "linear-gradient(145deg, var(--color-primary-deep) 0%, var(--color-primary) 55%, var(--color-primary-light) 100%)",
      }}
    >
      <style>{`
        #contact input::placeholder,
        #contact textarea::placeholder { color: color-mix(in srgb, var(--sky-ink) 62%, transparent); }
        #contact select option { background-color: #FFFFFF; color: var(--sky-ink); }
        #contact input:not([type="checkbox"]):focus,
        #contact select:focus,
        #contact textarea:focus {
          border-color: var(--color-button) !important;
          background-color: #FFFFFF !important;
          box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-button) 18%, transparent);
        }
      `}</style>
      {/* Pattern overlay */}
      <div className="absolute inset-0 opacity-[0.07] pointer-events-none"
        style={{
          backgroundImage: "repeating-linear-gradient(45deg, color-mix(in srgb, var(--color-line) 60%, transparent) 0px, color-mix(in srgb, var(--color-line) 60%, transparent) 1px, transparent 1px, transparent 55px)",
        }} />

      <div className="max-w-7xl mx-auto px-6 py-24 relative">
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-14 items-start">

          {/* ── Left ── */}
          <motion.div
            className="lg:col-span-2 flex flex-col gap-8"
            initial={{ opacity: 0, x: -24 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
          >
            <div>
              <p className="text-xs tracking-[0.3em] mb-4 font-cinzel"
                style={{ color: "var(--color-accent)" }}>
                EXECUTIVE INQUIRIES
              </p>
              <h2 className="font-playfair text-4xl xl:text-5xl font-bold leading-tight mb-6"
                style={{ color: "var(--sky-ink)" }}>
                Establishing a Trusted{" "}
                <span style={{ color: "var(--color-accent)" }}>Financial Partnership.</span>
              </h2>
              <div className="w-12 h-0.5 mb-6" style={{ backgroundColor: "var(--color-line)" }} />
              <p className="text-sm leading-relaxed" style={{ color: "color-mix(in srgb, var(--sky-ink) 78%, transparent)" }}>
                Connect with our senior advisory team to discuss your organisation&apos;s financial,
                tax and regulatory requirements. We respond within one business day.
              </p>
            </div>

            {/* Services list */}
            <div className="space-y-3">
              {["Corporate Tax Advisory", "VAT & Excise Compliance", "Audit & Assurance", "Transfer Pricing", "Accounting & CFO Services", "International Tax Advisory"].map((item) => (
                <div key={item} className="flex items-center gap-3">
                  <div className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: "var(--color-accent)" }} />
                  <span className="text-sm" style={{ color: "color-mix(in srgb, var(--sky-ink) 92%, transparent)" }}>{item}</span>
                </div>
              ))}
            </div>

            {/* Contact info */}
            <div className="p-6 rounded-sm space-y-4"
              style={{ border: "1px solid color-mix(in srgb, var(--color-line) 45%, transparent)", backgroundColor: "rgba(255,255,255,0.35)" }}>
              {[
                { Icon: Mail, text: COMPANY.email },
                { Icon: Phone, text: COMPANY.phone },
                { Icon: MapPin, text: COMPANY.addressFull },
              ].map(({ Icon, text }) => (
                <div key={text} className="flex items-start gap-3 text-xs"
                  style={{ color: "color-mix(in srgb, var(--sky-ink) 78%, transparent)" }}>
                  <Icon size={13} className="mt-0.5 shrink-0" style={{ color: "var(--color-accent)" }} />
                  {text}
                </div>
              ))}
            </div>
          </motion.div>

          {/* ── Right: Form ── */}
          <motion.div
            className="lg:col-span-3 p-8 xl:p-10 rounded-sm"
            style={{
              backgroundColor: "rgba(255,255,255,0.35)",
              border: "1px solid color-mix(in srgb, var(--color-line) 45%, transparent)",
              backdropFilter: "blur(8px)",
            }}
            initial={{ opacity: 0, x: 24 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6, delay: 0.1 }}
          >
            {submitted ? (
              <div className="flex flex-col items-center justify-center h-full gap-6 text-center py-20">
                <CheckCircle size={52} style={{ color: "var(--color-accent)" }} />
                <h3 className="font-playfair text-2xl font-bold" style={{ color: "var(--sky-ink)" }}>
                  Inquiry Received
                </h3>
                <p className="text-sm max-w-sm leading-relaxed" style={{ color: "color-mix(in srgb, var(--sky-ink) 92%, transparent)" }}>
                  Thank you for reaching out. Our advisory team will review your inquiry
                  and respond within one business day.
                </p>
              </div>
            ) : (
              <>
                <div className="mb-8">
                  <h3 className="font-playfair text-2xl font-bold mb-2" style={{ color: "var(--sky-ink)" }}>
                    Schedule Priority Assessment
                  </h3>
                  <p className="text-sm" style={{ color: "color-mix(in srgb, var(--sky-ink) 85%, transparent)" }}>
                    Please provide your details and advisory requirements.
                  </p>
                </div>

                {/* handleSubmit runs at submit time (not during render), since onSubmit reads refs and the clock. */}
                <form onSubmit={(e) => handleSubmit(onSubmit)(e)} noValidate className="space-y-5">
                  {/* Spam trap: moved off-screen and hidden from screen readers, so only bots fill it in. It is the
                      first child and absolutely positioned, so it doesn't change the form's spacing. Its name and
                      label mean nothing to browser autofill (no company/url/website/name words), its autocomplete
                      token is one Chrome doesn't recognise (so Chrome won't fill it; "off" is ignored), and the
                      data-* attributes tell password managers to skip it. */}
                  <div aria-hidden="true"
                    style={{ position: "absolute", left: "-10000px", top: "auto", width: 1, height: 1, overflow: "hidden" }}>
                    <label htmlFor="cl_ref">Reference</label>
                    <input ref={honeypotRef} id="cl_ref" name="cl_ref" type="text" tabIndex={-1}
                      autoComplete="cl-trap-ignore" data-1p-ignore="true" data-lpignore="true" data-bwignore="true"
                      data-form-type="other" defaultValue="" />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs tracking-wider mb-1.5 font-cinzel"
                        style={{ color: "var(--color-accent)" }}>
                        FULL NAME <span style={{ color: ERROR_RED }}>*</span>
                      </label>
                      <input {...register("fullName")} placeholder="Your full name" style={inputCls(!!errors.fullName)} />
                      <FieldError msg={errors.fullName?.message} />
                    </div>
                    <div>
                      <label className="block text-xs tracking-wider mb-1.5 font-cinzel"
                        style={{ color: "var(--color-accent)" }}>
                        EMAIL ADDRESS <span style={{ color: ERROR_RED }}>*</span>
                      </label>
                      <input {...register("email")} type="email" placeholder="you@example.com" style={inputCls(!!errors.email)} />
                      <FieldError msg={errors.email?.message} />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs tracking-wider mb-1.5 font-cinzel"
                        style={{ color: "var(--color-accent)" }}>
                        PHONE NUMBER <span style={{ color: ERROR_RED }}>*</span>
                      </label>
                      <input {...register("phone")} placeholder="+971 50 000 0000" style={inputCls(!!errors.phone)} />
                      <FieldError msg={errors.phone?.message} />
                    </div>
                    <div>
                      <label className="block text-xs tracking-wider mb-1.5 font-cinzel"
                        style={{ color: "var(--color-accent)" }}>
                        ENTITY NAME <span style={{ color: ERROR_RED }}>*</span>
                      </label>
                      <input {...register("entityName")} placeholder="Company name" style={inputCls(!!errors.entityName)} />
                      <FieldError msg={errors.entityName?.message} />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs tracking-wider mb-1.5 font-cinzel"
                      style={{ color: "var(--color-accent)" }}>
                      PRIMARY ADVISORY SCOPE <span style={{ color: ERROR_RED }}>*</span>
                    </label>
                    <select {...register("scope")} style={{
                      ...inputCls(!!errors.scope),
                      appearance: "none",
                      // Chevron in the Royal Blue accent (#1D4ED8), matching the field labels; a data-URI SVG cannot read CSS variables.
                      backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' stroke='%231D4ED8' strokeWidth='1.5' fill='none' strokeLinecap='round'/%3E%3C/svg%3E\")",
                      backgroundRepeat: "no-repeat",
                      backgroundPosition: "right 12px center",
                      paddingRight: 36,
                    }}>
                      <option value="" style={{ backgroundColor: "#FFFFFF", color: "var(--sky-ink)" }}>Select advisory scope</option>
                      {ADVISORY_SCOPES.map((s) => (
                        <option key={s} value={s} style={{ backgroundColor: "#FFFFFF", color: "var(--sky-ink)" }}>{s}</option>
                      ))}
                    </select>
                    <FieldError msg={errors.scope?.message} />
                  </div>

                  <div>
                    <label className="block text-xs tracking-wider mb-1.5 font-cinzel"
                      style={{ color: "var(--color-accent)" }}>
                      ENGAGEMENT CONTEXT / BRIEFING <span style={{ color: ERROR_RED }}>*</span>
                    </label>
                    <textarea {...register("briefing")} rows={4}
                      placeholder="Briefly describe your requirements, timeline and any specific context that would help our team prepare for the consultation."
                      style={{ ...inputCls(!!errors.briefing), resize: "vertical" }} />
                    <FieldError msg={errors.briefing?.message} />
                  </div>

                  <div className="flex items-start gap-3">
                    <input {...register("consent")} type="checkbox" id="consent"
                      className="mt-0.5 w-4 h-4 shrink-0"
                      style={{ accentColor: "var(--color-accent)" }} />
                    <label htmlFor="consent" className="text-xs leading-relaxed cursor-pointer"
                      style={{ color: "color-mix(in srgb, var(--sky-ink) 85%, transparent)" }}>
                      I acknowledge the privacy notice and understand that my information will be
                      handled confidentially for the purpose of responding to this inquiry.
                    </label>
                  </div>
                  <FieldError msg={errors.consent?.message} />

                  {sendError && (
                    <p role="alert" className="text-sm leading-relaxed" style={{ color: ERROR_RED }}>
                      {sendError}
                    </p>
                  )}

                  <button type="submit" disabled={loading}
                    className="w-full py-4 text-sm font-medium tracking-widest font-cinzel transition-all disabled:opacity-60"
                    style={{
                      backgroundColor: loading ? "var(--color-button-hover)" : "var(--color-button)",
                      color: "var(--color-button-text)",
                    }}
                    onMouseEnter={(e) => { if (!loading) e.currentTarget.style.backgroundColor = "var(--color-button-hover)"; }}
                    onMouseLeave={(e) => { if (!loading) e.currentTarget.style.backgroundColor = "var(--color-button)"; }}
                  >
                    {loading ? "PROCESSING…" : "CONFIRM REQUEST FOR CONSULTATION →"}
                  </button>
                </form>
              </>
            )}
          </motion.div>
        </div>
      </div>
    </section>
  );
}
