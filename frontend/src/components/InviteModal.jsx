import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

export default function InviteModal({ open, onClose, initialContact = "" }) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [contact, setContact] = useState(initialContact);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && initialContact) {
      setContact(initialContact);
    }
  }, [open, initialContact]);

  if (!open) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://tzchat-theta.vercel.app";
  const inviteLink = user?.username
    ? `${origin}/register?ref=${encodeURIComponent(user.username)}`
    : `${origin}/register`;
  const inviteText = `Hey! Join me on TZChat to chat, share posts, and make audio/video calls. Sign up using my invite link: ${inviteLink}`;

  const cleanDigits = (contact || "").replace(/[^0-9]/g, "");
  const isEmail = (contact || "").includes("@");

  async function handleCopy(text, label = "Invite link copied!") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      showToast(label);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("Please copy the link manually from the box.", "error");
    }
  }

  async function handleNativeShare() {
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Join me on TZChat",
          text: `Join me on TZChat! Sign up with my invite link:`,
          url: inviteLink,
        });
        return;
      } catch {
        // User cancelled or share failed; fall through to copy
      }
    }
    handleCopy(inviteText, "Invite message copied!");
  }

  const whatsappUrl = cleanDigits
    ? `https://wa.me/${cleanDigits}?text=${encodeURIComponent(inviteText)}`
    : `https://wa.me/?text=${encodeURIComponent(inviteText)}`;
  const smsUrl = cleanDigits
    ? `sms:${cleanDigits}?body=${encodeURIComponent(inviteText)}`
    : `sms:?body=${encodeURIComponent(inviteText)}`;
  const mailUrl = `mailto:${isEmail ? encodeURIComponent(contact.trim()) : ""}?subject=${encodeURIComponent(
    "You are invited to join TZChat!"
  )}&body=${encodeURIComponent(inviteText)}`;

  return (
    <div className="modal-backdrop" onClick={onClose} style={{ zIndex: 130 }}>
      <div
        className="card"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(460px, 94vw)",
          padding: 20,
          display: "grid",
          gap: 14,
          background: "var(--card)",
          color: "var(--text)",
          border: "1px solid var(--border)",
          boxShadow: "var(--shadow-lg)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0, fontSize: "1.1rem" }}>🤝 Invite Someone to TZChat</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--muted)" }}>
          Share your personal invite link so friends and family can join TZChat and connect with you right away.
        </p>

        <div style={{ display: "grid", gap: 6 }}>
          <label style={{ fontSize: "0.8rem", fontWeight: 600 }}>Your Personal Invite Link</label>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              className="input"
              readOnly
              value={inviteLink}
              onFocus={(e) => e.target.select()}
              style={{ fontSize: "0.84rem" }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => handleCopy(inviteLink)}
              style={{ whiteSpace: "nowrap" }}
            >
              {copied ? "✓ Copied" : "📋 Copy"}
            </button>
          </div>
        </div>

        <div style={{ display: "grid", gap: 6 }}>
          <label style={{ fontSize: "0.8rem", fontWeight: 600 }}>
            Friend&apos;s Phone or Email (optional)
          </label>
          <input
            className="input"
            placeholder="e.g. +255712345678 or friend@example.com"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
          />
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleNativeShare}>
            📤 Share Invite
          </button>
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noreferrer"
            className="btn btn-outline btn-sm"
          >
            💬 WhatsApp
          </a>
          <a href={smsUrl} className="btn btn-outline btn-sm">
            📱 SMS
          </a>
          <a href={mailUrl} className="btn btn-outline btn-sm">
            ✉️ Email
          </a>
        </div>
      </div>
    </div>
  );
}
