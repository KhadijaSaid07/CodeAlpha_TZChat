import { useState } from "react";

export const CHAT_WALLPAPERS = [
  { id: "default", label: "Default", style: {} },
  {
    id: "aurora",
    label: "Aurora",
    style: { background: "linear-gradient(135deg, #e0e7ff 0%, #f3e8ff 50%, #fce7f3 100%)" },
  },
  {
    id: "zanzibar",
    label: "Zanzibar Ocean",
    style: { background: "linear-gradient(155deg, #cffafe 0%, #dbeafe 55%, #e0e7ff 100%)" },
  },
  {
    id: "sunset",
    label: "Sunset Glow",
    style: { background: "linear-gradient(145deg, #ffedd5 0%, #fce7f3 55%, #ede9fe 100%)" },
  },
  {
    id: "mint",
    label: "Forest Mist",
    style: { background: "linear-gradient(150deg, #dcfce7 0%, #ccfbf1 55%, #e0f2fe 100%)" },
  },
  {
    id: "sand",
    label: "Golden Sand",
    style: { background: "linear-gradient(145deg, #fef3c7 0%, #fde68a 45%, #ffedd5 100%)" },
  },
  {
    id: "dots",
    label: "Soft Dots",
    style: {
      backgroundColor: "#f3f1ff",
      backgroundImage: "radial-gradient(rgba(79, 70, 229, 0.16) 1.5px, transparent 1.5px)",
      backgroundSize: "18px 18px",
    },
  },
  {
    id: "grid",
    label: "Minimal Grid",
    style: {
      backgroundColor: "#f8fafc",
      backgroundImage:
        "linear-gradient(rgba(99, 102, 241, 0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(99, 102, 241, 0.08) 1px, transparent 1px)",
      backgroundSize: "24px 24px",
    },
  },
  {
    id: "midnight",
    label: "Midnight Galaxy",
    style: { background: "linear-gradient(160deg, #0f172a 0%, #1e1b4b 55%, #312e81 100%)" },
  },
  {
    id: "neon_dusk",
    label: "Neon Dusk",
    style: { background: "linear-gradient(155deg, #171236 0%, #3b1d7a 55%, #831843 100%)" },
  },
  {
    id: "deep_teal",
    label: "Deep Teal",
    style: { background: "linear-gradient(155deg, #042f2e 0%, #115e59 55%, #0f172a 100%)" },
  },
  {
    id: "starlight",
    label: "Starlight Dark",
    style: {
      backgroundColor: "#0e0c1f",
      backgroundImage: "radial-gradient(rgba(196, 181, 253, 0.22) 1.5px, transparent 1.5px)",
      backgroundSize: "22px 22px",
    },
  },
];

const GLOBAL_KEY = "tzchat_wallpaper_global";
const perChatKey = (convId) => `tzchat_wallpaper_chat_${convId}`;

export function loadChatWallpaper(convId) {
  try {
    const specific = localStorage.getItem(perChatKey(convId));
    if (specific) return JSON.parse(specific);
    const globalWp = localStorage.getItem(GLOBAL_KEY);
    if (globalWp) return JSON.parse(globalWp);
  } catch {
    // Ignore storage errors
  }
  return { id: "default", customImage: "" };
}

export function getWallpaperStyle(wp) {
  if (!wp) return {};
  if (wp.customImage) {
    return {
      backgroundImage: `linear-gradient(rgba(15, 13, 40, 0.18), rgba(15, 13, 40, 0.18)), url(${wp.customImage})`,
      backgroundSize: "cover",
      backgroundPosition: "center",
    };
  }
  const preset = CHAT_WALLPAPERS.find((p) => p.id === wp.id);
  return preset ? preset.style : {};
}

function resizeWallpaperImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      const maxDim = 1200;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Canvas unavailable"));
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", 0.76));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error("Could not read image"));
    };
    img.src = objUrl;
  });
}

export default function ChatWallpaperModal({ conversationId, currentWallpaper, onApply, onClose }) {
  const [applyAll, setApplyAll] = useState(false);
  const [uploadError, setUploadError] = useState("");

  function commitWallpaper(wp) {
    try {
      if (applyAll) {
        localStorage.setItem(GLOBAL_KEY, JSON.stringify(wp));
        localStorage.removeItem(perChatKey(conversationId));
      } else {
        localStorage.setItem(perChatKey(conversationId), JSON.stringify(wp));
      }
      onApply(wp);
      onClose();
    } catch {
      setUploadError("Image is too large for browser storage. Please pick a smaller image.");
    }
  }

  async function handleCustomFile(e) {
    setUploadError("");
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeWallpaperImage(file);
      commitWallpaper({ id: "custom", customImage: dataUrl });
    } catch (err) {
      setUploadError(err.message || "Could not load wallpaper image.");
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 460, padding: 16, display: "grid", gap: 12 }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong style={{ fontSize: "1rem" }}>🎨 Chat Background &amp; Wallpaper</strong>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>

        {uploadError && <div className="alert alert-error">{uploadError}</div>}

        <label className="btn btn-primary btn-sm" style={{ borderRadius: 999, cursor: "pointer", textAlign: "center" }}>
          🖼️ Upload Your Own Background Image
          <input type="file" accept="image/*" hidden onChange={handleCustomFile} />
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.82rem", color: "var(--muted)" }}>
          <input
            type="checkbox"
            checked={applyAll}
            onChange={(e) => setApplyAll(e.target.checked)}
          />
          Apply selected background to all my chats
        </label>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: 8,
            maxHeight: 280,
            overflowY: "auto",
            paddingRight: 2,
          }}
        >
          {CHAT_WALLPAPERS.map((wp) => {
            const active = !currentWallpaper?.customImage && currentWallpaper?.id === wp.id;
            return (
              <button
                key={wp.id}
                type="button"
                onClick={() => commitWallpaper({ id: wp.id, customImage: "" })}
                style={{
                  border: active ? "2px solid var(--primary)" : "1px solid var(--border)",
                  borderRadius: 12,
                  height: 68,
                  padding: 6,
                  display: "flex",
                  alignItems: "flex-end",
                  justifyContent: "center",
                  cursor: "pointer",
                  background: "var(--bg)",
                  ...wp.style,
                }}
              >
                <span
                  style={{
                    fontSize: "0.68rem",
                    fontWeight: 700,
                    padding: "2px 7px",
                    borderRadius: 999,
                    background: "rgba(15, 13, 40, 0.72)",
                    color: "#fff",
                  }}
                >
                  {wp.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
