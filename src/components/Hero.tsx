"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, MotionConfig, useInView, type Variants } from "framer-motion";
import { METRICS } from "@/lib/data";

// Inside the hero's .on-sky scope the accent is a light champagne that stays legible on sky blue.
const ACCENT = "var(--color-accent)";
const IVORY = "var(--color-ivory)";

const HERO_BG = [
  "radial-gradient(ellipse 55% 45% at 78% 88%, rgba(125,211,252,0.45) 0%, rgba(125,211,252,0) 70%)",
  "radial-gradient(ellipse 45% 40% at 8% 100%, rgba(56,189,248,0.35) 0%, rgba(56,189,248,0) 70%)",
  "linear-gradient(160deg, #0369A1 0%, #0284C7 45%, #0EA5E9 100%)",
].join(", ");

const HERO_CSS = `
@keyframes hero-twinkle { 0%, 100% { opacity: 1; } 50% { opacity: 0.2; } }
@keyframes hero-flicker { 0%, 80%, 100% { opacity: 1; } 84%, 88% { opacity: 0.2; } 92% { opacity: 0.75; } }
@keyframes hero-drift { from { transform: translate3d(-1.2%, 0, 0); } to { transform: translate3d(1.2%, -6px, 0); } }
.hero-tw0 { animation: hero-twinkle 3.4s ease-in-out infinite; }
.hero-tw1 { animation: hero-twinkle 4.8s ease-in-out 1.2s infinite; }
.hero-tw2 { animation: hero-twinkle 2.6s ease-in-out 0.5s infinite; }
.hero-fl0 { animation: hero-flicker 5.8s linear infinite; }
.hero-fl1 { animation: hero-flicker 7.4s linear 2.1s infinite; }
.hero-waves { animation: hero-drift 22s ease-in-out infinite alternate; }
@media (prefers-reduced-motion: reduce) {
  .hero-tw0, .hero-tw1, .hero-tw2, .hero-fl0, .hero-fl1, .hero-waves { animation: none; }
}
`;

/* Seeded PRNG: Math.random() is rejected during prerender and would break hydration. */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r1 = (n: number) => Math.round(n * 10) / 10;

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
      <div className="text-xs sm:text-sm mt-2 sm:whitespace-nowrap" style={{ color: "rgba(255,255,255,0.85)" }}>
        {metric.label}
      </div>
    </div>
  );
}

/* ─── Sky ─── */

const starRand = seeded(20261202);
const STARS = Array.from({ length: 90 }, (_, i) => ({
  x: r1(starRand() * 1440),
  y: r1(starRand() * starRand() * 620),
  r: r1(0.45 + starRand() * 0.8),
  o: r1(0.3 + starRand() * 0.6),
  gold: i % 7 === 0,
  cls: i % 4 === 0 ? `hero-tw${i % 3}` : undefined,
}));

const BRIGHT_STARS = [
  { x: 1232, y: 186 },
  { x: 742, y: 96 },
  { x: 1066, y: 58 },
  { x: 1376, y: 318 },
];

function Stars() {
  return (
    <motion.svg
      aria-hidden
      className="absolute inset-0 w-full h-full pointer-events-none"
      viewBox="0 0 1440 800"
      preserveAspectRatio="xMidYMin slice"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 2, delay: 0.2 }}
    >
      <defs>
        <radialGradient id="hero-star-glow">
          <stop offset="0" stopColor="#F5DFAE" stopOpacity="0.9" />
          <stop offset="1" stopColor="#F5DFAE" stopOpacity="0" />
        </radialGradient>
      </defs>
      {STARS.map((s, i) => (
        <circle
          key={i}
          cx={s.x}
          cy={s.y}
          r={s.r}
          fill={s.gold ? "#E6C68E" : "#F2F7FC"}
          fillOpacity={s.o * 0.55}
          className={s.cls}
        />
      ))}
      {BRIGHT_STARS.map((s, i) => (
        <g key={i} className={`hero-tw${i % 3}`}>
          <circle cx={s.x} cy={s.y} r={7} fill="url(#hero-star-glow)" opacity={0.35} />
          <circle cx={s.x} cy={s.y} r={1.5} fill="#FBEFD3" fillOpacity={0.7} />
        </g>
      ))}
    </motion.svg>
  );
}

