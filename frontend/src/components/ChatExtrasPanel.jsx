import { useEffect, useState } from "react";
import { apiRequest } from "../api/client";
import UserAvatar from "./UserAvatar";

export const QUICK_REACTIONS = [
  "❤️", "😂", "👍", "😮", "😢", "🙏", "🔥", "😍", "🥰", "👏", "🎉", "💯",
  "🤝", "😎", "🤔", "😭", "😡", "👎", "✨", "🚀", "💪", "🫡", "🥳", "🤗",
];

const EMOJI_CATEGORIES = {
  Smileys: [
    "😀", "😃", "😄", "😁", "😆", "😅", "😂", "🤣", "😊", "😇", "🙂", "😉",
    "😍", "🥰", "😘", "😋", "😎", "🤩", "🥳", "🤗", "🤔", "🤨", "😐", "🙄",
    "😮", "😲", "😳", "🥺", "😢", "😭", "😤", "😡", "🤯", "😴", "🤒", "🤠",
  ],
  "Hands & Hearts": [
    "❤️", "🩷", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "💔", "❤️‍🔥", "💕",
    "👍", "👎", "👏", "🙌", "🤝", "🙏", "✌️", "🤞", "🤟", "👌", "🫶", "💪",
    "👋", "🤚", "✋", "🫡", "✍️", "💅", "🫂", "👀",
  ],
  Celebration: [
    "🎉", "🎊", "🎈", "🎁", "🏆", "🥇", "⭐", "🌟", "✨", "🔥", "💯", "✅",
    "🚀", "🎶", "🎵", "💐", "🌹", "🌻", "🎂", "🍰", "☕", "🍕", "🌍", "☀️",
  ],
  Objects: [
    "📱", "💻", "📷", "🎬", "🎤", "🎧", "📄", "📎", "📌", "🔔", "🔒", "🔑",
    "💡", "📚", "✏️", "📅", "⏰", "✈️", "🚗", "🏠", "💼", "💰", "🧭", "⚡",
  ],
};

const STICKERS = [
  { id: "salam", emoji: "👋", label: "Salam!", bg: "linear-gradient(135deg, #4f46e5, #7c3aed)" },
  { id: "habari", emoji: "🌍", label: "Habari!", bg: "linear-gradient(135deg, #0284c7, #4f46e5)" },
  { id: "asante", emoji: "🙏", label: "Asante Sana!", bg: "linear-gradient(135deg, #0d9488, #14b8a6)" },
  { id: "karibu", emoji: "🤗", label: "Karibu!", bg: "linear-gradient(135deg, #16a34a, #0d9488)" },
  { id: "great", emoji: "🎉", label: "Great Job!", bg: "linear-gradient(135deg, #ec4899, #f43f5e)" },
  { id: "haha", emoji: "😂", label: "Haha LOL!", bg: "linear-gradient(135deg, #f59e0b, #ea580c)" },
  { id: "love", emoji: "❤️", label: "Love It!", bg: "linear-gradient(135deg, #db2777, #9333ea)" },
  { id: "ok", emoji: "💯", label: "100% Agreed", bg: "linear-gradient(135deg, #2563eb, #4f46e5)" },
  { id: "omw", emoji: "🚀", label: "On My Way!", bg: "linear-gradient(135deg, #7c3aed, #ec4899)" },
  { id: "fire", emoji: "🔥", label: "Awesome!", bg: "linear-gradient(135deg, #ea580c, #e11d48)" },
  { id: "clap", emoji: "👏", label: "Bravo!", bg: "linear-gradient(135deg, #6366f1, #ec4899)" },
  { id: "coffee", emoji: "☕", label: "Coffee Time", bg: "linear-gradient(135deg, #92400e, #d97706)" },
  { id: "think", emoji: "🤔", label: "Hmm...", bg: "linear-gradient(135deg, #475569, #334155)" },
  { id: "strong", emoji: "💪", label: "Stay Strong", bg: "linear-gradient(135deg, #0f766e, #2563eb)" },
  { id: "party", emoji: "🥳", label: "Let's Celebrate", bg: "linear-gradient(135deg, #9333ea, #f43f5e)" },
  { id: "goodnight", emoji: "🌙", label: "Good Night", bg: "linear-gradient(135deg, #1e1b4b, #4338ca)" },
];

