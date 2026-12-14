"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { motion, MotionConfig, type Variants } from "framer-motion";
import { METRICS } from "@/lib/data";
// Hero banner supplied by the site owner: Burj Khalifa and the Downtown Dubai skyline across the water, under a flat
// sky in the brand light blue (#D3E6FF, the same as HERO_BG) that leaves the left side free for the copy. Kept as the
// owner's original WebP so it is only compressed once, by next/image.
import heroBanner from "../../public/hero/burj-khalifa-skyline.webp";

// Inside the hero's .on-sky scope the accent is Royal Blue (#1D4ED8), legible on the light-blue sky;
// headings use Navy (--sky-ink) and softer text is a translucent mix of it.
const ACCENT = "var(--color-accent)";
const INK = "var(--sky-ink)";
const INK_SOFT = "color-mix(in srgb, var(--sky-ink) 85%, transparent)";

// Flat brand light blue (#D3E6FF) — no sky effects.
const HERO_BG = "var(--color-primary)";

// Below xl: the banner sits under the copy, so its top edge fades into the flat background.
// xl and up: it is the full hero background (its light left side is made for the copy), so no fade. Narrower than
// 1280px the skyline would run under the buttons, which is why the full-bleed layout waits for xl.
// The metrics row lands on the water, which is too dark for Royal Blue figures, so from xl a wash of the banner's own
// sky colour (#D3E6FF) rises from the bottom-left behind the metrics and fades out before the skyline's reflections.
const HERO_CSS = `
.hero-photo {
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 22%);
  mask-image: linear-gradient(to bottom, transparent 0%, #000 22%);
}
.hero-wash { display: none; }
@media (min-width: 1280px) {
  .hero-photo { -webkit-mask-image: none; mask-image: none; }
  .hero-wash {
    display: block;
    background: linear-gradient(to top, rgba(211,230,255,0.9) 0, rgba(211,230,255,0.8) 130px, rgba(211,230,255,0) 240px);
    -webkit-mask-image: linear-gradient(to right, #000 0%, #000 42%, transparent 66%);
    mask-image: linear-gradient(to right, #000 0%, #000 42%, transparent 66%);
  }
}
`;

/* ─── Counters ─── */

function useCounter(target: number, duration = 1800, start = false) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!start) return;
    let startTime: number | null = null;
    const step = (ts: number) => {
      if (!startTime) startTime = ts;
      const progress = Math.min((ts - startTime) / duration, 1);
      setValue(parseFloat((progress * target).toFixed(1)));
      if (progress < 1) requestAnimationFrame(step);
      else setValue(target);
    };
    requestAnimationFrame(step);
  }, [target, duration, start]);
  return value;
}

function MetricCounter({ metric, start }: { metric: (typeof METRICS)[number]; start: boolean }) {
  const val = useCounter(metric.value, 1800, start);
  const display = metric.value % 1 === 0 ? Math.floor(val) : val.toFixed(1);
  return (
    <div>
      {/* The invisible final value reserves the width so the dividers don't shift while counting. */}
      <div className="relative font-playfair text-xl sm:text-3xl xl:text-[2rem] font-bold leading-none whitespace-nowrap" style={{ color: ACCENT }}>
        <span className="invisible">
          {metric.prefix}
          {metric.value}
          {metric.suffix}
        </span>
        <span className="absolute inset-0">
          {metric.prefix}
          {display}
          {metric.suffix}
        </span>
      </div>
      <div className="text-xs sm:text-sm mt-2 sm:whitespace-nowrap" style={{ color: INK_SOFT }}>
        {metric.label}
      </div>
    </div>
  );
}

/* ─── Banner photo ─── */

function HeroBanner() {
  return (
    <motion.div
      className="hero-photo relative w-full aspect-[16/10] sm:aspect-[16/9] xl:absolute xl:inset-0 xl:aspect-auto"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 1.2, delay: 0.2 }}
    >
      <Image
        src={heroBanner}
        alt="Burj Khalifa and the Downtown Dubai skyline across the water"
        fill
        preload
        placeholder="blur"
        sizes="100vw"
        // The default 75 visibly smears the towers' window detail; 95 is close to the original at ~180 KB full width.
        quality={95}
        className="object-cover"
        // Anchor right so cropping eats the empty sky on the left, never the skyline; 40% vertical keeps the Burj's
        // spire in frame when very wide screens crop top and bottom.
        style={{ objectPosition: "right 40%" }}
      />
      <div className="hero-wash absolute inset-0 pointer-events-none" aria-hidden="true" />
    </motion.div>
  );
}

/* ─── Content ─── */

const CONTENT: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.12, delayChildren: 0.1 } },
};

