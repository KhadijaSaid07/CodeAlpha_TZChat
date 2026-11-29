import { useEffect, useState } from "react";
import { apiRequest } from "../api/client";
import { useToast } from "../context/ToastContext";
import { requestOsNotificationPermission, saveNotifPrefs } from "../utils/pushNotifications";

const TYPE_META = {
  like: { icon: "❤️", bg: "linear-gradient(135deg, #f43f5e, #ec4899)" },
  comment: { icon: "💬", bg: "linear-gradient(135deg, #f59e0b, #ea580c)" },
  follow: { icon: "👤", bg: "linear-gradient(135deg, #0d9488, #14b8a6)" },
  friend_request: { icon: "🤝", bg: "linear-gradient(135deg, #2563eb, #4f46e5)" },
  friend_accept: { icon: "✅", bg: "linear-gradient(135deg, #16a34a, #0d9488)" },
  message: { icon: "✉️", bg: "linear-gradient(135deg, #4f46e5, #9333ea)" },
  message_request: { icon: "📩", bg: "linear-gradient(135deg, #7c3aed, #ec4899)" },
  group_invite: { icon: "👥", bg: "linear-gradient(135deg, #6366f1, #06b6d4)" },
  group_update: { icon: "🔔", bg: "linear-gradient(135deg, #9333ea, #6366f1)" },
};

