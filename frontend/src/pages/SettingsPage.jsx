import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { apiRequest } from "../api/client";
import InviteModal from "../components/InviteModal";
import PasswordInput from "../components/PasswordInput";
import UserAvatar from "../components/UserAvatar";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import {
  getNotifPrefs,
  requestOsNotificationPermission,
  saveNotifPrefs,
  showOsNotification,
  startIncomingRingtone,
} from "../utils/pushNotifications";

export default function SettingsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [settings, setSettings] = useState({
    profile_visibility: "everyone",
    profile_picture_visibility: "everyone",
    phone_visibility: "friends",
    phone_discovery: "contacts",
    messaging_permission: "everyone",
    following_permission: "everyone",
    online_status_visibility: "everyone",
    repost_permission: "everyone",
  });
  const [blocked, setBlocked] = useState([]);
  const [phoneQuery, setPhoneQuery] = useState("");
  const [discoveryResult, setDiscoveryResult] = useState(null);
  const [pwForm, setPwForm] = useState({ current_password: "", new_password: "", confirm_password: "" });
  const [notifPrefs, setNotifPrefs] = useState(() => getNotifPrefs());
  const [notifPermission, setNotifPermission] = useState(
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported"
  );
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const [priv, blk] = await Promise.all([
          apiRequest("/api/privacy/settings/"),
          apiRequest("/api/privacy/blocked/"),
        ]);
        setSettings(priv);
        setBlocked(blk || []);
      } catch (err) {
        setError(err.message);
      }
    }
    load();
  }, []);

  async function handleSave(e) {
    e.preventDefault();
    setMessage("");
    setError("");
    try {
      const updated = await apiRequest("/api/privacy/settings/", {
        method: "PATCH",
        body: JSON.stringify(settings),
      });
      setSettings(updated);
      showToast("Privacy settings saved!");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function handleUnblock(username) {
    try {
      await apiRequest(`/api/privacy/unblock/${username}/`, { method: "DELETE" });
      setBlocked((prev) => prev.filter((b) => b.username !== username));
      showToast(`Unblocked @${username}`);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function handlePhoneLookup(e) {
    e.preventDefault();
    setError("");
    setDiscoveryResult(null);
    try {
      const res = await apiRequest(`/api/privacy/discover/phone/?phone=${encodeURIComponent(phoneQuery)}`);
      setDiscoveryResult(res);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    if (pwForm.new_password !== pwForm.confirm_password) {
      showToast("New passwords do not match.", "error");
      return;
    }
    try {
      await apiRequest("/api/auth/change-password/", {
        method: "POST",
        body: JSON.stringify(pwForm),
      });
      setPwForm({ current_password: "", new_password: "", confirm_password: "" });
      showToast("Password changed successfully!");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <form className="card" onSubmit={handleSave} style={{ display: "grid", gap: 14 }}>
        <h2>🛡️ Privacy Settings</h2>
        {message && <div className="alert alert-success">{message}</div>}
        {error && <div className="alert alert-error">{error}</div>}

        <label>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Who can see my profile?</div>
          <select
            className="input"
            value={settings.profile_visibility}
            onChange={(e) => setSettings((p) => ({ ...p, profile_visibility: e.target.value }))}
          >
            <option value="everyone">Everyone</option>
            <option value="friends">Friends only</option>
            <option value="private">Private</option>
          </select>
        </label>

        <label>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Who can see my profile picture?</div>
          <select
            className="input"
            value={settings.profile_picture_visibility}
            onChange={(e) => setSettings((p) => ({ ...p, profile_picture_visibility: e.target.value }))}
          >
            <option value="everyone">Everyone</option>
            <option value="friends">Friends only</option>
            <option value="contacts">My contacts</option>
            <option value="nobody">Nobody except me</option>
          </select>
        </label>

        <label>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Who can see my phone number?</div>
          <select
            className="input"
            value={settings.phone_visibility}
            onChange={(e) => setSettings((p) => ({ ...p, phone_visibility: e.target.value }))}
          >
            <option value="everyone">Everyone</option>
            <option value="friends">Friends only</option>
            <option value="nobody">Nobody</option>
          </select>
        </label>

        <label>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Who can message me?</div>
          <select
            className="input"
            value={settings.messaging_permission}
            onChange={(e) => setSettings((p) => ({ ...p, messaging_permission: e.target.value }))}
          >
            <option value="everyone">Everyone</option>
            <option value="friends">Friends only</option>
            <option value="nobody">Nobody</option>
          </select>
        </label>

        <label>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Who can find me by phone number?</div>
          <select
            className="input"
            value={settings.phone_discovery}
            onChange={(e) => setSettings((p) => ({ ...p, phone_discovery: e.target.value }))}
          >
            <option value="everyone">Everyone</option>
            <option value="contacts">My contacts</option>
            <option value="nobody">Nobody</option>
          </select>
        </label>

        <label>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Who can follow me?</div>
          <select
            className="input"
            value={settings.following_permission}
            onChange={(e) => setSettings((p) => ({ ...p, following_permission: e.target.value }))}
          >
            <option value="everyone">Everyone</option>
            <option value="approval_required">Approval required</option>
          </select>
        </label>

        <label>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Who can see when I&apos;m online?</div>
          <select
            className="input"
            value={settings.online_status_visibility || "everyone"}
            onChange={(e) => setSettings((p) => ({ ...p, online_status_visibility: e.target.value }))}
          >
            <option value="everyone">Everyone</option>
            <option value="friends">Friends only</option>
            <option value="nobody">Nobody (Hide my online status)</option>
          </select>
        </label>

        <label>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>Who can repost my posts?</div>
          <select
            className="input"
            value={settings.repost_permission || "everyone"}
            onChange={(e) => setSettings((p) => ({ ...p, repost_permission: e.target.value }))}
          >
            <option value="everyone">Everyone</option>
            <option value="followers">Followers only</option>
            <option value="friends">Friends only</option>
            <option value="nobody">Nobody (Disable reposts)</option>
          </select>
        </label>

        <button type="submit" className="btn btn-primary">Save Changes</button>
      </form>

      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>🌓 Appearance (Light / Dark Mode)</h3>
          <p style={{ fontSize: "0.84rem", color: "var(--muted)", marginTop: 4 }}>
            Switch between Light and Dark theme across TZChat.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              document.documentElement.setAttribute("data-theme", "light");
              localStorage.setItem("tzchat_theme", "light");
              showToast("Light mode enabled");
            }}
          >
            ☀️ Light
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              document.documentElement.setAttribute("data-theme", "dark");
              localStorage.setItem("tzchat_theme", "dark");
              showToast("Dark mode enabled");
            }}
          >
            🌙 Dark
          </button>
        </div>
      </div>

      <div className="card" style={{ display: "grid", gap: 12 }}>
        <h3>🔔 Phone &amp; Browser Push Notifications</h3>
        <p style={{ fontSize: "0.85rem", color: "var(--muted)", margin: 0 }}>
          Receive real notification-shade alerts on Android and Desktop for new private messages, group messages, and replies.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={async () => {
              const perm = await requestOsNotificationPermission();
              setNotifPermission(perm);
              if (perm === "granted") {
                setNotifPrefs(saveNotifPrefs({ osPushEnabled: true }));
                showOsNotification({
                  title: "TZChat Notifications Enabled",
                  body: "You will now receive instant alerts for new messages!",
                  url: "/messages",
                });
                showToast("Push notifications enabled!");
              } else if (perm === "unsupported") {
                showToast("This browser does not support OS push notifications.", "error");
              } else {
                showToast("Notification permission was denied in browser settings.", "error");
              }
            }}
          >
            {notifPermission === "granted" ? "✓ Push Enabled (Test Alert)" : "Enable Push Notifications"}
          </button>
          <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
            Status: <strong>{notifPermission}</strong>
          </span>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.88rem" }}>
          <input
            type="checkbox"
            checked={notifPrefs.soundEnabled}
            onChange={(e) => setNotifPrefs(saveNotifPrefs({ soundEnabled: e.target.checked }))}
          />
          Play notification sound for incoming messages
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.88rem" }}>
          <input
            type="checkbox"
            checked={notifPrefs.hidePreview}
            onChange={(e) => setNotifPrefs(saveNotifPrefs({ hidePreview: e.target.checked }))}
          />
          Hide message preview text in lock-screen notifications (Privacy mode)
        </label>

        {/* Call Ringtone Picker (Classic, Chime, Pulse, or Custom Audio) */}
        <div style={{ display: "grid", gap: 8, paddingTop: 6, borderTop: "1px solid var(--border)" }}>
          <div style={{ fontWeight: 600, fontSize: "0.88rem" }}>📞 Incoming Call Ringtone</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <select
              className="input"
              style={{ maxWidth: 220 }}
              value={notifPrefs.ringtone || "classic"}
              onChange={(e) => setNotifPrefs(saveNotifPrefs({ ringtone: e.target.value }))}
            >
              <option value="classic">Classic Phone Ring</option>
              <option value="chime">Melodic Chime</option>
              <option value="pulse">Modern Pulse</option>
              {notifPrefs.customRingtoneDataUrl && <option value="custom">Custom Ringtone</option>}
            </select>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                const stop = startIncomingRingtone(true);
                showToast("Playing ringtone preview...");
                setTimeout(stop, 2400);
              }}
            >
              ▶ Test Ringtone
            </button>
            <label className="btn btn-outline btn-sm" style={{ cursor: "pointer" }}>
              🎵 Upload Ringtone
              <input
                type="file"
                accept="audio/*"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 2 * 1024 * 1024) {
                    showToast("Custom ringtone must be under 2 MB.", "error");
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => {
                    const updated = saveNotifPrefs({
                      ringtone: "custom",
                      customRingtoneDataUrl: String(reader.result || ""),
                    });
                    setNotifPrefs(updated);
                    showToast("Custom ringtone saved!");
                  };
                  reader.readAsDataURL(file);
                }}
              />
            </label>
          </div>
        </div>
      </div>

      <form className="card" onSubmit={handleChangePassword} style={{ display: "grid", gap: 12 }}>
        <h3>🔒 Change Password</h3>
        <PasswordInput
          placeholder="Current Password"
          value={pwForm.current_password}
          onChange={(e) => setPwForm((p) => ({ ...p, current_password: e.target.value }))}
        />
        <PasswordInput
          placeholder="New Password (min 8 characters)"
          value={pwForm.new_password}
          onChange={(e) => setPwForm((p) => ({ ...p, new_password: e.target.value }))}
          autoComplete="new-password"
        />
        <PasswordInput
          placeholder="Confirm New Password"
          value={pwForm.confirm_password}
          onChange={(e) => setPwForm((p) => ({ ...p, confirm_password: e.target.value }))}
          autoComplete="new-password"
        />
        <button type="submit" className="btn btn-primary" style={{ width: "fit-content" }}>
          Update Password
        </button>
      </form>

      <div className="card">
        <h3 style={{ marginBottom: 10 }}>Find Friend by Phone Number</h3>
        <form onSubmit={handlePhoneLookup} style={{ display: "flex", gap: 8 }}>
          <input
            className="input"
            placeholder="+255712345678"
            value={phoneQuery}
            onChange={(e) => setPhoneQuery(e.target.value)}
          />
          <button type="submit" className="btn btn-outline">Search</button>
        </form>
        {discoveryResult && (
          <div style={{ marginTop: 12, fontSize: "0.9rem" }}>
            {discoveryResult.registered && discoveryResult.user ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                  padding: "10px 12px",
                  borderRadius: 12,
                  background: "var(--primary-light)",
                  border: "1px solid #d6d8f8",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <UserAvatar
                    src={discoveryResult.user.profile_picture_url}
                    name={discoveryResult.user.full_name}
                    size={38}
                  />
                  <div>
                    <div style={{ fontWeight: 700 }}>{discoveryResult.user.full_name}</div>
                    <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                      @{discoveryResult.user.username}
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Link
                    to={`/profile/${discoveryResult.user.username}`}
                    className="btn btn-outline btn-sm"
                  >
                    View Profile
                  </Link>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={async () => {
                      const uname = discoveryResult.user.username;
                      try {
                        const conv = await apiRequest(`/api/messaging/conversations/direct/${uname}/`, {
                          method: "POST",
                        });
                        navigate(`/chat/${conv.id}`);
                      } catch {
                        navigate(`/messages?request=${encodeURIComponent(uname)}`);
                      }
                    }}
                  >
                    Message
                  </button>
                </div>
              </div>
            ) : discoveryResult.restricted ? (
              <div style={{ color: "var(--muted)" }}>
                This user has restricted phone number discovery in their privacy settings.
              </div>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>
                <div>No registered account matches this number yet.</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setInviteOpen(true)}
                  >
                    🤝 Invite {phoneQuery} to TZChat
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={async () => {
                      const link = `${window.location.origin}/register${
                        user?.username ? `?ref=${encodeURIComponent(user.username)}` : ""
                      }`;
                      try {
                        await navigator.clipboard.writeText(link);
                        showToast("Invite link copied!");
                      } catch {
                        showToast("Copy failed.", "error");
                      }
                    }}
                  >
                    📋 Copy Invite Link
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>🤝 Invite Friends to TZChat</h3>
          <p style={{ fontSize: "0.84rem", color: "var(--muted)", marginTop: 4, marginBottom: 0 }}>
            Share your personal link via WhatsApp, SMS, Email, or copy it to invite someone to TZChat.
          </p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setInviteOpen(true)}>
          🤝 Invite Someone
        </button>
      </div>

      <InviteModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        initialContact={phoneQuery}
      />

      <div className="card">
        <h3 style={{ marginBottom: 10 }}>Blocked Users ({blocked.length})</h3>
        {blocked.length === 0 ? (
          <p style={{ color: "var(--muted)" }}>You have not blocked anyone.</p>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {blocked.map((b) => (
              <div key={b.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span><strong>{b.full_name}</strong> (@{b.username})</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => handleUnblock(b.username)}>
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
