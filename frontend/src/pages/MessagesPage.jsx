import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { apiRequest, apiUrl } from "../api/client";
import UserAvatar from "../components/UserAvatar";
import { useAuth } from "../context/AuthContext";
import { cacheGet, cacheSet } from "../utils/offlineDb";

function formatShortTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  const diffDays = Math.floor((now - d) / (1000 * 60 * 60 * 24));
  if (diffDays === 0 && d.getDate() === now.getDate()) {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  if (diffDays <= 1 && d.getDate() !== now.getDate()) {
    return "Yesterday";
  }
  if (diffDays < 7) {
    return d.toLocaleDateString([], { weekday: "short" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function MessagesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get("tab") || "all");
  const [search, setSearch] = useState("");
  const [peopleSearch, setPeopleSearch] = useState("");
  const [peopleResults, setPeopleResults] = useState([]);
  const [requestTarget, setRequestTarget] = useState(searchParams.get("request") || null);
  const [requestMessage, setRequestMessage] = useState("");
  const [conversations, setConversations] = useState([]);
  const [incomingReqs, setIncomingReqs] = useState([]);
  const [outgoingReqs, setOutgoingReqs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadData() {
    setLoading(true);
    try {
      const [convs, inc, out] = await Promise.all([
        apiRequest("/api/messaging/conversations/"),
        apiRequest("/api/messaging/requests/incoming/"),
        apiRequest("/api/messaging/requests/outgoing/"),
      ]);
      const convList = convs || [];
      setConversations(convList);
      setIncomingReqs(inc || []);
      setOutgoingReqs(out || []);
      cacheSet("conversations_list", convList);
    } catch (err) {
      const cached = await cacheGet("conversations_list");
      if (Array.isArray(cached) && cached.length > 0) {
        setConversations(cached);
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    window.addEventListener("user-notif-updated", loadData);
    return () => window.removeEventListener("user-notif-updated", loadData);
  }, []);

  function getTitle(conv) {
    if (conv.conversation_type === "group") {
      if (conv.group_name) return conv.group_name;
      const others = (conv.participants || []).filter((p) => p.id !== user?.id);
      if (others.length === 0) return "Group Chat";
      const firstTwo = others.slice(0, 2).map((p) => p.full_name.split(" ")[0]);
      const extra = others.length - firstTwo.length;
      return extra > 0
        ? `Group with ${firstTwo.join(", ")} and ${extra} other${extra > 1 ? "s" : ""}`
        : `Group with ${firstTwo.join(" & ")}`;
    }
    const other = conv.participants?.find((p) => p.id !== user?.id) || conv.participants?.[0];
    return other ? other.full_name : "Direct Message";
  }

  function getLastMessagePreview(conv) {
    const last = conv.last_message;
    if (!last) return "No messages yet";
    if (last.is_deleted) return "Message deleted";
    if (last.is_encrypted || (last.content && last.content.startsWith("e2ee:v1:"))) {
      return "New message";
    }
    const attType = last.attachments?.[0]?.file_type;
    const attLabel =
      attType === "audio"
        ? "🎤 Voice message"
        : attType === "image"
        ? "📷 Photo"
        : attType === "video"
        ? "🎬 Video"
        : last.attachments?.length
        ? "📎 Attachment"
        : "";
    const body = last.content || attLabel;
    if (conv.conversation_type === "group" && last.sender) {
      const senderLabel = last.sender.id === user?.id ? "You" : last.sender.full_name?.split(" ")[0] || last.sender.username;
      return `${senderLabel}: ${body}`;
    }
    return body;
  }

  async function handlePeopleSearch(e) {
    e.preventDefault();
    if (!peopleSearch.trim()) {
      setPeopleResults([]);
      return;
    }
    try {
      const data = await apiRequest(`/api/explore/users/?q=${encodeURIComponent(peopleSearch.trim())}`);
      setPeopleResults(data || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function startDirectChat(username) {
    setError("");
    try {
      const conv = await apiRequest(`/api/messaging/conversations/direct/${username}/`, { method: "POST" });
      navigate(`/chat/${conv.id}`);
    } catch (err) {
      if (err.status === 403) {
        setRequestTarget(username);
        setRequestMessage("");
      } else {
        setError(err.message);
      }
    }
  }

  async function handleSendMessageRequest(e) {
    e.preventDefault();
    if (!requestTarget || !requestMessage.trim()) return;
    setError("");
    try {
      await apiRequest(`/api/messaging/requests/${requestTarget}/`, {
        method: "POST",
        body: JSON.stringify({ initial_message: requestMessage.trim() }),
      });
      setRequestTarget(null);
      setRequestMessage("");
      setPeopleResults([]);
      setPeopleSearch("");
      setTab("requests");
      loadData();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRequestAction(id, action) {
    try {
      if (action === "cancel") {
        await apiRequest(`/api/messaging/requests/${id}/cancel/`, { method: "DELETE" });
        setOutgoingReqs((prev) => prev.filter((r) => r.id !== id));
        window.dispatchEvent(new Event("user-notif-updated"));
        return;
      }
      const res = await apiRequest(`/api/messaging/requests/${id}/${action}/`, { method: "POST" });
      window.dispatchEvent(new Event("user-notif-updated"));
      if (action === "accept" && res?.id) {
        navigate(`/chat/${res.id}`);
      } else {
        loadData();
      }
    } catch (err) {
      setError(err.message);
    }
  }

  const unreadTotalCount = conversations.filter((c) => (c.unread_count || 0) > 0).length;

  const filteredConvs = conversations.filter((c) => {
    if (tab === "unread" && !(c.unread_count > 0)) return false;
    if (tab === "dm" && c.conversation_type !== "direct") return false;
    if (tab === "groups" && c.conversation_type !== "group") return false;
    if (search.trim()) {
      return getTitle(c).toLowerCase().includes(search.trim().toLowerCase());
    }
    return true;
  });

  return (
    <div className="card" style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <h2>Messages</h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            className="input"
            style={{ maxWidth: 220 }}
            type="search"
            placeholder="Search chats..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Link to="/groups" className="btn btn-primary btn-sm" style={{ flexShrink: 0 }}>
            + New Group
          </Link>
        </div>
      </div>

      {/* Start a new chat by searching people */}
      <form onSubmit={handlePeopleSearch} style={{ display: "flex", gap: 8 }}>
        <input
          className="input"
          type="search"
          placeholder="Find a user by name or username to start a new chat..."
          value={peopleSearch}
          onChange={(e) => setPeopleSearch(e.target.value)}
          style={{ minWidth: 0 }}
        />
        <button type="submit" className="btn btn-outline btn-sm" style={{ flexShrink: 0 }}>Find</button>
      </form>

      {peopleResults.length > 0 && (
        <div style={{ display: "grid", gap: 8, background: "var(--bg)", padding: 10, borderRadius: 10 }}>
          {peopleResults.map((p) => (
            <div key={p.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                <UserAvatar src={p.profile_picture_url} name={p.full_name} size={34} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: "0.9rem" }}>{p.full_name}</div>
                  <div style={{ fontSize: "0.78rem", color: "var(--muted)" }}>@{p.username}</div>
                </div>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => startDirectChat(p.username)}>
                Message
              </button>
            </div>
          ))}
        </div>
      )}

      {requestTarget && (
        <form onSubmit={handleSendMessageRequest} className="card" style={{ background: "var(--primary-light)", display: "grid", gap: 8 }}>
          <div style={{ fontWeight: 600 }}>
            @{requestTarget} only accepts direct messages from friends. Send a Message Request:
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              className="input"
              placeholder="Write your message request..."
              value={requestMessage}
              onChange={(e) => setRequestMessage(e.target.value)}
              required
              style={{ flex: 1, minWidth: 160 }}
            />
            <button type="submit" className="btn btn-primary btn-sm">Send Request</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRequestTarget(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {[
          { key: "all", label: `All (${conversations.length})` },
          { key: "unread", label: `Unread (${unreadTotalCount})` },
          { key: "dm", label: "Private" },
          { key: "groups", label: "Groups" },
          { key: "requests", label: `Requests (${incomingReqs.length + outgoingReqs.length})` },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            className={`btn btn-sm ${tab === t.key ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <p style={{ color: "var(--muted)" }}>Loading messages...</p>
      ) : tab === "requests" ? (
        <div style={{ display: "grid", gap: 12 }}>
          <h3>Incoming Requests ({incomingReqs.length})</h3>
          {incomingReqs.length === 0 ? (
            <p style={{ color: "var(--muted)" }}>No incoming message requests.</p>
          ) : (
            incomingReqs.map((r) => (
              <div key={r.id} className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                  <UserAvatar src={r.sender?.profile_picture_url} name={r.sender?.full_name || r.sender?.username} size={40} />
                  <div style={{ minWidth: 0 }}>
                    <div>
                      <strong>{r.sender?.full_name}</strong>{" "}
                      <span style={{ color: "var(--muted)", fontSize: "0.82rem" }}>@{r.sender?.username}</span>
                    </div>
                    <p style={{ color: "var(--muted)", marginTop: 3, fontSize: "0.88rem" }}>{r.initial_message}</p>
                    <div style={{ fontSize: "0.74rem", color: "var(--muted)", marginTop: 2 }}>
                      {formatShortTime(r.created_at)}
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => handleRequestAction(r.id, "accept")}>Accept</button>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => handleRequestAction(r.id, "decline")}>Decline</button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => handleRequestAction(r.id, "block")}>Block</button>
                </div>
              </div>
            ))
          )}

          <h3 style={{ marginTop: 8 }}>Outgoing Requests ({outgoingReqs.length})</h3>
          {outgoingReqs.length === 0 ? (
            <p style={{ color: "var(--muted)" }}>No outgoing message requests.</p>
          ) : (
            outgoingReqs.map((r) => (
              <div key={r.id} className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                  <UserAvatar src={r.receiver?.profile_picture_url} name={r.receiver?.full_name || r.receiver?.username} size={40} />
                  <div style={{ minWidth: 0 }}>
                    <div>
                      To <strong>{r.receiver?.full_name || `@${r.receiver?.username}`}</strong>{" "}
                      <span className="pill pill-amber" style={{ fontSize: "0.7rem" }}>{r.status}</span>
                    </div>
                    <p style={{ color: "var(--muted)", marginTop: 3, fontSize: "0.88rem" }}>{r.initial_message}</p>
                    <div style={{ fontSize: "0.74rem", color: "var(--muted)", marginTop: 2 }}>
                      Sent {formatShortTime(r.created_at)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => handleRequestAction(r.id, "cancel")}
                >
                  Cancel Request
                </button>
              </div>
            ))
          )}
        </div>
      ) : filteredConvs.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>
          No conversations yet. Visit <Link to="/explore">Explore</Link> or <Link to="/groups">Groups</Link> to start chatting!
        </p>
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {filteredConvs.map((c) => {
            const title = getTitle(c);
            const other = c.conversation_type === "direct"
              ? c.participants?.find((p) => p.id !== user?.id) || c.participants?.[0]
              : null;
            const timeLabel = formatShortTime(c.last_message?.created_at || c.updated_at);

            const isUnread = (c.unread_count || 0) > 0;

            return (
              <Link
                key={c.id}
                to={`/chat/${c.id}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  padding: "12px 14px",
                  borderRadius: 14,
                  border: isUnread ? "1.5px solid var(--primary)" : "1px solid var(--border)",
                  color: "var(--text)",
                  background: isUnread ? "var(--primary-light)" : "var(--card)",
                  boxShadow: isUnread ? "0 4px 12px rgba(79, 70, 229, 0.14)" : "none",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: 1 }}>
                  {c.conversation_type === "group" ? (
                    c.group_image ? (
                      <img
                        src={apiUrl(c.group_image)}
                        alt={title}
                        style={{ width: 44, height: 44, borderRadius: "50%", objectFit: "cover", flexShrink: 0 }}
                      />
                    ) : (
                      <div className="avatar-circle" style={{ width: 44, height: 44, background: "var(--primary)", color: "#fff" }}>
                        {title.charAt(0).toUpperCase()}
                      </div>
                    )
                  ) : (
                    <div style={{ position: "relative", flexShrink: 0 }}>
                      <UserAvatar src={other?.profile_picture_url} name={title} size={44} />
                      {other?.is_online && (
                        <span
                          title="Active now"
                          style={{
                            position: "absolute",
                            right: 1,
                            bottom: 1,
                            width: 12,
                            height: 12,
                            borderRadius: "50%",
                            background: "#10b981",
                            border: "2px solid #ffffff",
                          }}
                        />
                      )}
                    </div>
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <div style={{ fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {title}
                      </div>
                      <span style={{ fontSize: "0.75rem", color: "var(--muted)", flexShrink: 0 }}>{timeLabel}</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 2 }}>
                      <div
                        style={{
                          fontSize: "0.84rem",
                          color: isUnread ? "var(--text)" : "var(--muted)",
                          fontWeight: isUnread ? 600 : 400,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {getLastMessagePreview(c)}
                      </div>
                      {c.unread_count > 0 && <span className="badge-count">{c.unread_count}</span>}
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
