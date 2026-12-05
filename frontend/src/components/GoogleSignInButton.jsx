import { useEffect, useRef, useState } from "react";

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim();

export default function GoogleSignInButton({ onCredential, onError, label = "continue_with" }) {
  const containerRef = useRef(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;
    let cancelled = false;

    const initGoogle = () => {
      if (cancelled || !window.google?.accounts?.id || !containerRef.current) return;
      try {
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: (response) => {
            if (response?.credential) {
              onCredential?.(response.credential);
            } else {
              onError?.("Google sign-in did not return a credential.");
            }
          },
        });
        containerRef.current.innerHTML = "";
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: "outline",
          size: "large",
          text: label,
          shape: "pill",
          width: 320,
        });
        setReady(true);
      } catch {
        onError?.("Could not initialize Google Sign-In.");
      }
    };

    if (window.google?.accounts?.id) {
      initGoogle();
    } else {
      const existing = document.getElementById("google-gsi-script");
      if (existing) {
        existing.addEventListener("load", initGoogle, { once: true });
      } else {
        const script = document.createElement("script");
        script.id = "google-gsi-script";
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        script.onload = initGoogle;
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [label]);

  if (!GOOGLE_CLIENT_ID) {
    return null;
  }

  return (
    <div style={{ marginTop: 14 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          marginBottom: 12,
          color: "var(--muted)",
          fontSize: "0.78rem",
        }}
      >
        <span style={{ flex: 1, height: 1, background: "var(--border)" }} />
        <span>or</span>
        <span style={{ flex: 1, height: 1, background: "var(--border)" }} />
      </div>
      <div
        ref={containerRef}
        style={{
          display: "flex",
          justifyContent: "center",
          minHeight: ready ? 44 : 0,
        }}
      />
    </div>
  );
}