/* ─── Flowing gold lines ─── */

const WAVES = [
  { d: "M-40 292 C 140 252, 310 244, 500 292 S 860 392, 1120 378 S 1390 308, 1480 296", w: 1, o: 0.55 },
  { d: "M-40 322 C 160 276, 340 266, 540 330 S 900 428, 1160 400 S 1400 330, 1480 320", w: 1.4, o: 0.85 },
  { d: "M-40 344 C 180 296, 360 294, 560 362 S 940 450, 1180 418 S 1410 350, 1480 342", w: 1, o: 0.6 },
  { d: "M-40 366 C 200 314, 380 324, 590 388 S 980 462, 1220 432 S 1420 376, 1480 370", w: 0.8, o: 0.45 },
  { d: "M-40 392 C 220 346, 420 366, 640 420 S 1040 470, 1280 452 S 1430 408, 1480 402", w: 0.8, o: 0.32 },
];

function Waves() {
  return (
    // "none" pins the curves to the bottom band at every width; the lines are near-horizontal, so the stretch is invisible.
    <svg
      aria-hidden
      className="hero-waves absolute bottom-0 left-[-50%] w-[200%] h-[30%] lg:left-[-3%] lg:w-[106%] lg:h-[40%] pointer-events-none"
      viewBox="0 0 1440 480"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="hero-wave-stroke" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1440" y2="0">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="0.12" stopColor="#FFFFFF" stopOpacity="0.8" />
          <stop offset="0.55" stopColor="#FCE3A8" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0.2" />
        </linearGradient>
        <filter id="hero-wave-blur" x="-10%" y="-60%" width="120%" height="220%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
      </defs>
      <motion.path
        d={WAVES[1].d}
        fill="none"
        stroke="#E0F2FE"
        strokeWidth={26}
        strokeOpacity={0.22}
        filter="url(#hero-wave-blur)"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 2.5, delay: 0.8 }}
      />
      {WAVES.map((wv, i) => (
        <motion.path
          key={i}
          d={wv.d}
          fill="none"
          stroke="url(#hero-wave-stroke)"
          strokeWidth={wv.w}
          strokeOpacity={wv.o}
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 2.6, delay: 0.5 + i * 0.14, ease: [0.65, 0, 0.35, 1] }}
        />
      ))}
    </svg>
  );
}

/* ─── Dubai skyline (viewBox x 880–1983, horizon at y 628) ─── */

const HORIZON = 628;
const SLANT = 12;

type Bldg = { x: number; w: number; top: number; dim?: boolean; crown?: "step" | "antenna" | "slant" };

const BACK: Bldg[] = [
  { x: 884, w: 16, top: 606 }, { x: 902, w: 12, top: 596 }, { x: 916, w: 20, top: 604 },
  { x: 940, w: 14, top: 590 }, { x: 958, w: 18, top: 582 }, { x: 980, w: 22, top: 566 },
  { x: 1006, w: 20, top: 548 }, { x: 1030, w: 14, top: 572 }, { x: 1048, w: 22, top: 556 },
  { x: 1074, w: 26, top: 566 }, { x: 1102, w: 16, top: 540 }, { x: 1146, w: 18, top: 548 },
  { x: 1196, w: 14, top: 530 }, { x: 1252, w: 16, top: 512 }, { x: 1306, w: 16, top: 520 },
  { x: 1348, w: 14, top: 486 }, { x: 1452, w: 30, top: 506 }, { x: 1482, w: 20, top: 492 },
  { x: 1554, w: 18, top: 500 }, { x: 1606, w: 12, top: 514 }, { x: 1656, w: 14, top: 506 },
  { x: 1706, w: 14, top: 530 }, { x: 1758, w: 20, top: 548 }, { x: 1812, w: 16, top: 566 },
  { x: 1866, w: 14, top: 580 }, { x: 1908, w: 14, top: 592 }, { x: 1950, w: 14, top: 598 },
  { x: 1966, w: 17, top: 606 },
];