const ITEM: Variants = {
  hidden: { opacity: 0, y: 24 },
  show: { opacity: 1, y: 0, transition: { duration: 0.8, ease: [0.22, 1, 0.36, 1] } },
};

export default function Hero() {
  const [started, setStarted] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setStarted(true);
          observer.disconnect();
        }
      },
      { threshold: 0.3 }
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <section id="home" ref={ref} className="on-sky relative w-full overflow-hidden" style={{ background: HERO_BG }}>
        <style>{HERO_CSS}</style>

        {/* 97px = top bar + navbar, so on common laptop screens the whole hero fits above the fold. */}
        <div className="relative z-10 max-w-7xl mx-auto px-6 pt-16 sm:pt-20 xl:pt-[clamp(3rem,8svh,6rem)] pb-6 xl:pb-12 xl:min-h-[min(calc(100svh_-_97px),820px)] flex flex-col">
          <motion.div variants={CONTENT} initial="hidden" animate="show">
            <motion.p variants={ITEM} className="text-xs tracking-[0.2em] sm:tracking-[0.3em] mb-6 font-cinzel" style={{ color: ACCENT }}>
              STRATEGIC CORPORATE ADVISORY UAE
            </motion.p>

            <motion.h1
              variants={ITEM}
              className="font-playfair font-bold text-4xl sm:text-5xl lg:text-6xl xl:text-[length:clamp(3.5rem,7.6svh,4.25rem)] leading-[1.1] mb-7 max-w-[46rem]"
              style={{ color: INK }}
            >
              Where Financial Expertise Meets Business{" "}
              <span style={{ color: ACCENT }}>Confidence.</span>
            </motion.h1>

            <motion.p
              variants={ITEM}
              className="text-base sm:text-lg xl:text-xl leading-relaxed mb-10 max-w-xl"
              style={{ color: INK_SOFT }}
            >
              Pioneering audit governance, precision tax structuring, and compliance
              excellence for multinational groups, conglomerates, and high-growth
              enterprises across the United Arab Emirates.
            </motion.p>

            <motion.div variants={ITEM} className="flex flex-wrap gap-4">
              <button
                onClick={() => {
                  document.querySelector("#services")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="w-full sm:w-auto px-7 py-3.5 text-sm font-medium tracking-widest font-cinzel transition-colors"
                style={{ backgroundColor: "var(--color-button)", color: "var(--color-button-text)" }}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "var(--color-button-hover)")}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "var(--color-button)")}
              >
                EXPLORE OUR SERVICES →
              </button>
              <button
                onClick={() => {
                  document.querySelector("#contact")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="w-full sm:w-auto px-7 py-3.5 text-sm font-medium tracking-widest font-cinzel border transition-colors"
                style={{ borderColor: "var(--color-button)", color: "var(--color-button)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = "color-mix(in srgb, var(--color-button) 8%, transparent)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = "transparent";
                }}
              >
                CONTACT OUR PARTNERS
              </button>
            </motion.div>
          </motion.div>

          {/* Metrics */}
          <motion.div
            className="mt-12 xl:mt-auto xl:pt-12 flex"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.9 }}
          >
            {METRICS.map((m, i) => (
              <div
                key={m.label}
                className={i === 0 ? "pe-3 sm:pe-8" : "px-3 sm:px-8 border-s"}
                style={i === 0 ? undefined : { borderColor: "color-mix(in srgb, var(--color-line) 60%, transparent)" }}
              >
                <MetricCounter metric={m} start={started} />
              </div>
            ))}
          </motion.div>
        </div>

        <HeroBanner />

        {/* Tagline: under the photo in the stacked layout. Hidden from xl, where the only free space is over the towers. */}
        <div className="relative z-10 pointer-events-none xl:hidden">
          <div className="max-w-7xl mx-auto px-6 pb-4 sm:pb-6 flex justify-center">
            <motion.div
              className="text-center"
              style={{ textShadow: "0 1px 8px rgba(230,241,255,0.9)" }}
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.8, delay: 1.6 }}
            >
              <div className="mb-2">
                <p className="text-[10px] sm:text-xs tracking-[0.2em] sm:tracking-[0.3em] font-cinzel" style={{ color: ACCENT }}>
                  UAE CORPORATE TAX &amp; REGULATORY ALIGNED
                </p>
              </div>
              <p className="text-[11px] sm:text-xs" style={{ color: "color-mix(in srgb, var(--sky-ink) 92%, transparent)" }}>
                Committed to compliance excellence and international financial reporting standards.
              </p>
            </motion.div>
          </div>
        </div>
      </section>
    </MotionConfig>
  );
}