const ANIMATED_GIFS = [
  { id: "gif-party", emoji: "🥳", label: "PARTY TIME", sub: "GIF", bg: "linear-gradient(135deg, #7c3aed, #ec4899)", anim: "bounce" },
  { id: "gif-lol", emoji: "🤣", label: "CAN'T STOP LAUGHING", sub: "GIF", bg: "linear-gradient(135deg, #f59e0b, #ef4444)", anim: "wiggle" },
  { id: "gif-love", emoji: "❤️‍🔥", label: "SENDING LOVE", sub: "GIF", bg: "linear-gradient(135deg, #e11d48, #9333ea)", anim: "pulse" },
  { id: "gif-clap", emoji: "👏", label: "APPLAUSE!", sub: "GIF", bg: "linear-gradient(135deg, #2563eb, #06b6d4)", anim: "bounce" },
  { id: "gif-mindblown", emoji: "🤯", label: "MIND BLOWN", sub: "GIF", bg: "linear-gradient(135deg, #9333ea, #4f46e5)", anim: "pulse" },
  { id: "gif-rocket", emoji: "🚀", label: "LET'S GO!", sub: "GIF", bg: "linear-gradient(135deg, #0d9488, #2563eb)", anim: "bounce" },
  { id: "gif-wave", emoji: "👋", label: "HEY THERE!", sub: "GIF", bg: "linear-gradient(135deg, #4f46e5, #ec4899)", anim: "wiggle" },
  { id: "gif-fire", emoji: "🔥", label: "ON FIRE!", sub: "GIF", bg: "linear-gradient(135deg, #ea580c, #db2777)", anim: "pulse" },
  { id: "gif-thumbs", emoji: "👍", label: "APPROVED!", sub: "GIF", bg: "linear-gradient(135deg, #059669, #0d9488)", anim: "bounce" },
  { id: "gif-dance", emoji: "💃", label: "HAPPY DANCE", sub: "GIF", bg: "linear-gradient(135deg, #db2777, #f59e0b)", anim: "wiggle" },
  { id: "gif-star", emoji: "🌟", label: "SUPERSTAR", sub: "GIF", bg: "linear-gradient(135deg, #eab308, #f97316)", anim: "pulse" },
  { id: "gif-thanks", emoji: "🙏", label: "THANK YOU!", sub: "GIF", bg: "linear-gradient(135deg, #4338ca, #0d9488)", anim: "bounce" },
];

