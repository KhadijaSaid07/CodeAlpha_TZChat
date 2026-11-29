// Real Phone / Desktop OS Push Notifications (VAPID Web Push + In-App Sound & Ringtones)
import { apiRequest } from "../api/client";

const PREFS_KEY = "tzchat_notif_prefs";

const DEFAULT_PREFS = {
  osPushEnabled: true,
  soundEnabled: true,
  hidePreview: false,
  ringtone: "classic", // classic | chime | pulse | custom
  customRingtoneDataUrl: "",
};

export function getNotifPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveNotifPrefs(partial) {
  const next = { ...getNotifPrefs(), ...partial };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function playNotificationChime() {
  try {
    const prefs = getNotifPrefs();
    if (!prefs.soundEnabled) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // Ignore autoplay restrictions before user interaction
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

/**
 * Subscribe this browser/Android PWA to server-side VAPID Web Push so
 * notifications arrive even when the browser is completely closed.
 */
export async function subscribeBrowserToWebPush() {
  try {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window) ||
      Notification.permission !== "granted"
    ) {
      return false;
    }
    const cfg = await apiRequest("/api/messaging/push/subscribe/");
    const vapidKey = (cfg?.vapid_public_key || "").trim();
    if (!vapidKey) return false;

    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      });
    }
    const jsonSub = sub.toJSON();
    await apiRequest("/api/messaging/push/subscribe/", {
      method: "POST",
      body: JSON.stringify(jsonSub),
    });
    return true;
  } catch {
    return false;
  }
}

export async function requestOsNotificationPermission() {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  let perm = Notification.permission;
  if (perm !== "granted") {
    try {
      perm = await Notification.requestPermission();
    } catch {
      return "denied";
    }
  }
  if (perm === "granted") {
    subscribeBrowserToWebPush();
  }
  return perm;
}

export async function showOsNotification({
  title,
  body,
  url = "/messages",
  tag = "tzchat-notif",
  highPriority = false,
}) {
  const prefs = getNotifPrefs();
  if (!highPriority) playNotificationChime();

  if (!prefs.osPushEnabled) return;
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  const finalBody =
    prefs.hidePreview && !highPriority ? "New message on TZChat" : body || "New notification";
  const options = {
    body: finalBody,
    icon: "/tz-icon-192.png",
    badge: "/tz-badge-96.png",
    tag,
    renotify: true,
    requireInteraction: Boolean(highPriority),
    vibrate: highPriority ? [400, 200, 400, 200, 400] : [180],
    data: { url },
  };

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.showNotification) {
        await reg.showNotification(title || "TZChat", options);
        return;
      }
    }
    const n = new Notification(title || "TZChat", options);
    n.onclick = () => {
      window.focus();
      window.location.href = url;
      n.close();
    };
  } catch {
    // Ignore OS notification errors
  }
}

/**
 * Starts a repeating incoming phone ringtone (Classic, Chime, Pulse, or Custom audio)
 * plus mobile vibration. Returns a stop() function.
 */
export function startIncomingRingtone(forcePlay = false) {
  const prefs = getNotifPrefs();
  if (!forcePlay && !prefs.soundEnabled) return () => {};

  let stopped = false;
  let customAudio = null;
  let intervalId = null;

  const vibrateOnce = () => {
    try {
      if (navigator.vibrate) navigator.vibrate([380, 180, 380]);
    } catch {
      // Ignore vibration unsupported
    }
  };

  if (prefs.ringtone === "custom" && prefs.customRingtoneDataUrl) {
    try {
      customAudio = new Audio(prefs.customRingtoneDataUrl);
      customAudio.loop = true;
      customAudio.play().catch(() => {});
      vibrateOnce();
      intervalId = setInterval(vibrateOnce, 2200);
    } catch {
      customAudio = null;
    }
  }

  if (!customAudio) {
    const playPattern = () => {
      if (stopped) return;
      vibrateOnce();
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const style = prefs.ringtone || "classic";

        const playTone = (freq, start, dur, vol = 0.12) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = style === "pulse" ? "triangle" : "sine";
          osc.frequency.setValueAtTime(freq, now + start);
          gain.gain.setValueAtTime(vol, now + start);
          gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + start);
          osc.stop(now + start + dur);
        };

        if (style === "chime") {
          playTone(659.25, 0.0, 0.25);
          playTone(783.99, 0.22, 0.25);
          playTone(1046.5, 0.44, 0.42);
        } else if (style === "pulse") {
          playTone(520, 0.0, 0.18);
          playTone(660, 0.22, 0.18);
          playTone(520, 0.44, 0.18);
          playTone(660, 0.66, 0.28);
        } else {
          // Classic dual-tone phone ring
          playTone(440, 0.0, 0.42, 0.09);
          playTone(480, 0.0, 0.42, 0.09);
          playTone(440, 0.52, 0.42, 0.09);
          playTone(480, 0.52, 0.42, 0.09);
        }
      } catch {
        // Ignore autoplay restrictions
      }
    };
    playPattern();
    intervalId = setInterval(playPattern, 2300);
  }

  return () => {
    stopped = true;
    if (intervalId) clearInterval(intervalId);
    if (customAudio) {
      customAudio.pause();
      customAudio.currentTime = 0;
    }
    try {
      if (navigator.vibrate) navigator.vibrate(0);
    } catch {
      // Ignore
    }
  };
}

/**
 * Outbound caller ringback tone (plays only when recipient is online & ringing).
 */
export function startOutboundRingback() {
  let stopped = false;
  const playOnce = () => {
    if (stopped) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [440, 480].forEach((freq) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.05, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.92);
      });
    } catch {
      // Ignore
    }
  };
  playOnce();
  const id = setInterval(playOnce, 2800);
  return () => {
    stopped = true;
    clearInterval(id);
  };
}