function formatRelativeTime(iso) {
  if (!iso) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 172800) return "Yesterday";
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function NotificationsPage() {
  const { showToast, askConfirm } = useToast();
  const [items, setItems] = useState([]);
  const [filter, setFilter] = useState("all"); // all | unread
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [canRequestPush, setCanRequestPush] = useState(
    typeof window !== "undefined" && "Notification" in window && Notification.permission === "default"
  );

  async function loadNotifications() {
    setLoading(true);
    try {
      const data = await apiRequest("/api/notifications/");
      setItems(data.results || []);
      setSelectedIds([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadNotifications();
  }, []);

  function toggleSelect(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function markRead(id) {
    try {
      await apiRequest(`/api/notifications/${id}/read/`, { method: "POST" });
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
      window.dispatchEvent(new Event("user-notif-updated"));
    } catch (err) {
      setError(err.message);
    }
  }

  async function markAllRead() {
    try {
      await apiRequest("/api/notifications/read-all/", { method: "POST" });
      setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
      window.dispatchEvent(new Event("user-notif-updated"));
      showToast("All notifications marked as read.");
    } catch (err) {
      setError(err.message);
    }
  }

  async function clearOne(id) {
    try {
      await apiRequest(`/api/notifications/${id}/`, { method: "DELETE" });
      setItems((prev) => prev.filter((n) => n.id !== id));
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      window.dispatchEvent(new Event("user-notif-updated"));
    } catch (err) {
      setError(err.message);
    }
  }

  async function clearSelected() {
    if (selectedIds.length === 0) return;
    try {
      await apiRequest("/api/notifications/clear/", {
        method: "POST",
        body: JSON.stringify({ ids: selectedIds }),
      });
      const removed = new Set(selectedIds);
      setItems((prev) => prev.filter((n) => !removed.has(n.id)));
      setSelectedIds([]);
      setSelectMode(false);
      window.dispatchEvent(new Event("user-notif-updated"));
      showToast(`Cleared ${removed.size} notification${removed.size > 1 ? "s" : ""}.`);
    } catch (err) {
      setError(err.message);
    }
  }

  async function clearAll() {
    const ok = await askConfirm("Clear all notifications?");
    if (!ok) return;
    try {
      await apiRequest("/api/notifications/clear/", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setItems([]);
      setSelectedIds([]);
      setSelectMode(false);
      window.dispatchEvent(new Event("user-notif-updated"));
      showToast("All notifications cleared.");
    } catch (err) {
      setError(err.message);
    }
  }

  const unreadCount = items.filter((n) => !n.is_read).length;
  const visibleItems = filter === "unread" ? items.filter((n) => !n.is_read) : items;

  return (
    <div style={{ maxWidth: 760, width: "100%", margin: "0 auto", display: "grid", gap: 14 }}>
      {/* Clean Header Card */}
      <div className="card" style={{ display: "grid", gap: 12, borderRadius: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h2 style={{ margin: 0 }}>Notifications</h2>
            {unreadCount > 0 && (
              <span
                style={{
                  background: "var(--brand-gradient)",
                  color: "#fff",
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  padding: "2px 9px",
                  borderRadius: 999,
                }}
              >
                {unreadCount} new
              </span>
            )}
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {canRequestPush && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ borderRadius: 999, fontSize: "0.76rem" }}
                onClick={async () => {
                  const perm = await requestOsNotificationPermission();
                  setCanRequestPush(false);
                  if (perm === "granted") {
                    saveNotifPrefs({ osPushEnabled: true });
                    showToast("Phone & browser notifications enabled!");
                  }
                }}
              >
                🔔 Enable Alerts
              </button>
            )}
            {items.length > 0 && (
              <>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ borderRadius: 999, fontSize: "0.78rem" }}
                    onClick={markAllRead}
                  >
                    Mark all read
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ borderRadius: 999, fontSize: "0.78rem" }}
                  onClick={() => {
                    setSelectMode((v) => !v);
                    setSelectedIds([]);
                  }}
                >
                  {selectMode ? "Done" : "Select"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ color: "var(--danger)", fontSize: "0.78rem" }}
                  onClick={clearAll}
                >
                  Clear all
                </button>
              </>
            )}
          </div>
        </div>

        {/* Minimal Filter Pills */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className={`filter-pill ${filter === "all" ? "active" : ""}`}
              style={{ padding: "5px 14px", fontSize: "0.8rem" }}
              onClick={() => setFilter("all")}
            >
              All
            </button>
            <button
              type="button"
              className={`filter-pill ${filter === "unread" ? "active" : ""}`}
              style={{ padding: "5px 14px", fontSize: "0.8rem" }}
              onClick={() => setFilter("unread")}
            >
              Unread {unreadCount > 0 ? `(${unreadCount})` : ""}
            </button>
          </div>

          {selectMode && selectedIds.length > 0 && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              style={{ borderRadius: 999 }}
              onClick={clearSelected}
            >
              Delete Selected ({selectedIds.length})
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {/* Notification Feed */}
      {loading ? (
        <div className="card" style={{ textAlign: "center", color: "var(--muted)", padding: 28 }}>
          Loading notifications...
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="card" style={{ textAlign: "center", color: "var(--muted)", padding: 34, display: "grid", gap: 6 }}>
          <span style={{ fontSize: "2rem" }}>🔔</span>
          <strong>{filter === "unread" ? "All caught up!" : "No notifications yet"}</strong>
          <span style={{ fontSize: "0.84rem" }}>
            {filter === "unread"
              ? "You have no unread notifications right now."
              : "Likes, comments, follows, messages, and group invites will appear here."}
          </span>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {visibleItems.map((n) => {
            const checked = selectedIds.includes(n.id);
            const meta = TYPE_META[n.notification_type] || {
              icon: "🔔",
              bg: "var(--brand-gradient)",
            };

            return (
              <div
                key={n.id}
                onClick={() => {
                  if (selectMode) {
                    toggleSelect(n.id);
                  } else if (!n.is_read) {
                    markRead(n.id);
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "12px 14px",
                  borderRadius: 16,
                  background: n.is_read ? "#ffffff" : "linear-gradient(90deg, #f5f3ff 0%, #ffffff 100%)",
                  border: checked
                    ? "1.5px solid var(--primary)"
                    : n.is_read
                    ? "1px solid var(--border)"
                    : "1px solid #d8b4fe",
                  boxShadow: n.is_read ? "0 2px 8px rgba(15, 23, 42, 0.03)" : "0 4px 14px rgba(124, 58, 237, 0.08)",
                  cursor: "pointer",
                  transition: "transform 0.14s ease, box-shadow 0.14s ease",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: 1 }}>
                  {selectMode && (
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(n.id)}
                      onClick={(e) => e.stopPropagation()}
                      style={{ width: 16, height: 16, accentColor: "var(--primary)", flexShrink: 0 }}
                    />
                  )}
                  <span
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 13,
                      background: meta.bg,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "1.1rem",
                      flexShrink: 0,
                      boxShadow: "0 4px 10px rgba(79, 70, 229, 0.16)",
                    }}
                  >
                    {meta.icon}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: "0.91rem",
                        fontWeight: n.is_read ? 500 : 700,
                        color: "var(--text)",
                        lineHeight: 1.38,
                        overflowWrap: "anywhere",
                      }}
                    >
                      {n.message}
                    </div>
                    <div style={{ fontSize: "0.76rem", color: "var(--muted)", marginTop: 2 }}>
                      {formatRelativeTime(n.created_at)}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                  {!n.is_read && (
                    <span
                      title="Unread"
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: "50%",
                        background: "var(--brand-gradient)",
                        display: "inline-block",
                      }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      clearOne(n.id);
                    }}
                    title="Dismiss"
                    style={{
                      border: "none",
                      background: "transparent",
                      color: "var(--muted)",
                      fontSize: "0.85rem",
                      padding: "4px 6px",
                      borderRadius: 8,
                      cursor: "pointer",
                    }}
                  >
                    ✕
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