const FRONT_LEFT: Bldg[] = [
  { x: 1036, w: 26, top: 588, dim: true },
  { x: 1108, w: 38, top: 555 },
  { x: 1160, w: 37, top: 528, dim: true },
  { x: 1207, w: 48, top: 500 },
  { x: 1266, w: 41, top: 459, crown: "antenna" },
  { x: 1318, w: 32, top: 515, dim: true },
  { x: 1356, w: 58, top: 418, crown: "step" },
];

const FRONT_RIGHT: Bldg[] = [
  { x: 1500, w: 55, top: 448 },
  { x: 1570, w: 38, top: 467, dim: true },
  { x: 1614, w: 41, top: 432, crown: "step" },
  { x: 1667, w: 43, top: 474 },
  { x: 1716, w: 41, top: 502, crown: "slant" },
  { x: 1775, w: 38, top: 541, dim: true },
  { x: 1826, w: 47, top: 520 },
  { x: 1878, w: 34, top: 573, dim: true },
  { x: 1920, w: 38, top: 551 },
  { x: 1962, w: 26, top: 590, dim: true },
];

const BURJ_TIERS = [
  { x: 1408, w: 44, top: 520 },
  { x: 1411, w: 37, top: 456 },
  { x: 1415, w: 30, top: 402 },
  { x: 1418, w: 23, top: 358 },
  { x: 1421.5, w: 16, top: 326 },
];

const winRand = seeded(1983);
const BACK_WINDOWS = BACK.flatMap((b) => {
  const out: { x: number; y: number; o: number; cls?: string }[] = [];
  const cols = Math.max(1, Math.floor((b.w - 4) / 5));
  const rows = Math.max(1, Math.floor((HORIZON - b.top - 6) / 7));
  for (let c = 0; c < cols; c++) {
    for (let row = 0; row < rows; row++) {
      if (winRand() < 0.32) {
        out.push({
          x: b.x + 3 + c * 5,
          y: b.top + 5 + row * 7,
          o: r1(0.45 + winRand() * 0.5),
          cls: winRand() < 0.12 ? `hero-fl${(c + row) % 2}` : undefined,
        });
      }
    }
  }
  return out;
});

const lightRand = seeded(628);
const SHORE_LIGHTS = Array.from({ length: 46 }, (_, i) => ({
  x: r1(900 + lightRand() * 1075),
  y: r1(622 + lightRand() * 5),
  r: r1(0.6 + lightRand() * 0.9),
  blue: i % 5 === 0,
  cls: i % 6 === 0 ? `hero-fl${i % 2}` : undefined,
}));

const STREAKS = [
  { x: 1129, h: 50 }, { x: 1236, h: 76 }, { x: 1286, h: 84 }, { x: 1386, h: 104 },
  { x: 1430, h: 136 }, { x: 1527, h: 96 }, { x: 1634, h: 100 }, { x: 1690, h: 70 },
  { x: 1846, h: 60 },
];

const topAt = (b: Bldg, x: number) => (b.crown === "slant" ? b.top + SLANT * (1 - (x - b.x) / b.w) : b.top);

