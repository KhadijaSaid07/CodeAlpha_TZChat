import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { apiRequest, getAccessToken, wsUrl } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import {
  requestOsNotificationPermission,
  saveNotifPrefs,
  showOsNotification,
  startIncomingRingtone,
  subscribeBrowserToWebPush,
} from "../utils/pushNotifications";
import {
  BellIcon,
  CompassIcon,
  HomeIcon,
  LogoutIcon,
  MessageIcon,
  SearchIcon,
  SettingsIcon,
  UserIcon,
  UsersIcon,
} from "./NavIcons";
import InviteModal from "./InviteModal";
import TZLogo from "./TZLogo";
import UserAvatar from "./UserAvatar";

export default function Layout() {
  const { user, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [unreadMsgs, setUnreadMsgs] = useState(0);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem("tzchat_theme") || "light");
  const [incomingCall, setIncomingCall] = useState(null);
  const [liveNotif, setLiveNotif] = useState(null);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isStandalone, setIsStandalone] = useState(() =>
    typeof window !== "undefined" &&
    (window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator.standalone === true)
  );

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
      showToast("TZChat installed on your device!");
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function handleInstallApp() {
    if (installPrompt) {
      installPrompt.prompt();
      const choice = await installPrompt.userChoice.catch(() => null);
      if (choice?.outcome === "accepted") {
        setInstallPrompt(null);
      }
      return;
    }
    showToast("Open browser menu (⋮ or Share) and tap 'Install app' or 'Add to Home screen'.");
  }

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("tzchat_theme", next);
    } catch {
      // Ignore
    }
  }
  const [showNotifPrompt, setShowNotifPrompt] = useState(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return false;
    return Notification.permission === "default" && !sessionStorage.getItem("tzchat_notif_prompt_dismissed");
  });
  const prevCountsRef = useRef({ initialized: false, msgs: 0, notifs: 0 });

  // Auto-dismiss live in-app notification banner after 6 seconds
  useEffect(() => {
    if (!liveNotif) return undefined;
    const t = setTimeout(() => setLiveNotif(null), 6000);
    return () => clearTimeout(t);
  }, [liveNotif]);

  // Play real incoming phone ringtone + vibration while an incoming call is ringing
  useEffect(() => {
    if (!incomingCall) return undefined;
    const stopRing = startIncomingRingtone();
    const autoDismiss = setTimeout(() => setIncomingCall(null), 35000);
    return () => {
      stopRing();
      clearTimeout(autoDismiss);
    };
  }, [incomingCall]);

  useEffect(() => {
    async function loadBadges(notifyOnIncrease = false) {
      try {
        const [nData, cData, rData] = await Promise.all([
          apiRequest("/api/notifications/unread-count/"),
          apiRequest("/api/messaging/conversations/"),
          apiRequest("/api/messaging/requests/incoming/"),
        ]);
        const nextNotifs = nData?.unread_count || 0;
        const convList = Array.isArray(cData) ? cData : [];
        const reqList = Array.isArray(rData) ? rData : [];
        const nextMsgs =
          convList.reduce((sum, c) => sum + (c.unread_count || 0), 0) + reqList.length;

        setUnreadNotifs(nextNotifs);
        setUnreadMsgs(nextMsgs);

        // Fire OS notification even if WebSocket was asleep (e.g. backgrounded tab or Render wake)
        if (notifyOnIncrease && prevCountsRef.current.initialized) {
          if (nextMsgs > prevCountsRef.current.msgs) {
            const topUnread = convList.find((c) => (c.unread_count || 0) > 0);
            const senderTitle =
              topUnread?.conversation_type === "group"
                ? topUnread.group_name || "TZChat Group"
                : topUnread?.participants?.find((p) => p.id !== user?.id)?.full_name || "TZChat";
            const preview = topUnread?.last_message?.is_encrypted
              ? "You have a new message"
              : topUnread?.last_message?.content || "You have a new message";
            showOsNotification({
              title: senderTitle,
              body: preview,
              url: topUnread?.id ? `/chat/${topUnread.id}` : "/messages",
              tag: topUnread?.id ? `tzchat-conv-${topUnread.id}` : "tzchat-msg",
            });
          } else if (nextNotifs > prevCountsRef.current.notifs) {
            showOsNotification({
              title: "TZChat",
              body: `You have ${nextNotifs} unread notification${nextNotifs > 1 ? "s" : ""}`,
              url: "/notifications",
              tag: "tzchat-activity",
            });
          }
        }
        prevCountsRef.current = { initialized: true, msgs: nextMsgs, notifs: nextNotifs };
      } catch {
        // Ignore transient badge errors
      }
    }
    loadBadges(false);
    subscribeBrowserToWebPush();
    const onManualRefresh = () => loadBadges(false);
    window.addEventListener("user-notif-updated", onManualRefresh);
    const bgPoll = setInterval(() => {
      if (document.visibilityState === "visible") {
        loadBadges(true);
      }
    }, 25000);

    // Real-time user notification WebSocket (updates badges + shows OS/phone push alerts)
    let cancelled = false;
    let ws = null;
    let reconnectTimer = null;
    let attempt = 0;

    function connectNotifWs() {
      if (cancelled) return;
      const token = getAccessToken();
      if (!token) return;
      ws = new WebSocket(wsUrl(`/ws/notifications/?token=${token}`));
      ws.onopen = () => {
        attempt = 0;
      };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === "notification" && data.payload) {
            loadBadges(false);
            const p = data.payload;
            if (p.event === "incoming_call") {
              setIncomingCall(p);
              showOsNotification({
                title: p.title || "Incoming Call",
                body: p.body || "Someone is calling you on TZChat",
                url: p.url || "/messages",
                tag: `tzchat-call-${p.conversation_id || "ring"}`,
                highPriority: true,
              });
              return;
            }
            const onSameChat =
              p.url && window.location.pathname === p.url && document.visibilityState === "visible";
            if (!onSameChat) {
              setLiveNotif({
                title: p.title || "TZChat",
                body: p.body || "New message",
                url: p.url || "/messages",
              });
              showOsNotification({
                title: p.title || "TZChat",
                body: p.body || "New message",
                url: p.url || "/messages",
                tag: p.conversation_id ? `tzchat-conv-${p.conversation_id}` : "tzchat-notif",
              });
            }
          }
        } catch {
          // Ignore malformed frame
        }
      };
      ws.onclose = () => {
        if (cancelled || attempt >= 3) return;
        const delay = Math.min(10000, 2000 * Math.pow(2, attempt));
        attempt += 1;
        reconnectTimer = setTimeout(connectNotifWs, delay);
      };
    }

    connectNotifWs();

    return () => {
      cancelled = true;
      clearInterval(bgPoll);
      window.removeEventListener("user-notif-updated", onManualRefresh);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) {
        if (ws.readyState === WebSocket.CONNECTING) {
          ws.onopen = () => ws.close();
        } else {
          ws.close();
        }
      }
    };
  }, []);

  function handleSearchSubmit(e) {
    e.preventDefault();
    if (search.trim()) {
      navigate(`/explore?q=${encodeURIComponent(search.trim())}`);
    }
  }

  async function handleLogout() {
    await logout();
    showToast("You have logged out.");
    navigate("/login");
  }

  return (
    <div className="app-shell">
      {/* Clean, Handcrafted Top Navbar */}
      <header className="topbar">
        <NavLink to="/home" className="topbar-brand">
          <TZLogo size={34} showText lightText />
        </NavLink>

        <form className="topbar-search" onSubmit={handleSearchSubmit}>
          <div className="topbar-search-wrap">
            <SearchIcon style={{ color: "var(--muted)", flexShrink: 0 }} />
            <input
              type="search"
              placeholder="Search people, posts, or groups..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </form>

        <div className="topbar-actions" style={{ position: "relative" }}>
          <button
            type="button"
            onClick={toggleTheme}
            className="topbar-icon-btn"
            aria-label="Toggle Light and Dark Mode"
            title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            style={{ fontSize: "1rem" }}
          >
            {theme === "dark" ? "☀️" : "🌙"}
          </button>

          <NavLink
            to="/messages"
            className={({ isActive }) => `topbar-icon-btn hide-mobile ${isActive ? "active" : ""}`}
            aria-label="Messages"
            title="Messages"
          >
            <MessageIcon />
            {unreadMsgs > 0 && <span className="topbar-icon-badge">{unreadMsgs}</span>}
          </NavLink>

          <NavLink
            to="/notifications"
            className={({ isActive }) => `topbar-icon-btn ${isActive ? "active" : ""}`}
            aria-label="Notifications"
            title="Notifications"
          >
            <BellIcon />
            {unreadNotifs > 0 && <span className="topbar-icon-badge">{unreadNotifs}</span>}
          </NavLink>

          <button
            type="button"
            className="topbar-profile-pill"
            onClick={() => setProfileMenuOpen((v) => !v)}
            title={user?.full_name}
          >
            <UserAvatar src={user?.profile_picture_url} name={user?.full_name || user?.username} size={32} />
            <div style={{ lineHeight: 1.2, textAlign: "left" }} className="hide-mobile">
              <div style={{ fontSize: "0.84rem", fontWeight: 700 }}>{user?.full_name}</div>
              <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>@{user?.username}</div>
            </div>
            <span style={{ fontSize: "0.7rem", color: "var(--muted)" }}>▾</span>
          </button>

          {profileMenuOpen && (
            <div
              className="card"
              style={{
                position: "absolute",
                top: 50,
                right: 0,
                width: 200,
                padding: 8,
                zIndex: 60,
                display: "grid",
                gap: 4,
                boxShadow: "var(--shadow-lg)",
              }}
              onMouseLeave={() => setProfileMenuOpen(false)}
            >
              <NavLink to="/profile" className="nav-item" onClick={() => setProfileMenuOpen(false)}>
                <span className="nav-item-label"><UserIcon /> Profile</span>
              </NavLink>
              <NavLink to="/settings" className="nav-item" onClick={() => setProfileMenuOpen(false)}>
                <span className="nav-item-label"><SettingsIcon /> Settings</span>
              </NavLink>
              <button
                type="button"
                className="nav-item"
                style={{ background: "none", border: "none", textAlign: "left", width: "100%" }}
                onClick={() => {
                  setProfileMenuOpen(false);
                  setInviteOpen(true);
                }}
              >
                <span className="nav-item-label">🤝 Invite Friends</span>
              </button>
              {!isStandalone && (
                <button
                  type="button"
                  className="nav-item"
                  style={{ background: "none", border: "none", textAlign: "left", width: "100%" }}
                  onClick={() => {
                    setProfileMenuOpen(false);
                    handleInstallApp();
                  }}
                >
                  <span className="nav-item-label">📲 Install App</span>
                </button>
              )}
              <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: "4px 0" }} />
              <button
                type="button"
                className="nav-item"
                style={{ background: "none", border: "none", textAlign: "left", color: "var(--danger)", width: "100%" }}
                onClick={() => {
                  setProfileMenuOpen(false);
                  handleLogout();
                }}
              >
                <span className="nav-item-label"><LogoutIcon /> Sign out</span>
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="shell-body">
        {/* Editorial Left Sidebar */}
        <aside className="sidebar">
          <Link to="/profile" className="sidebar-profile-card">
            <UserAvatar src={user?.profile_picture_url} name={user?.full_name || user?.username} size={40} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: "0.9rem", color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {user?.full_name}
              </div>
              <div style={{ fontSize: "0.76rem", color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                @{user?.username}
              </div>
            </div>
          </Link>

          <div className="sidebar-section-label">Menu</div>

          <NavLink to="/home" className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
            <span className="nav-item-label"><HomeIcon /> Home</span>
          </NavLink>
          <NavLink to="/explore" className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
            <span className="nav-item-label"><CompassIcon /> Explore</span>
          </NavLink>
          <NavLink to="/messages" className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
            <span className="nav-item-label"><MessageIcon /> Messages</span>
            {unreadMsgs > 0 && <span className="badge-count">{unreadMsgs}</span>}
          </NavLink>
          <NavLink to="/groups" className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
            <span className="nav-item-label"><UsersIcon /> Groups</span>
          </NavLink>
          <NavLink to="/notifications" className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
            <span className="nav-item-label"><BellIcon /> Notifications</span>
            {unreadNotifs > 0 && <span className="badge-count">{unreadNotifs}</span>}
          </NavLink>

          <div className="sidebar-section-label" style={{ marginTop: 10 }}>Account</div>

          <NavLink to="/profile" className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
            <span className="nav-item-label"><UserIcon /> Profile</span>
          </NavLink>
          <NavLink to="/settings" className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
            <span className="nav-item-label"><SettingsIcon /> Settings</span>
          </NavLink>
          <button
            type="button"
            className="nav-item"
            onClick={() => setInviteOpen(true)}
            style={{ background: "none", border: "none", width: "100%", textAlign: "left" }}
          >
            <span className="nav-item-label">🤝 Invite Friends</span>
          </button>
          {!isStandalone && (
            <button
              type="button"
              className="nav-item"
              onClick={handleInstallApp}
              style={{ background: "none", border: "none", width: "100%", textAlign: "left" }}
            >
              <span className="nav-item-label">📲 Install App</span>
            </button>
          )}

          <div className="sidebar-footer-push">
            <hr style={{ border: "none", borderTop: "1px solid rgba(255,255,255,0.14)", margin: "8px 0 6px" }} />
            <button
              type="button"
              className="nav-item"
              onClick={handleLogout}
              style={{ background: "none", border: "none", width: "100%", color: "#fda4af" }}
            >
              <span className="nav-item-label"><LogoutIcon /> Sign out</span>
            </button>
          </div>
        </aside>

        <main>
          {liveNotif && (
            <div
              className="card"
              onClick={() => {
                const target = liveNotif.url;
                setLiveNotif(null);
                if (target) navigate(target);
              }}
              style={{
                marginBottom: 12,
                padding: "10px 14px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                cursor: "pointer",
                background: "var(--card)",
                border: "1.5px solid var(--primary)",
                color: "var(--text)",
                boxShadow: "0 6px 20px rgba(79, 70, 229, 0.22)",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: "0.88rem" }}>🔔 {liveNotif.title}</div>
                <div style={{ fontSize: "0.82rem", color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {liveNotif.body}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setLiveNotif(null);
                }}
              >
                ✕
              </button>
            </div>
          )}
          {incomingCall && (
            <div
              className="card"
              style={{
                marginBottom: 12,
                padding: "12px 16px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 10,
                background: "linear-gradient(90deg, #1b153d 0%, #3b1d7a 100%)",
                color: "#fff",
                border: "1.5px solid #a855f7",
                boxShadow: "0 10px 28px rgba(79, 70, 229, 0.28)",
              }}
            >
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span
                    style={{
                      background: "#ef4444",
                      color: "#fff",
                      fontSize: "0.68rem",
                      fontWeight: 800,
                      padding: "2px 8px",
                      borderRadius: 999,
                      letterSpacing: "0.04em",
                    }}
                  >
                    HIGH PRIORITY
                  </span>
                  <span style={{ fontWeight: 800, fontSize: "0.95rem" }}>
                    {incomingCall.title ||
                      (incomingCall.call_type === "video" ? "📹 Incoming Video Call" : "📞 Incoming Audio Call")}
                  </span>
                </div>
                <div style={{ fontSize: "0.82rem", color: "#e9d5ff", marginTop: 2 }}>
                  {incomingCall.body || `${incomingCall.caller_name} is calling...`}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    const target = incomingCall.url;
                    setIncomingCall(null);
                    if (target) navigate(target);
                  }}
                  style={{
                    border: "none",
                    borderRadius: 999,
                    padding: "7px 16px",
                    background: "#16a34a",
                    color: "#fff",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  ✓ Answer
                </button>
                <button
                  type="button"
                  onClick={() => setIncomingCall(null)}
                  style={{
                    border: "none",
                    borderRadius: 999,
                    padding: "7px 14px",
                    background: "#dc2626",
                    color: "#fff",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  ✕ Decline
                </button>
              </div>
            </div>
          )}
          {showNotifPrompt && (
            <div
              className="card"
              style={{
                marginBottom: 12,
                padding: "10px 14px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 10,
                background: "var(--card)",
                border: "1.5px solid var(--border)",
                color: "var(--text)",
              }}
            >
              <span style={{ fontSize: "0.86rem", fontWeight: 600, color: "var(--text)" }}>
                🔔 Turn on notifications to see new messages even when you are outside TZChat.
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ borderRadius: 999 }}
                  onClick={async () => {
                    const perm = await requestOsNotificationPermission();
                    setShowNotifPrompt(false);
                    if (perm === "granted") {
                      saveNotifPrefs({ osPushEnabled: true });
                      showOsNotification({
                        title: "TZChat",
                        body: "Notifications are enabled! You will be alerted when new messages arrive.",
                        url: "/messages",
                      });
                      showToast("Notifications enabled!");
                    }
                  }}
                >
                  Allow
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    sessionStorage.setItem("tzchat_notif_prompt_dismissed", "1");
                    setShowNotifPrompt(false);
                  }}
                >
                  Later
                </button>
              </div>
            </div>
          )}
          <Outlet />
        </main>
      </div>

      <InviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} />

      {/* Native-App Mobile Bottom Navigation */}
      <nav className="bottom-nav">
        <NavLink to="/home"><HomeIcon /><span>Home</span></NavLink>
        <NavLink to="/explore"><CompassIcon /><span>Explore</span></NavLink>
        <NavLink to="/messages">
          <MessageIcon />
          <span>Messages</span>
          {unreadMsgs > 0 && <span className="bottom-nav-dot">{unreadMsgs}</span>}
        </NavLink>
        <NavLink to="/groups"><UsersIcon /><span>Groups</span></NavLink>
        <NavLink to="/profile"><UserIcon /><span>Profile</span></NavLink>
      </nav>
    </div>
  );
}
