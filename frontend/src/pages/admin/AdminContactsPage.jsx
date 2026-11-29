import { useEffect, useState } from "react";
import { apiRequest } from "../../api/client";
import { useToast } from "../../context/ToastContext";

export default function AdminContactsPage() {
  const { showToast, askConfirm } = useToast();
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadMessages() {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      if (search.trim()) params.set("q", search.trim());
      const data = await apiRequest(`/api/admin-api/contacts/?${params.toString()}`);
      setItems(data.results || []);
      setUnreadCount(data.unread_count || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMessages();
  }, [statusFilter]);

  async function updateMessage(id, payload, toastMsg) {
    try {
      const updated = await apiRequest(`/api/admin-api/contacts/${id}/`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setItems((prev) => prev.map((m) => (m.id === id ? updated : m)));
      if (payload.is_read === true) {
        setUnreadCount((c) => Math.max(0, c - 1));
      }
      if (toastMsg) showToast(toastMsg);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function deleteMessage(id) {
    const ok = await askConfirm("Delete this contact message permanently?");
    if (!ok) return;
    try {
      await apiRequest(`/api/admin-api/contacts/${id}/`, { method: "DELETE" });
      setItems((prev) => prev.filter((m) => m.id !== id));
      showToast("Contact message deleted.");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  return (
    <div className="card" style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0 }}>✉️ Contact Messages</h2>
          <p style={{ color: "var(--muted)", fontSize: "0.86rem", marginTop: 4, marginBottom: 0 }}>
            All inquiries and messages sent from the TZChat landing page Contact form.
          </p>
        </div>
        {unreadCount > 0 && (
          <span className="pill pill-red" style={{ fontSize: "0.82rem", padding: "5px 12px" }}>
            {unreadCount} Unread
          </span>
        )}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input
          className="input"
          style={{ width: 220 }}
          type="search"
          placeholder="Search email, phone, message..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="input" style={{ width: "auto" }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All Messages</option>
          <option value="unread">Unread Only</option>
          <option value="open">Open (Unresolved)</option>
          <option value="resolved">Resolved</option>
        </select>
        <button type="button" className="btn btn-primary btn-sm" onClick={loadMessages}>
          Search
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <p style={{ color: "var(--muted)" }}>Loading contact messages...</p>
      ) : items.length === 0 ? (
        <div
          style={{
            padding: 28,
            textAlign: "center",
            color: "var(--muted)",
            background: "var(--bg)",
            borderRadius: 12,
            border: "1px solid var(--border)",
          }}
        >
          No contact messages found.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {items.map((m) => {
            const cleanDigits = (m.contact || "").replace(/[^0-9]/g, "");
            return (
              <div
                key={m.id}
                className="card"
                style={{
                  display: "grid",
                  gap: 10,
                  background: m.is_read ? "var(--card)" : "var(--primary-light)",
                  border: m.is_read ? "1px solid var(--border)" : "1.5px solid var(--primary)",
                  color: "var(--text)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: "0.96rem" }}>
                      {m.email}
                      {m.contact && (
                        <span style={{ fontWeight: 500, color: "var(--muted)", marginLeft: 8, fontSize: "0.86rem" }}>
                          📞 {m.contact}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: "0.78rem", color: "var(--muted)", marginTop: 2 }}>
                      Message #{m.id} · {new Date(m.created_at).toLocaleString()}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    {!m.is_read && <span className="pill pill-blue">New</span>}
                    <span className={m.is_resolved ? "pill pill-green" : "pill pill-amber"}>
                      {m.is_resolved ? "Resolved" : "Open"}
                    </span>
                  </div>
                </div>

                <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.5, fontSize: "0.92rem" }}>
                  {m.description}
                </p>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 6, borderTop: "1px solid var(--border)" }}>
                  <a
                    href={`mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent("Re: Your TZChat Inquiry")}`}
                    className="btn btn-primary btn-sm"
                  >
                    ✉️ Reply Email
                  </a>
                  {cleanDigits.length >= 7 && (
                    <a
                      href={`https://wa.me/${cleanDigits}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-outline btn-sm"
                    >
                      💬 WhatsApp
                    </a>
                  )}
                  {!m.is_read && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => updateMessage(m.id, { is_read: true }, "Marked as read.")}
                    >
                      ✓ Mark Read
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() =>
                      updateMessage(
                        m.id,
                        { is_resolved: !m.is_resolved },
                        m.is_resolved ? "Reopened message." : "Marked as resolved!"
                      )
                    }
                  >
                    {m.is_resolved ? "↩ Reopen" : "✅ Mark Resolved"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => deleteMessage(m.id)}
                  >
                    🗑️ Delete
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