function GoldBuilding({ b }: { b: Bldg }) {
  const side = Math.round(b.w * 0.3);
  const sx = b.x + b.w - side;
  const faceTop = topAt(b, b.x);
  const face = b.dim ? "url(#sk-face-dim)" : "url(#sk-face)";
  return (
    <g>
      {b.crown === "step" && (
        <rect x={b.x + b.w * 0.22} y={b.top - 10} width={b.w * 0.56} height={10} fill="#EBD3A0" />
      )}
      {b.crown === "antenna" && (
        <line x1={b.x + b.w / 2} y1={b.top - 20} x2={b.x + b.w / 2} y2={b.top} stroke="#E1C48B" strokeWidth={1.2} />
      )}
      <polygon points={`${b.x},${faceTop} ${b.x + b.w},${b.top} ${b.x + b.w},${HORIZON} ${b.x},${HORIZON}`} fill={face} />
      <polygon
        points={`${sx},${topAt(b, sx)} ${b.x + b.w},${b.top} ${b.x + b.w},${HORIZON} ${sx},${HORIZON}`}
        fill="url(#sk-side)"
      />
      <rect x={b.x} y={faceTop} width={b.w - side} height={HORIZON - faceTop} fill="url(#sk-lines)" />
      <line x1={b.x + 0.6} y1={faceTop} x2={b.x + 0.6} y2={HORIZON} stroke="#FBEFD3" strokeOpacity={0.45} strokeWidth={1} />
    </g>
  );
}

function BackLayer() {
  return (
    <>
      {BACK.map((b) => (
        <g key={b.x}>
          <rect x={b.x} y={b.top} width={b.w} height={HORIZON - b.top} fill="url(#sk-back)" />
          <rect x={b.x} y={b.top} width={b.w} height={1} fill="#BAE6FD" fillOpacity={0.45} />
        </g>
      ))}
      {BACK_WINDOWS.map((w, i) => (
        <rect key={i} x={w.x} y={w.y} width={1.6} height={1.8} fill="#F1D49A" fillOpacity={w.o} className={w.cls} />
      ))}
    </>
  );
}

function Burj() {
  return (
    <g>
      <ellipse cx={1430} cy={420} rx={62} ry={190} fill="url(#sk-halo)" />
      {BURJ_TIERS.map((t, i) => {
        const bottom = i === 0 ? HORIZON : BURJ_TIERS[i - 1].top;
        const shade = t.w * 0.42;
        return (
          <g key={t.top}>
            <rect x={t.x} y={t.top} width={t.w} height={bottom - t.top} fill="url(#sk-burj)" />
            <rect x={t.x + t.w - shade} y={t.top} width={shade} height={bottom - t.top} fill="url(#sk-burj-side)" />
          </g>
        );
      })}
      <polygon points="1423.5,326 1436,326 1430.4,284" fill="url(#sk-burj)" />
      <line x1={1430.4} y1={286} x2={1430.4} y2={264} stroke="#FBEFD3" strokeWidth={0.9} strokeOpacity={0.9} />
      <line x1={1427} y1={326} x2={1427} y2={HORIZON} stroke="#FFF6E3" strokeOpacity={0.35} strokeWidth={0.8} />
    </g>
  );
}

function Rise({
  children,
  show,
  delay,
  distance = 260,
  duration = 1.6,
}: {
  children: ReactNode;
  show: boolean;
  delay: number;
  distance?: number;
  duration?: number;
}) {
  return (
    <motion.g
      initial={{ y: distance }}
      animate={{ y: show ? 0 : distance }}
      transition={{ delay, duration, ease: [0.16, 1, 0.3, 1] }}
    >
      {children}
    </motion.g>
  );
}