export default function ChatExtrasPanel({
  initialTab = "emoji",
  onPickEmoji,
  onSendSticker,
  onSendContact,
  onClose,
}) {
  const [tab, setTab] = useState(initialTab); // emoji | stickers | gifs | contact
  const [emojiCat, setEmojiCat] = useState("Smileys");
  const [gifFilter, setGifFilter] = useState("");
  const [contactQuery, setContactQuery] = useState("");
  const [users, setUsers] = useState([]);
  const [customName, setCustomName] = useState("");
  const [customPhone, setCustomPhone] = useState("");
  const [includePhone, setIncludePhone] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (tab !== "contact") return;
    let active = true;
    const t = setTimeout(async () => {
      try {
        const q = contactQuery.trim();
        const data = await apiRequest(`/api/explore/users/${q ? `?q=${encodeURIComponent(q)}` : ""}`);
        if (active) setUsers((data || []).slice(0, 8));
      } catch {
        if (active) setUsers([]);
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [tab, contactQuery]);

  function handleSendCustomContact(e) {
    e.preventDefault();
    if (!customName.trim()) return;
    onSendContact({
      name: customName.trim(),
      phone: includePhone ? customPhone.trim() : "",
      username: "",
      profile_picture_url: "",
    });
    setCustomName("");
    setCustomPhone("");
    setIncludePhone(false);
    onClose();
  }

  const filteredGifs = ANIMATED_GIFS.filter(
    (g) => !gifFilter.trim() || g.label.toLowerCase().includes(gifFilter.trim().toLowerCase())
  );

  return (
    <div
      style={{
        background: "#ffffff",
        borderTop: "1px solid var(--border)",
        padding: "10px 12px",
        display: "grid",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
          {[
            { id: "emoji", label: "😊 Emojis" },
            { id: "stickers", label: "🎨 Stickers" },
            { id: "gifs", label: "🎞️ GIFs" },
            { id: "contact", label: "👤 Contact" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`btn btn-sm ${tab === t.id ? "btn-primary" : "btn-outline"}`}
              style={{ borderRadius: 999, padding: "4px 11px", fontSize: "0.76rem", flexShrink: 0 }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{ background: "none", border: "none", color: "var(--muted)", fontWeight: 700, cursor: "pointer", flexShrink: 0 }}
        >
          ✕
        </button>
      </div>

      {tab === "emoji" && (
        <div style={{ display: "grid", gap: 8 }}>
          <div style={{ display: "flex", gap: 6, overflowX: "auto" }}>
            {Object.keys(EMOJI_CATEGORIES).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setEmojiCat(cat)}
                style={{
                  border: "none",
                  borderRadius: 999,
                  padding: "3px 10px",
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  flexShrink: 0,
                  background: emojiCat === cat ? "var(--primary-light)" : "#f4f3fb",
                  color: emojiCat === cat ? "var(--primary)" : "var(--muted)",
                }}
              >
                {cat}
              </button>
            ))}
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(36px, 1fr))",
              gap: 4,
              maxHeight: 165,
              overflowY: "auto",
            }}
          >
            {(EMOJI_CATEGORIES[emojiCat] || []).map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => onPickEmoji(em)}
                style={{
                  border: "none",
                  background: "transparent",
                  fontSize: "1.35rem",
                  padding: "4px",
                  borderRadius: 8,
                  cursor: "pointer",
                }}
              >
                {em}
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === "stickers" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(105px, 1fr))",
            gap: 8,
            maxHeight: 205,
            overflowY: "auto",
          }}
        >
          {STICKERS.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                onSendSticker(st);
                onClose();
              }}
              style={{
                border: "none",
                borderRadius: 14,
                padding: "10px 8px",
                background: st.bg,
                color: "#fff",
                display: "grid",
                placeItems: "center",
                gap: 4,
                cursor: "pointer",
                boxShadow: "0 4px 10px rgba(79, 70, 229, 0.18)",
              }}
            >
              <span style={{ fontSize: "1.8rem", lineHeight: 1 }}>{st.emoji}</span>
              <span style={{ fontSize: "0.72rem", fontWeight: 700 }}>{st.label}</span>
            </button>
          ))}
        </div>
      )}

      {tab === "gifs" && (
        <div style={{ display: "grid", gap: 8 }}>
          <input
            className="input"
            type="search"
            placeholder="Filter GIFs (e.g. party, love, clap, hey)..."
            value={gifFilter}
            onChange={(e) => setGifFilter(e.target.value)}
            style={{ padding: "6px 10px", fontSize: "0.8rem" }}
          />
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))",
              gap: 8,
              maxHeight: 185,
              overflowY: "auto",
            }}
          >
            {filteredGifs.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => {
                  onSendSticker({ ...g, is_gif: true });
                  onClose();
                }}
                style={{
                  border: "none",
                  borderRadius: 14,
                  padding: "10px 8px",
                  background: g.bg,
                  color: "#fff",
                  display: "grid",
                  placeItems: "center",
                  gap: 4,
                  cursor: "pointer",
                  position: "relative",
                  overflow: "hidden",
                }}
              >
                <span
                  style={{
                    position: "absolute",
                    top: 6,
                    right: 6,
                    fontSize: "0.6rem",
                    fontWeight: 800,
                    background: "rgba(0,0,0,0.32)",
                    padding: "1px 5px",
                    borderRadius: 6,
                  }}
                >
                  GIF
                </span>
                <span className={`tz-gif-anim-${g.anim}`} style={{ fontSize: "2rem", lineHeight: 1 }}>
                  {g.emoji}
                </span>
                <span style={{ fontSize: "0.68rem", fontWeight: 800, letterSpacing: "0.03em" }}>{g.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === "contact" && (
        <div style={{ display: "grid", gap: 10, maxHeight: 240, overflowY: "auto" }}>
          <input
            className="input"
            type="search"
            placeholder="Search TZChat users to share..."
            value={contactQuery}
            onChange={(e) => setContactQuery(e.target.value)}
            style={{ padding: "7px 10px", fontSize: "0.84rem" }}
          />
          {users.length > 0 && (
            <div style={{ display: "grid", gap: 6 }}>
              {users.map((u) => (
                <div
                  key={u.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "6px 8px",
                    borderRadius: 10,
                    background: "#f8f7fe",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <UserAvatar src={u.profile_picture_url} name={u.full_name} size={30} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: "0.82rem" }}>{u.full_name}</div>
                      <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>@{u.username}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ borderRadius: 999, fontSize: "0.74rem", padding: "4px 10px" }}
                    onClick={() => {
                      onSendContact({
                        name: u.full_name,
                        username: u.username,
                        phone: "",
                        profile_picture_url: u.profile_picture_url || "",
                      });
                      onClose();
                    }}
                  >
                    Share
                  </button>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={handleSendCustomContact}
            style={{
              display: "grid",
              gap: 6,
              borderTop: "1px solid var(--border)",
              paddingTop: 8,
            }}
          >
            <strong style={{ fontSize: "0.8rem" }}>Or share a custom contact card</strong>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input
                className="input"
                type="text"
                placeholder="Contact Name"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                required
                style={{ flex: "1 1 130px", padding: "6px 10px", fontSize: "0.82rem" }}
              />
              {includePhone && (
                <input
                  className="input"
                  type="tel"
                  placeholder="Phone (e.g. +255...)"
                  value={customPhone}
                  onChange={(e) => setCustomPhone(e.target.value)}
                  style={{ flex: "1 1 130px", padding: "6px 10px", fontSize: "0.82rem" }}
                />
              )}
              <button type="submit" className="btn btn-primary btn-sm">
                Send Card
              </button>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.75rem", color: "var(--muted)" }}>
              <input
                type="checkbox"
                checked={includePhone}
                onChange={(e) => setIncludePhone(e.target.checked)}
              />
              Include phone number (shared only with your consent)
            </label>
          </form>
        </div>
      )}
    </div>
  );
}
