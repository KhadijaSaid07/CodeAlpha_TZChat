/**
 * Simple, clean TZChat chat-bubble logo in Royal Blue & Navy.
 */
export default function TZLogo({ size = 36, showText = false, subtitle = "", lightText = false }) {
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
          borderRadius: Math.round(size * 0.25),
        }}
      >
        <rect width="128" height="128" rx="30" fill="#1d4ed8" />
        <path
          d="M28 32h68c10 0 18 8 18 18v24c0 10-8 18-18 18H50l-18 12c-2 1.2-4.4-0.5-3.8-2.8l4-13.2C24.5 85 20 80 20 74V50c0-10 8-18 18-18z"
          fill="#ffffff"
        />
        <text
          x="65"
          y="75"
          textAnchor="middle"
          fill="#1e3a8a"
          fontFamily="system-ui, -apple-system, sans-serif"
          fontSize="42"
          fontWeight="800"
          letterSpacing="-1"
        >
          TZ
        </text>
        <circle cx="102" cy="30" r="10" fill="#38bdf8" stroke="#1d4ed8" strokeWidth="4" />
      </svg>

      {showText && (
        <span style={{ display: "flex", flexDirection: "column", lineHeight: 1.1 }}>
          <span
            style={{
              fontWeight: 800,
              fontSize: size >= 40 ? "1.32rem" : "1.12rem",
              letterSpacing: "-0.02em",
              color: lightText ? "#ffffff" : "var(--text)",
            }}
          >
            TZ<span style={{ color: lightText ? "#60a5fa" : "var(--primary)" }}>Chat</span>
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
