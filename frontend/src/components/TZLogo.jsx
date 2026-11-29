import { useId } from "react";

/**
 * Signature TZChat layered chat-bubble emblem with luminous gradient and live signal accent.
 */
export default function TZLogo({ size = 36, showText = false, subtitle = "", lightText = false }) {
  const uid = useId().replace(/:/g, "");

  return (
    <span className="tz-logo-wrap">
      <svg
        width={size}
        height={size}
        viewBox="0 0 128 128"
        aria-hidden="true"
        style={{
          display: "block",
          flexShrink: 0,
          borderRadius: Math.round(size * 0.27),
          boxShadow: "0 4px 14px rgba(109, 40, 217, 0.35)",
        }}
      >
        <defs>
          <linearGradient id={`bg-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#1e1b4b" />
            <stop offset="45%" stopColor="#6d28d9" />
            <stop offset="100%" stopColor="#ec4899" />
          </linearGradient>
          <radialGradient id={`glow-${uid}`} cx="0.22" cy="0.18" r="0.72">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.52" />
            <stop offset="60%" stopColor="#38bdf8" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`txt-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#4338ca" />
            <stop offset="55%" stopColor="#7c3aed" />
            <stop offset="100%" stopColor="#db2777" />
          </linearGradient>
          <linearGradient id={`dot-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#34d399" />
            <stop offset="100%" stopColor="#06b6d4" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="124" height="124" rx="34" fill={`url(#bg-${uid})`} />
        <rect x="2" y="2" width="124" height="124" rx="34" fill={`url(#glow-${uid})`} />
        <rect x="4" y="4" width="120" height="120" rx="32" fill="none" stroke="rgba(255,255,255,0.26)" strokeWidth="2.5" />
        <path
          d="M52 24h42c10 0 18 8 18 18v22c0 10-8 18-18 18h-4l7 11c1 1.5-0.4 3.4-2.1 2.7L78 88H52c-10 0-18-8-18-18V42c0-10 8-18 18-18z"
          fill="rgba(255,255,255,0.2)"
          stroke="rgba(255,255,255,0.32)"
          strokeWidth="1.5"
        />
        <path
          d="M32 34h52c11 0 20 9 20 20v20c0 11-9 20-20 20H46l-18 11c-2.2 1.3-4.8-0.7-4.1-3.1l4.4-13.5C21.8 84.6 18 79.7 18 74V54c0-11 9-20 20-20z"
          fill="#ffffff"
        />
        <path
          d="M32 50h26v7.5H49V78h-8.5V57.5H32V50zm30 0h26v6.8L72.8 70.6H88V78H61v-6.8L76.3 57.4H62V50z"
          fill={`url(#txt-${uid})`}
        />
        <circle cx="99" cy="36" r="10" fill={`url(#dot-${uid})`} stroke="#ffffff" strokeWidth="3" />
      </svg>

      {showText && (
        <span style={{ display: "flex", flexDirection: "column", lineHeight: 1.1 }}>
          <span
            style={{
              fontWeight: 800,
              fontSize: size >= 40 ? "1.35rem" : "1.15rem",
              letterSpacing: "-0.03em",
              color: lightText ? "#ffffff" : "var(--text)",
            }}
          >
            TZ<span style={{ color: lightText ? "#f0abfc" : "var(--primary)" }}>Chat</span>
          </span>
          {subtitle && (
            <span
              style={{
                fontSize: "0.7rem",
                color: lightText ? "rgba(255,255,255,0.75)" : "var(--muted)",
                fontWeight: 600,
              }}
            >
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
