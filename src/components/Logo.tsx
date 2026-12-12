import type { SVGProps } from "react";

const NAVY = "#1B2A4E";
const BLUE = "#2B6BE6";

type MarkProps = SVGProps<SVGSVGElement> & {
  /** Gradient ids are document-global, so every instance on a page needs its own prefix. */
  idPrefix: string;
};

/** The two-cube Crest Line mark with its orbit ring. */
export function LogoMark({ idPrefix, ...props }: MarkProps) {
  const id = (name: string) => `${idPrefix}-${name}`;
  const url = (name: string) => `url(#${id(name)})`;

  return (
    <svg viewBox="0 0 120 100" fill="none" aria-hidden="true" {...props}>
      <defs>
        <linearGradient id={id("dk-front")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3552E0" />
          <stop offset="1" stopColor="#1C2C96" />
        </linearGradient>
        <linearGradient id={id("dk-top")} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#4C69EC" />
          <stop offset="1" stopColor="#6B86F5" />
        </linearGradient>
        <linearGradient id={id("dk-side")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1F2F94" />
          <stop offset="1" stopColor="#131E66" />
        </linearGradient>
        <linearGradient id={id("lt-front")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F4F8FF" />
          <stop offset="1" stopColor="#C6D8F7" />
        </linearGradient>
        <linearGradient id={id("lt-top")} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#E3EDFC" />
        </linearGradient>
        <linearGradient id={id("lt-side")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#C2D5F5" />
          <stop offset="1" stopColor="#9FB9EA" />
        </linearGradient>
        <linearGradient id={id("ring")} gradientUnits="userSpaceOnUse" x1="4" y1="0" x2="120" y2="0">
          <stop offset="0" stopColor="#3B82F6" stopOpacity="0" />
          <stop offset="0.25" stopColor="#3B82F6" stopOpacity="0.85" />
          <stop offset="0.7" stopColor="#60B4F8" stopOpacity="0.9" />
          <stop offset="1" stopColor="#A5DBFB" stopOpacity="0.15" />
        </linearGradient>
        <radialGradient id={id("glow")}>
          <stop offset="0" stopColor="#6EA8F5" stopOpacity="0.5" />
          <stop offset="1" stopColor="#6EA8F5" stopOpacity="0" />
        </radialGradient>
        <clipPath id={id("ring-front")}>
          <rect x="-10" y="56" width="140" height="40" />
        </clipPath>
      </defs>

      <ellipse cx="48" cy="90" rx="30" ry="6" fill={url("glow")} />

      {/* Back half of the orbit, behind the cubes */}
      <g transform="rotate(-14 62 56)">
        <ellipse cx="62" cy="56" rx="57" ry="16" stroke={url("ring")} strokeWidth="1.5" />
      </g>

      <polyline points="30,48 30,31 54,31" stroke="#23338F" strokeWidth="1.3" strokeLinejoin="round" />

      {/* Dark cube (back) */}
      <rect x="54" y="20" width="34" height="34" fill={url("dk-front")} />
      <polygon points="54,20 70,8 104,8 88,20" fill={url("dk-top")} />
      <polygon points="88,20 104,8 104,42 88,54" fill={url("dk-side")} />

      {/* Light cube (front) */}
      <g opacity="0.96" stroke="#FFFFFF" strokeOpacity="0.7" strokeWidth="0.6">
        <rect x="28" y="48" width="36" height="36" fill={url("lt-front")} />
        <polygon points="28,48 44,36 80,36 64,48" fill={url("lt-top")} />
        <polygon points="64,48 80,36 80,72 64,84" fill={url("lt-side")} />
      </g>

      {/* Front half of the orbit, over the cubes */}
      <g transform="rotate(-14 62 56)">
        <ellipse cx="62" cy="56" rx="57" ry="16" stroke={url("ring")} strokeWidth="1.5" clipPath={url("ring-front")} />
      </g>
    </svg>
  );
}

/** Full lockup: mark + "CREST LINE" wordmark + tagline. Use variant="dark" on dark backgrounds. */
export default function Logo({ variant, idPrefix }: { variant: "light" | "dark"; idPrefix: string }) {
  const onDark = variant === "dark";
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark idPrefix={idPrefix} className="h-11 w-auto shrink-0" />
      <span className="flex flex-col text-left leading-none" style={{ fontFamily: "var(--font-inter)" }}>
        <span className="text-[20px] font-extrabold tracking-tight transition-colors">
          <span style={{ color: onDark ? "#FFFFFF" : NAVY }}>CREST</span>
          <span style={{ color: onDark ? "#38BDF8" : BLUE }}> LINE</span>
        </span>
        <span
          className="text-[11px] mt-1 whitespace-nowrap transition-colors"
          style={{ color: onDark ? "rgba(247,249,252,0.72)" : NAVY }}
        >
          Finance &amp; Tax Consultants LLC
        </span>
      </span>
    </span>
  );
}