function Skyline() {
  // On phones the skyline sits below the fold, so it rises when scrolled into view rather than on load.
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.25 });

  return (
    <div
      ref={ref}
      aria-hidden
      className="pointer-events-none relative z-[1] -mt-4 left-1/2 -translate-x-1/2 w-[150%] sm:w-[118%] md:w-[104%] lg:absolute lg:bottom-0 lg:left-auto lg:right-0 lg:mt-0 lg:translate-x-0 lg:w-[56vw] xl:w-[min(62vw,1400px)]"
    >
      <svg viewBox="880 250 1103 530" className="block w-full h-auto">
        <defs>
          <linearGradient id="sk-face" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#F4E2BA" />
            <stop offset="0.35" stopColor="#DFC184" />
            <stop offset="0.75" stopColor="#A98A55" />
            <stop offset="1" stopColor="#2F79A8" />
          </linearGradient>
          <linearGradient id="sk-face-dim" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#D9BF8C" />
            <stop offset="0.5" stopColor="#A38656" />
            <stop offset="1" stopColor="#2A6E9A" />
          </linearGradient>
          <linearGradient id="sk-side" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#9C7E4D" stopOpacity="0.55" />
            <stop offset="1" stopColor="#075985" stopOpacity="0.7" />
          </linearGradient>
          <linearGradient id="sk-burj" gradientUnits="userSpaceOnUse" x1="0" y1="284" x2="0" y2="628">
            <stop offset="0" stopColor="#FFF1D2" />
            <stop offset="0.4" stopColor="#E8CC92" />
            <stop offset="0.8" stopColor="#B39260" />
            <stop offset="1" stopColor="#2F79A8" />
          </linearGradient>
          <linearGradient id="sk-burj-side" gradientUnits="userSpaceOnUse" x1="0" y1="284" x2="0" y2="628">
            <stop offset="0" stopColor="#B39260" stopOpacity="0.5" />
            <stop offset="1" stopColor="#075985" stopOpacity="0.65" />
          </linearGradient>
          <linearGradient id="sk-back" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3B93C6" />
            <stop offset="1" stopColor="#0B6AA3" />
          </linearGradient>
          <pattern id="sk-lines" width="6" height="9" patternUnits="userSpaceOnUse">
            <rect x="5.2" width="0.6" height="9" fill="#5C4A2E" fillOpacity="0.18" />
            <rect y="8.4" width="6" height="0.4" fill="#5C4A2E" fillOpacity="0.08" />
          </pattern>
          <radialGradient id="sk-halo">
            <stop offset="0" stopColor="#F5DFAE" stopOpacity="0.22" />
            <stop offset="1" stopColor="#F5DFAE" stopOpacity="0" />
          </radialGradient>

          {/* Water */}
          <linearGradient id="sk-ref" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#E3C487" stopOpacity="0.6" />
            <stop offset="1" stopColor="#E3C487" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="sk-ref-dim" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#A98A55" stopOpacity="0.45" />
            <stop offset="1" stopColor="#A98A55" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="sk-streak" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#F7E3B5" stopOpacity="0.55" />
            <stop offset="1" stopColor="#F7E3B5" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="sk-reflect-fade" gradientUnits="userSpaceOnUse" x1="0" y1="628" x2="0" y2="715">
            <stop offset="0" stopColor="#fff" stopOpacity="1" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <mask id="sk-reflect-mask" maskUnits="userSpaceOnUse" x="880" y="628" width="1103" height="152">
            <rect x="880" y="628" width="1103" height="152" fill="url(#sk-reflect-fade)" />
          </mask>
          <pattern id="sk-ripples" width="40" height="6.5" patternUnits="userSpaceOnUse">
            <rect width="40" height="1.3" fill="#0369A1" fillOpacity="0.55" />
            <rect y="3.4" width="40" height="0.6" fill="#0369A1" fillOpacity="0.3" />
          </pattern>
          <filter id="sk-water" x="-5%" y="-10%" width="110%" height="120%">
            <feGaussianBlur stdDeviation="2.5 0.6" />
          </filter>

          {/* Horizon */}
          <linearGradient id="sk-horizon" gradientUnits="userSpaceOnUse" x1="880" y1="0" x2="1983" y2="0">
            <stop offset="0" stopColor="#F3DDA8" stopOpacity="0" />
            <stop offset="0.18" stopColor="#F3DDA8" stopOpacity="0.75" />
            <stop offset="1" stopColor="#F3DDA8" stopOpacity="0.95" />
          </linearGradient>
          {/* A horizontal line has a zero-height bbox, so the glow filter needs an explicit user-space region. */}
          <filter id="sk-glow" filterUnits="userSpaceOnUse" x="860" y="600" width="1140" height="60">
            <feGaussianBlur stdDeviation="3" />
          </filter>

          {/* Fade the left end of the skyline into the sky */}
          <linearGradient id="sk-fade-x" gradientUnits="userSpaceOnUse" x1="880" y1="0" x2="1180" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="1" stopColor="#fff" stopOpacity="1" />
          </linearGradient>
          <mask id="sk-fade-mask" maskUnits="userSpaceOnUse" x="880" y="250" width="1103" height="530">
            <rect x="880" y="250" width="1103" height="530" fill="url(#sk-fade-x)" />
          </mask>
          <clipPath id="sk-above">
            <rect x="880" y="200" width="1103" height={HORIZON + 0.5 - 200} />
          </clipPath>
        </defs>

        <g mask="url(#sk-fade-mask)">
          {/* Reflection fades in once the towers have risen */}
          <motion.g initial={{ opacity: 0 }} animate={{ opacity: inView ? 1 : 0 }} transition={{ duration: 1.6, delay: 1.7 }}>
            <g mask="url(#sk-reflect-mask)">
              <g filter="url(#sk-water)">
                {BACK.map((b) => (
                  <rect key={b.x} x={b.x} y={HORIZON + 1} width={b.w} height={(HORIZON - b.top) * 0.5} fill="#075985" fillOpacity={0.5} />
                ))}
                {[...FRONT_LEFT, ...FRONT_RIGHT].map((b) => (
                  <rect
                    key={b.x}
                    x={b.x}
                    y={HORIZON + 1}
                    width={b.w}
                    height={(HORIZON - b.top) * 0.45}
                    fill={b.dim ? "url(#sk-ref-dim)" : "url(#sk-ref)"}
                  />
                ))}
                <rect x={1408} y={HORIZON + 1} width={44} height={150} fill="url(#sk-ref)" />
              </g>
              {STREAKS.map((s) => (
                <rect key={s.x} x={s.x} y={HORIZON + 2} width={2.4} height={s.h} fill="url(#sk-streak)" />
              ))}
              <rect x={880} y={HORIZON + 2} width={1103} height={150} fill="url(#sk-ripples)" />
            </g>
          </motion.g>

          {/* Towers rise out of the horizon */}
          <g clipPath="url(#sk-above)">
            <Rise show={inView} delay={0.3} distance={160}>
              <BackLayer />
            </Rise>
            <Rise show={inView} delay={0.55}>
              {FRONT_LEFT.map((b) => (
                <GoldBuilding key={b.x} b={b} />
              ))}
            </Rise>
            <Rise show={inView} delay={0.7}>
              {FRONT_RIGHT.map((b) => (
                <GoldBuilding key={b.x} b={b} />
              ))}
            </Rise>
            <Rise show={inView} delay={0.9} distance={400} duration={1.9}>
              <Burj />
            </Rise>
          </g>

          {/* Horizon line and shoreline lights */}
          <motion.g initial={{ opacity: 0 }} animate={{ opacity: inView ? 1 : 0 }} transition={{ duration: 1.2, delay: 0.2 }}>
            <line x1={880} y1={628.4} x2={1983} y2={628.4} stroke="#E0F2FE" strokeOpacity={0.45} strokeWidth={5} filter="url(#sk-glow)" />
            <line x1={880} y1={628.4} x2={1983} y2={628.4} stroke="url(#sk-horizon)" strokeWidth={1.2} />
            {SHORE_LIGHTS.map((l, i) => (
              <circle key={i} cx={l.x} cy={l.y} r={l.r} fill={l.blue ? "#FFFFFF" : "#FCE3A8"} className={l.cls} />
            ))}
          </motion.g>
        </g>
      </svg>
    </div>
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
        <Stars />
        <Waves />

        {/* 97px = top bar + navbar, so on common laptop screens the whole hero fits above the fold. */}
        <div className="relative z-10 max-w-7xl mx-auto px-6 pt-16 sm:pt-20 lg:pt-[clamp(3rem,8svh,6rem)] pb-6 lg:pb-12 lg:min-h-[min(calc(100svh_-_97px),820px)] flex flex-col">
          <motion.div variants={CONTENT} initial="hidden" animate="show">
            <motion.p variants={ITEM} className="text-xs tracking-[0.2em] sm:tracking-[0.3em] mb-6 font-cinzel" style={{ color: ACCENT }}>
              STRATEGIC CORPORATE ADVISORY UAE
            </motion.p>

            <motion.h1
              variants={ITEM}
              className="font-playfair font-bold text-4xl sm:text-5xl lg:text-6xl xl:text-[length:clamp(3.5rem,7.6svh,4.25rem)] leading-[1.1] mb-7 max-w-[46rem]"
              style={{ color: IVORY }}
            >
              Where Financial Expertise Meets Business{" "}
              <span style={{ color: ACCENT }}>Confidence.</span>
            </motion.h1>

            <motion.p
              variants={ITEM}
              className="text-base sm:text-lg xl:text-xl leading-relaxed mb-10 max-w-xl"
              style={{ color: "rgba(255,255,255,0.92)" }}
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
                style={{ backgroundColor: "#FFFFFF", color: "#0369A1" }}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "#E0F2FE")}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "#FFFFFF")}
              >
                EXPLORE OUR SERVICES →
              </button>
              <button
                onClick={() => {
                  document.querySelector("#contact")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="w-full sm:w-auto px-7 py-3.5 text-sm font-medium tracking-widest font-cinzel border transition-colors"
                style={{ borderColor: "rgba(255,255,255,0.75)", color: "#FFFFFF" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = "rgba(255,255,255,0.14)";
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
            className="mt-12 lg:mt-auto lg:pt-12 flex"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.9 }}
          >
            {METRICS.map((m, i) => (
              <div
                key={m.label}
                className={i === 0 ? "pe-3 sm:pe-8" : "px-3 sm:px-8 border-s"}
                style={i === 0 ? undefined : { borderColor: "color-mix(in srgb, var(--color-line) 45%, transparent)" }}
              >
                <MetricCounter metric={m} start={started} />
              </div>
            ))}
          </motion.div>
        </div>

        <Skyline />

        {/* Tagline over the water, aligned to the content's right edge. Hidden at lg, where the water strip is too short to hold it. */}
        <div className="absolute inset-x-0 bottom-0 z-10 pointer-events-none lg:hidden xl:block">
          <div className="max-w-7xl mx-auto px-6 pb-4 sm:pb-6 lg:pb-12 flex justify-center lg:justify-end">
            <motion.div
              className="text-center lg:text-end"
              style={{ textShadow: "0 1px 10px rgba(3,105,161,0.95), 0 0 2px rgba(3,105,161,0.8)" }}
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.8, delay: 1.6 }}
            >
              <div className="flex items-center justify-center lg:justify-end gap-3 mb-2">
                <span className="hidden lg:block h-px w-6" style={{ backgroundColor: "var(--color-line)" }} />
                <p className="text-[10px] sm:text-xs tracking-[0.2em] sm:tracking-[0.3em] font-cinzel" style={{ color: ACCENT }}>
                  UAE CORPORATE TAX &amp; REGULATORY ALIGNED
                </p>
              </div>
              <p className="text-[11px] sm:text-xs" style={{ color: "rgba(255,255,255,0.9)" }}>
                Committed to compliance excellence and international financial reporting standards.
              </p>
            </motion.div>
          </div>
        </div>
      </section>
    </MotionConfig>
  );
}
