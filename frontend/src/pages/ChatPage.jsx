import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { apiRequest, apiUrl, getAccessToken, uploadWithProgress, wsUrl } from "../api/client";
import CameraCaptureModal from "../components/CameraCaptureModal";
import ChatExtrasPanel, { QUICK_REACTIONS } from "../components/ChatExtrasPanel";
import ChatWallpaperModal, {
  getWallpaperStyle,
  loadChatWallpaper,
} from "../components/ChatWallpaperModal";
import GroupManagePanel from "../components/GroupManagePanel";
import { MicIcon, PaperclipIcon, SendIcon } from "../components/NavIcons";
import UserAvatar from "../components/UserAvatar";
import { useAuth } from "../context/AuthContext";
import { useCall } from "../context/CallContext";
import {
  decryptFromPeer,
  encryptForPeer,
  ensureDeviceKeyPair,
  isEncryptedEnvelope,
} from "../utils/e2ee";
import {
  compressImageFile,
  directUploadToCloudinary,
  formatFileSize,
  getAuthAttachmentUrl,
} from "../utils/mediaUpload";
import {
  cacheGet,
  cacheSet,
  getOfflineOutbox,
  queueOfflineMessage,
  removeOfflineMessage,
} from "../utils/offlineDb";

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function getDateKey(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function formatChatDateLabel(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((startOfToday - startOfMsg) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

const SENDER_COLORS = ["#4f46e5", "#0d9488", "#d97706", "#db2777", "#2563eb", "#7c3aed"];
function getSenderColor(senderId) {
  const idx = Math.abs(Number(senderId) || 0) % SENDER_COLORS.length;
  return SENDER_COLORS[idx];
}

function getFileBadge(url) {
  const clean = (url || "").split("?")[0];
  const ext = (clean.split(".").pop() || "FILE").toUpperCase();
  const map = {
    PDF: { label: "PDF Document", color: "#e11d48" },
    DOC: { label: "Word Document", color: "#2563eb" },
    DOCX: { label: "Word Document", color: "#2563eb" },
    XLS: { label: "Excel Spreadsheet", color: "#0d9488" },
    XLSX: { label: "Excel Spreadsheet", color: "#0d9488" },
    CSV: { label: "CSV Spreadsheet", color: "#0d9488" },
    PPT: { label: "PowerPoint", color: "#ea580c" },
    PPTX: { label: "PowerPoint", color: "#ea580c" },
    TXT: { label: "Text File", color: "#475569" },
    ZIP: { label: "ZIP Archive", color: "#7c3aed" },
  };
  return map[ext] || { label: `${ext.slice(0, 6)} File`, color: "#4f46e5" };
}

function renderMessageWithMentions(text, isMe) {
  if (!text) return null;
  const parts = text.split(/(@[A-Za-z][A-Za-z0-9_]{1,29})/g);
  return parts.map((part, i) => {
    if (part.startsWith("@") && part.length > 2) {
      const uname = part.slice(1);
      return (
        <Link
          key={i}
          to={`/profile/${uname}`}
          style={{
            color: isMe ? "#fde68a" : "var(--primary)",
            fontWeight: 700,
            textDecoration: "underline",
          }}
        >
          {part}
        </Link>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

export default function ChatPage() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { startCall } = useCall();
  const [conversation, setConversation] = useState(null);
  const [groupInfo, setGroupInfo] = useState(null);
  const [showGroupPanel, setShowGroupPanel] = useState(false);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [attachment, setAttachment] = useState(null);
  const [replyTo, setReplyTo] = useState(null);
  const [typingUser, setTypingUser] = useState("");
  const [lightboxMedia, setLightboxMedia] = useState(null); // { type: "image" | "video", url }
  const [selectMode, setSelectMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState([]);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [editingMsg, setEditingMsg] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const [showExtras, setShowExtras] = useState(false);
  const [extrasTab, setExtrasTab] = useState("emoji");
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [showWallpaperModal, setShowWallpaperModal] = useState(false);
  const [wallpaper, setWallpaper] = useState(() => loadChatWallpaper(id));
  const [forwardMsg, setForwardMsg] = useState(null);
  const [forwardConvs, setForwardConvs] = useState([]);
  const [forwardSelectedIds, setForwardSelectedIds] = useState([]);
  const [forwarding, setForwarding] = useState(false);
  const [forwardNotice, setForwardNotice] = useState("");
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );
  const [reactingMsgId, setReactingMsgId] = useState(null);
  const [expandReactPicker, setExpandReactPicker] = useState(false);
  const [peerPublicKey, setPeerPublicKey] = useState(null);
  const [decryptedMap, setDecryptedMap] = useState({});
  const [error, setError] = useState("");
  const docInputRef = useRef(null);
  const mediaInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const audioInputRef = useRef(null);

  // @mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState(null);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceFile, setVoiceFile] = useState(null);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState(null);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordTimerRef = useRef(null);

  const wsRef = useRef(null);
  const listRef = useRef(null);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const messagesRef = useRef([]);
  const shouldAutoScrollRef = useRef(true);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Publish own E2EE public key once and fetch peer's public key for 1-to-1 private chats
  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    (async () => {
      const kp = await ensureDeviceKeyPair(user.id);
      if (kp?.publicKeyJwk) {
        apiRequest("/api/messaging/keys/me/", {
          method: "PUT",
          body: JSON.stringify({ public_key_jwk: kp.publicKeyJwk }),
        }).catch(() => {});
      }
      if (conversation?.conversation_type === "direct") {
        const peer = conversation.participants?.find((p) => p.id !== user.id);
        if (peer?.id) {
          try {
            const keyData = await apiRequest(`/api/messaging/keys/${peer.id}/`);
            if (active) setPeerPublicKey(keyData?.public_key_jwk || null);
          } catch {
            if (active) setPeerPublicKey(null);
          }
        }
      } else if (active) {
        setPeerPublicKey(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [user?.id, conversation?.id, conversation?.conversation_type]);

  // Transparently decrypt any E2EE envelopes on-device
  useEffect(() => {
    if (!user?.id) return;
    const encryptedMsgs = messages.filter(
      (m) =>
        !m.is_deleted &&
        isEncryptedEnvelope(m.content) &&
        (decryptedMap[m.id] === undefined || decryptedMap[m.id] === null)
    );
    if (encryptedMsgs.length === 0) return;
    let active = true;
    (async () => {
      const updates = {};
      for (const m of encryptedMsgs) {
        const isMine = (m.sender?.id ?? m.sender_id) === user.id;
        const plain = await decryptFromPeer(user.id, peerPublicKey, m.content, isMine);
        if (plain !== null) {
          updates[m.id] = plain;
        }
      }
      if (active && Object.keys(updates).length > 0) {
        setDecryptedMap((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => {
      active = false;
    };
  }, [messages, peerPublicKey, user?.id]);

  async function markConversationRead() {
    try {
      await apiRequest(`/api/messaging/conversations/${id}/read/`, { method: "POST" });
      window.dispatchEvent(new Event("user-notif-updated"));
    } catch {
      // Ignore transient read errors
    }
  }

  useEffect(() => {
    setWallpaper(loadChatWallpaper(id));
    setShowGroupPanel(false);
    setGroupInfo(null);
    setHasMoreHistory(false);
    setEditingMsg(null);
    shouldAutoScrollRef.current = true;

    let cancelled = false;
    let reconnectTimer = null;
    let reconnectAttempt = 0;

    async function loadMessages() {
      try {
        const [convData, msgData, pendingOutbox] = await Promise.all([
          apiRequest(`/api/messaging/conversations/${id}/`),
          apiRequest(`/api/messaging/conversations/${id}/messages/?limit=30`),
          getOfflineOutbox(id),
        ]);
        if (cancelled) return;
        const confirmed = msgData.results || [];
        setConversation(convData);
        setMessages([...confirmed, ...(pendingOutbox || [])]);
        setHasMoreHistory(Boolean(msgData.has_more));
        cacheSet(`conv_${id}`, convData);
        cacheSet(`msgs_${id}`, confirmed);
        if (convData?.conversation_type === "group" && convData?.group_id) {
          apiRequest(`/api/groups/${convData.group_id}/`)
            .then((g) => !cancelled && setGroupInfo(g))
            .catch(() => {});
        }
        await markConversationRead();
      } catch (err) {
        if (cancelled) return;
        const [cachedConv, cachedMsgs, pendingOutbox] = await Promise.all([
          cacheGet(`conv_${id}`),
          cacheGet(`msgs_${id}`),
          getOfflineOutbox(id),
        ]);
        if (cachedConv || (Array.isArray(cachedMsgs) && cachedMsgs.length > 0)) {
          if (cachedConv) setConversation(cachedConv);
          setMessages([...(cachedMsgs || []), ...(pendingOutbox || [])]);
        } else {
          setError(err.message);
        }
      }
    }
    loadMessages();

    // Sync offline queued messages automatically whenever internet returns
    async function flushOfflineOutbox() {
      setIsOffline(false);
      const queued = await getOfflineOutbox(id);
      for (const item of queued) {
        try {
          const formData = new FormData();
          formData.append("content", item.content || "");
          formData.append("client_id", item.clientId);
          if (item.reply_to) formData.append("reply_to", item.reply_to);
          const created = await apiRequest(`/api/messaging/conversations/${id}/messages/`, {
            method: "POST",
            body: formData,
          });
          await removeOfflineMessage(item.clientId);
          if (!cancelled) {
            setMessages((prev) => {
              const withoutTemp = prev.filter((m) => m.id !== item.clientId);
              return withoutTemp.some((m) => m.id === created.id)
                ? withoutTemp
                : [...withoutTemp, created];
            });
          }
        } catch {
          // Keep in outbox for next retry
        }
      }
    }
    const handleOffline = () => setIsOffline(true);
    window.addEventListener("online", flushOfflineOutbox);
    window.addEventListener("offline", handleOffline);
    if (navigator.onLine) {
      flushOfflineOutbox();
    }

    // Lightweight incremental sync fallback (?after=<lastId>) every 6s
    const pollInterval = setInterval(async () => {
      try {
        const realMsgs = messagesRef.current.filter((m) => typeof m.id === "number");
        const lastRealId = realMsgs.length > 0 ? realMsgs[realMsgs.length - 1].id : null;
        const url = lastRealId
          ? `/api/messaging/conversations/${id}/messages/?after=${lastRealId}&limit=50`
          : `/api/messaging/conversations/${id}/messages/?limit=30`;
        const msgData = await apiRequest(url);
        if (cancelled || !Array.isArray(msgData?.results) || msgData.results.length === 0) return;

        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const fresh = msgData.results.filter((m) => !existingIds.has(m.id));
          if (fresh.length === 0) return prev;
          const pendingOnly = prev.filter((m) => m._pending || m._failed);
          const confirmed = prev.filter((m) => !m._pending && !m._failed);
          return [...confirmed, ...fresh, ...pendingOnly];
        });

        const hasUnreadIncoming = msgData.results.some(
          (m) => (m.sender?.id ?? m.sender_id) !== user?.id && m.status !== "read"
        );
        if (hasUnreadIncoming) {
          markConversationRead();
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 6000);

    function connectWebSocket() {
      if (cancelled) return;
      const token = getAccessToken();
      if (!token) return;
      const ws = new WebSocket(wsUrl(`/ws/chat/${id}/?token=${token}`));
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttempt = 0;
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "chat_message" && data.message) {
            setMessages((prev) => {
              if (prev.some((m) => m.id === data.message.id)) return prev;
              // Replace matching optimistic message by client_id if present
              const cleaned = data.message.client_id
                ? prev.filter((m) => m.id !== data.message.client_id)
                : prev;
              return [...cleaned, data.message];
            });
            if ((data.message.sender?.id ?? data.message.sender_id) !== user?.id) {
              markConversationRead();
            }
          } else if (data.type === "message_updated" && data.message) {
            setMessages((prev) =>
              prev.map((m) => (m.id === data.message.id ? { ...m, ...data.message } : m))
            );
          } else if (data.type === "message_deleted" && data.message_id) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === data.message_id ? { ...m, is_deleted: true, content: "" } : m
              )
            );
          } else if (data.type === "message_reaction" && data.message_id) {
            const nextList = (data.reactions || []).map((r) => ({
              ...r,
              reacted_by_me: Array.isArray(r.users) && r.users.includes(user?.username),
            }));
            setMessages((prev) =>
              prev.map((m) => (m.id === data.message_id ? { ...m, reactions: nextList } : m))
            );
          } else if (data.type === "read_receipt" && data.username !== user?.username) {
            setMessages((prev) =>
              prev.map((m) =>
                (m.sender?.id ?? m.sender_id) === user?.id && m.status !== "read"
                  ? { ...m, status: "read" }
                  : m
              )
            );
          } else if (data.type === "typing" && data.username !== user?.username) {
            setTypingUser(data.is_typing ? `${data.username} is typing...` : "");
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (cancelled || reconnectAttempt >= 3) return;
        const delayMs = Math.min(8000, 1500 * Math.pow(2, reconnectAttempt));
        reconnectAttempt += 1;
        reconnectTimer = setTimeout(connectWebSocket, delayMs);
      };
    }

    connectWebSocket();

    return () => {
      cancelled = true;
      window.removeEventListener("online", flushOfflineOutbox);
      window.removeEventListener("offline", handleOffline);
      clearInterval(pollInterval);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        const activeWs = wsRef.current;
        if (activeWs.readyState === WebSocket.CONNECTING) {
          activeWs.onopen = () => activeWs.close();
        } else {
          activeWs.close();
        }
      }
      stopTracks();
    };
  }, [id, user?.id, user?.username]);

  async function loadOlderMessages() {
    if (loadingOlder || !hasMoreHistory) return;
    const firstReal = messages.find((m) => typeof m.id === "number");
    if (!firstReal) return;

    const listEl = listRef.current;
    const prevScrollHeight = listEl ? listEl.scrollHeight : 0;
    const prevScrollTop = listEl ? listEl.scrollTop : 0;

    setLoadingOlder(true);
    shouldAutoScrollRef.current = false;
    try {
      const olderData = await apiRequest(
        `/api/messaging/conversations/${id}/messages/?before=${firstReal.id}&limit=30`
      );
      const olderList = olderData?.results || [];
      setHasMoreHistory(Boolean(olderData?.has_more));
      if (olderList.length > 0) {
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const uniqueOlder = olderList.filter((m) => !existingIds.has(m.id));
          return [...uniqueOlder, ...prev];
        });
        // Preserve exact scroll position after prepending older messages
        requestAnimationFrame(() => {
          if (listRef.current) {
            const delta = listRef.current.scrollHeight - prevScrollHeight;
            listRef.current.scrollTop = prevScrollTop + delta;
          }
        });
      }
    } catch {
      // Ignore transient pagination errors
    } finally {
      setLoadingOlder(false);
    }
  }

  function handleListScroll(e) {
    const el = e.currentTarget;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distFromBottom < 140;
    if (el.scrollTop < 60 && hasMoreHistory && !loadingOlder) {
      loadOlderMessages();
    }
  }

  useEffect(() => {
    if (shouldAutoScrollRef.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  function stopTracks() {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  }

  function clearVoicePreview() {
    if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
    setVoicePreviewUrl(null);
    setVoiceFile(null);
  }

  async function startRecording() {
    setError("");
    clearVoicePreview();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording is not supported in this browser. You can still attach an audio file.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mimeCandidates = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg;codecs=opus",
      ];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stopTracks();
        if (audioChunksRef.current.length === 0) return;
        const mimeType = recorder.mimeType || chosenMime || "audio/webm";
        const ext = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: mimeType });
        setVoiceFile(file);
        setVoicePreviewUrl(URL.createObjectURL(blob));
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      stopTracks();
      setError("Microphone permission was denied. Please allow microphone access to record voice messages.");
    }
  }

  function stopRecording() {
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    } else {
      stopTracks();
    }
  }

  function cancelRecording() {
    audioChunksRef.current = [];
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.onstop = () => stopTracks();
      mediaRecorderRef.current.stop();
    } else {
      stopTracks();
    }
    setRecordSeconds(0);
  }

  function handleTyping(val) {
    setText(val);
    // Detect @mention at end of current text
    const match = val.match(/(?:^|\s)@([A-Za-z0-9_]*)$/);
    setMentionQuery(match ? match[1].toLowerCase() : null);

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "typing", is_typing: Boolean(val.trim()) }));
    }
  }

  function insertMention(username) {
    const updated = text.replace(/(^|\s)@[A-Za-z0-9_]*$/, `$1@${username} `);
    setText(updated);
    setMentionQuery(null);
    inputRef.current?.focus();
  }

  async function sendOrRetryPayload(tempId, payload) {
    const { contentText, replyToId, fileObj, fileType } = payload;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === tempId ? { ...m, _pending: true, _failed: false, _error: "", _progress: fileObj ? 5 : 50 } : m
      )
    );

    try {
      let uploadFile = fileObj;
      if (uploadFile && fileType === "image") {
        uploadFile = await compressImageFile(uploadFile);
      }

      let wireContent = contentText;
      let isEncryptedFlag = false;
      if (
        conversation?.conversation_type === "direct" &&
        peerPublicKey &&
        contentText &&
        !uploadFile
      ) {
        const encrypted = await encryptForPeer(user?.id, peerPublicKey, contentText);
        if (encrypted) {
          wireContent = encrypted;
          isEncryptedFlag = true;
        }
      }

      let directMeta = null;
      if (uploadFile) {
        directMeta = await directUploadToCloudinary(uploadFile, fileType, (pct) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === tempId ? { ...m, _progress: pct } : m))
          );
        });
      }

      const formData = new FormData();
      formData.append("content", wireContent);
      formData.append("client_id", tempId);
      if (isEncryptedFlag) formData.append("is_encrypted", "true");
      if (replyToId) formData.append("reply_to", replyToId);
      if (directMeta) {
        formData.append("cloudinary_ref", directMeta.cloudinary_ref);
        formData.append("original_name", directMeta.original_name);
        formData.append("file_size", String(directMeta.file_size));
        formData.append("mime_type", directMeta.mime_type);
        formData.append("file_type", fileType);
      } else if (uploadFile) {
        formData.append("attachment", uploadFile);
        formData.append("file_type", fileType);
      }

      const created =
        uploadFile && !directMeta
          ? await uploadWithProgress(`/api/messaging/conversations/${id}/messages/`, formData, (pct) => {
              setMessages((prev) =>
                prev.map((m) => (m.id === tempId ? { ...m, _progress: pct } : m))
              );
            })
          : await apiRequest(`/api/messaging/conversations/${id}/messages/`, {
              method: "POST",
              body: formData,
            });

      if (created?.id && contentText) {
        setDecryptedMap((prev) => ({ ...prev, [created.id]: contentText }));
      }
      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== tempId);
        return withoutTemp.some((m) => m.id === created.id) ? withoutTemp : [...withoutTemp, created];
      });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId
            ? { ...m, _pending: false, _failed: true, _error: err.message || "Failed to send" }
            : m
        )
      );
      setError(err.message);
    }
  }

  async function handleSend(e) {
    e.preventDefault();
    const activeAttachment = voiceFile || attachment;
    const contentText = text.trim();
    if (!contentText && !activeAttachment) return;
    setError("");
    setMentionQuery(null);

    let fType = "image";
    if (activeAttachment) {
      const fname = (activeAttachment.name || "").toLowerCase();
      fType =
        voiceFile ||
        activeAttachment.type.startsWith("audio/") ||
        /\.(mp3|wav|m4a|ogg|aac)$/.test(fname)
          ? "audio"
          : activeAttachment.type.startsWith("image/") ||
            /\.(jpg|jpeg|png|gif|webp|bmp)$/.test(fname)
          ? "image"
          : activeAttachment.type.startsWith("video/") ||
            /\.(mp4|mov|webm|m4v|3gp|mkv)$/.test(fname)
          ? "video"
          : "file";
    }

    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const payload = {
      contentText,
      replyToId: replyTo?.id || null,
      fileObj: activeAttachment || null,
      fileType: fType,
    };

    const optimisticMsg = {
      id: tempId,
      conversation: Number(id),
      sender: { id: user?.id, username: user?.username, full_name: user?.full_name },
      reply_to: replyTo?.id || null,
      content: contentText,
      status: "sending",
      is_deleted: false,
      attachments: [],
      created_at: new Date().toISOString(),
      _pending: true,
      _failed: false,
      _progress: activeAttachment ? 5 : 40,
      _fileName: activeAttachment?.name || "",
      _fileSize: activeAttachment?.size || 0,
      _retryPayload: payload,
    };

    shouldAutoScrollRef.current = true;
    setMessages((prev) => [...prev, optimisticMsg]);
    setText("");
    setAttachment(null);
    clearVoicePreview();
    setReplyTo(null);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "typing", is_typing: false }));
    }

    // If user is offline and sending text, persist to IndexedDB outbox for auto-sync
    if (typeof navigator !== "undefined" && !navigator.onLine && !activeAttachment) {
      await queueOfflineMessage({
        ...optimisticMsg,
        clientId: tempId,
        conversationId: Number(id),
        _offlineQueued: true,
        _pending: false,
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId ? { ...m, _pending: false, _offlineQueued: true, _progress: 0 } : m
        )
      );
      return;
    }

    await sendOrRetryPayload(tempId, payload);
  }

  async function handleToggleReaction(msgId, emoji) {
    setReactingMsgId(null);
    if (typeof msgId !== "number") return;
    try {
      const res = await apiRequest(`/api/messaging/messages/${msgId}/react/`, {
        method: "POST",
        body: JSON.stringify({ emoji }),
      });
      if (Array.isArray(res?.reactions)) {
        setMessages((prev) =>
          prev.map((m) => (m.id === msgId ? { ...m, reactions: res.reactions } : m))
        );
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSendSpecialMessage(messageType, metadata, fallbackContent = "") {
    setError("");
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      const created = await apiRequest(`/api/messaging/conversations/${id}/messages/`, {
        method: "POST",
        body: JSON.stringify({
          message_type: messageType,
          metadata,
          content: fallbackContent,
          client_id: tempId,
          reply_to: replyTo?.id || null,
        }),
      });
      shouldAutoScrollRef.current = true;
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
      setReplyTo(null);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleMessageContact(username) {
    if (!username) return;
    try {
      const conv = await apiRequest(`/api/messaging/conversations/direct/${username}/`, {
        method: "POST",
      });
      if (conv?.id) {
        navigate(`/chat/${conv.id}`);
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSaveEdit(e) {
    e.preventDefault();
    const trimmed = editDraft.trim();
    if (!editingMsg || !trimmed) return;
    try {
      let contentToSend = trimmed;
      if (
        conversation?.conversation_type === "direct" &&
        peerPublicKey &&
        user?.id &&
        isEncryptedEnvelope(editingMsg.content)
      ) {
        const encrypted = await encryptForPeer(user.id, peerPublicKey, trimmed);
        if (encrypted) contentToSend = encrypted;
      }
      const updated = await apiRequest(`/api/messaging/messages/${editingMsg.id}/`, {
        method: "PATCH",
        body: JSON.stringify({ content: contentToSend }),
      });
      setDecryptedMap((prev) => ({ ...prev, [updated.id]: trimmed }));
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)));
      setEditingMsg(null);
      setEditDraft("");
    } catch (err) {
      setError(err.message);
    }
  }

  async function openForwardModal(msg) {
    setForwardMsg(msg);
    setForwardSelectedIds([]);
    setForwardNotice("");
    try {
      const list = await apiRequest("/api/messaging/conversations/");
      setForwardConvs(Array.isArray(list) ? list : []);
    } catch {
      setForwardConvs([]);
    }
  }

  async function handleConfirmForward() {
    if (!forwardMsg || forwardSelectedIds.length === 0) return;
    setForwarding(true);
    try {
      const plainText = isEncryptedEnvelope(forwardMsg.content)
        ? decryptedMap[forwardMsg.id] || ""
        : forwardMsg.content || "";
      await apiRequest(`/api/messaging/messages/${forwardMsg.id}/forward/`, {
        method: "POST",
        body: JSON.stringify({
          target_conversation_ids: forwardSelectedIds,
          content: plainText,
        }),
      });
      setForwardMsg(null);
      setForwardSelectedIds([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setForwarding(false);
    }
  }

  async function handleExternalShare(msg) {
    const plainText = isEncryptedEnvelope(msg.content)
      ? decryptedMap[msg.id] || ""
      : msg.content || "";
    const firstAtt = msg.attachments?.[0];
    const shareUrl = firstAtt ? getAuthAttachmentUrl(firstAtt, false) : window.location.href;
    const shareText = plainText || firstAtt?.original_name || "Shared from TZChat";
    try {
      if (navigator.share) {
        await navigator.share({ title: "Shared from TZChat", text: shareText, url: shareUrl });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(plainText ? `${plainText}\n${shareUrl}` : shareUrl);
        setForwardNotice("Copied to clipboard!");
      }
    } catch {
      // User cancelled share sheet
    }
  }

  async function handleDeleteMessage(msgId) {
    try {
      await apiRequest(`/api/messaging/messages/${msgId}/`, { method: "DELETE" });
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, is_deleted: true, content: "" } : m))
      );
    } catch (err) {
      setError(err.message);
    }
  }

  function toggleSelectMsg(msgId) {
    setSelectedMsgIds((prev) =>
      prev.includes(msgId) ? prev.filter((x) => x !== msgId) : [...prev, msgId]
    );
  }

  async function handleClearMessages(clearAll = false) {
    if (!clearAll && selectedMsgIds.length === 0) return;
    try {
      const res = await apiRequest(`/api/messaging/conversations/${id}/clear/`, {
        method: "POST",
        body: JSON.stringify(clearAll ? {} : { message_ids: selectedMsgIds }),
      });
      const cleared = new Set(res?.cleared_ids || selectedMsgIds);
      setMessages((prev) =>
        prev.map((m) => (cleared.has(m.id) ? { ...m, is_deleted: true, content: "" } : m))
      );
      setSelectedMsgIds([]);
      setSelectMode(false);
    } catch (err) {
      setError(err.message);
    }
  }

  const isGroup = conversation?.conversation_type === "group";
  const isGroupAdmin =
    isGroup && (groupInfo?.my_role === "owner" || groupInfo?.my_role === "admin");
  const otherUser =
    conversation?.conversation_type === "direct"
      ? conversation.participants?.find((p) => p.id !== user?.id) || conversation.participants?.[0]
      : null;

  const chatTitle = isGroup
    ? groupInfo?.name || conversation?.group_name || "Group Chat"
    : otherUser
    ? otherUser.full_name
    : "Chat";

  const otherParticipants = (conversation?.participants || []).filter((p) => p.id !== user?.id);
  const canStartCall = otherParticipants.length > 0;

  function startCallIfAllowed(type, autoJoin = false) {
    if (!canStartCall && !autoJoin) {
      setError("You cannot call yourself. Add at least one other member to start a call.");
      return;
    }
    setError("");
    startCall({
      conversationId: Number(id),
      callType: type,
      chatTitle,
      participants: conversation?.participants || [],
      isPeerOnline: isGroup
        ? Boolean(otherParticipants.some((p) => p.is_online))
        : Boolean(otherUser?.is_online),
      autoJoin,
    });
  }

  // Auto-join incoming call when navigated via ?call=audio|video&autojoin=1
  useEffect(() => {
    const c = searchParams.get("call");
    if ((c === "audio" || c === "video") && conversation?.id) {
      startCallIfAllowed(c, searchParams.get("autojoin") === "1");
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, conversation?.id]);
  const chatSubtitle = isGroup
    ? `${groupInfo?.members_count ?? conversation?.participants?.length ?? 0} participants`
    : otherUser
    ? `${otherUser.is_online ? "● Active now" : "Offline"} · @${otherUser.username}`
    : "";

  const groupImgSrc = groupInfo?.group_image || conversation?.group_image;

  const mentionCandidates =
    mentionQuery !== null
      ? (conversation?.participants || []).filter(
          (p) =>
            p.id !== user?.id &&
            (p.username.toLowerCase().includes(mentionQuery) ||
              (p.full_name || "").toLowerCase().includes(mentionQuery))
        )
      : [];

  return (
    <div className="chat-shell">
      {/* Top Chat Header */}
      <div
        style={{
          background: "var(--brand-gradient)",
          color: "#fff",
          padding: "11px 16px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
        }}
      >
        <div
          style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, cursor: isGroup ? "pointer" : "default", flex: 1 }}
          onClick={() => isGroup && groupInfo && setShowGroupPanel((v) => !v)}
        >
          <Link
            to="/messages"
            style={{ color: "#fff", fontSize: "1.1rem", fontWeight: 700, padding: "4px 6px", flexShrink: 0 }}
            onClick={(e) => e.stopPropagation()}
            title="Back to Messages"
          >
            ←
          </Link>
          {isGroup ? (
            groupImgSrc ? (
              <img
                src={apiUrl(groupImgSrc)}
                alt={chatTitle}
                style={{ width: 38, height: 38, borderRadius: "50%", objectFit: "cover", border: "2px solid rgba(255,255,255,0.4)", flexShrink: 0 }}
              />
            ) : (
              <div
                className="avatar-circle"
                style={{ width: 38, height: 38, background: "rgba(255,255,255,0.22)", color: "#fff", flexShrink: 0 }}
              >
                {chatTitle.charAt(0).toUpperCase()}
              </div>
            )
          ) : (
            <UserAvatar src={otherUser?.profile_picture_url} name={chatTitle} size={38} />
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: "0.96rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {chatTitle}
            </div>
            <div style={{ fontSize: "0.76rem", opacity: 0.92, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {typingUser || chatSubtitle}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {!showGroupPanel && (
            <>
              <button
                type="button"
                onClick={() => startCallIfAllowed("audio")}
                disabled={!canStartCall}
                title={canStartCall ? "Start Audio Call" : "Add another member to call"}
                style={{
                  background: "rgba(255,255,255,0.18)",
                  color: "#fff",
                  border: "none",
                  width: 34,
                  height: 34,
                  borderRadius: "50%",
                  fontSize: "0.95rem",
                  cursor: canStartCall ? "pointer" : "not-allowed",
                  opacity: canStartCall ? 1 : 0.45,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                📞
              </button>
              <button
                type="button"
                onClick={() => startCallIfAllowed("video")}
                disabled={!canStartCall}
                title={canStartCall ? "Start Video Call (with live filters)" : "Add another member to call"}
                style={{
                  background: "rgba(255,255,255,0.18)",
                  color: "#fff",
                  border: "none",
                  width: 34,
                  height: 34,
                  borderRadius: "50%",
                  fontSize: "0.95rem",
                  cursor: canStartCall ? "pointer" : "not-allowed",
                  opacity: canStartCall ? 1 : 0.45,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                📹
              </button>
              <button
                type="button"
                onClick={() => setShowWallpaperModal(true)}
                title="Change Chat Background / Wallpaper"
                style={{
                  background: "rgba(255,255,255,0.18)",
                  color: "#fff",
                  border: "none",
                  width: 34,
                  height: 34,
                  borderRadius: "50%",
                  fontSize: "0.92rem",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                🎨
              </button>
              <button
                type="button"
                title={selectMode ? "Done selecting" : "Clear messages"}
                onClick={() => {
                  setSelectMode((v) => !v);
                  setSelectedMsgIds([]);
                }}
                style={{
                  background: selectMode ? "#fff" : "rgba(255,255,255,0.18)",
                  color: selectMode ? "var(--primary)" : "#fff",
                  border: "none",
                  padding: selectMode ? "6px 10px" : "0",
                  width: selectMode ? "auto" : 34,
                  height: 34,
                  borderRadius: 999,
                  fontSize: selectMode ? "0.76rem" : "0.9rem",
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {selectMode ? "Done" : "🧹"}
              </button>
            </>
          )}
          {isGroup && groupInfo && (
            <button
              type="button"
              title={showGroupPanel ? "Back to Chat" : "Group Info"}
              onClick={() => setShowGroupPanel((v) => !v)}
              style={{
                background: showGroupPanel ? "#fff" : "rgba(255,255,255,0.2)",
                color: showGroupPanel ? "var(--primary)" : "#fff",
                border: "none",
                padding: showGroupPanel ? "6px 10px" : "0",
                width: showGroupPanel ? "auto" : 34,
                height: 34,
                borderRadius: 999,
                fontSize: showGroupPanel ? "0.76rem" : "0.92rem",
                fontWeight: 700,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              {showGroupPanel ? "Chat" : "ℹ️"}
            </button>
          )}
        </div>
      </div>

      {selectMode && !showGroupPanel && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            padding: "8px 14px",
            background: "#eef0ff",
            borderBottom: "1px solid var(--border)",
            fontSize: "0.84rem",
          }}
        >
          <span style={{ fontWeight: 600, color: "var(--text)" }}>
            {selectedMsgIds.length > 0 ? `${selectedMsgIds.length} selected` : "Tap messages to clear"}
          </span>
          <div style={{ display: "flex", gap: 6 }}>
            {selectedMsgIds.length > 0 && (
              <button type="button" className="btn btn-danger btn-sm" onClick={() => handleClearMessages(false)}>
                Clear Selected ({selectedMsgIds.length})
              </button>
            )}
            <button type="button" className="btn btn-outline btn-sm" onClick={() => handleClearMessages(true)}>
              Clear All
            </button>
          </div>
        </div>
      )}

      {isOffline && (
        <div
          style={{
            background: "#fef3c7",
            color: "#92400e",
            padding: "7px 14px",
            fontSize: "0.8rem",
            fontWeight: 600,
            textAlign: "center",
            borderBottom: "1px solid #fde68a",
          }}
        >
          ⚡ You are offline - reading cached chat. New messages will sync automatically when internet returns.
        </div>
      )}

      {error && (
        <div className="alert alert-error" style={{ margin: "8px 12px 0" }}>
          {error}
        </div>
      )}

      {showGroupPanel && groupInfo ? (
        <div style={{ flex: 1, overflowY: "auto", padding: 12, background: "var(--bg)" }}>
          <GroupManagePanel
            group={groupInfo}
            onGroupUpdated={(updated) => {
              setGroupInfo(updated);
              setConversation((prev) =>
                prev ? { ...prev, group_name: updated.name, group_image: updated.group_image } : prev
              );
            }}
            onLeftGroup={() => navigate("/groups")}
            onClose={() => setShowGroupPanel(false)}
          />
        </div>
      ) : (
        <>
          {/* Clean Message List with Cursor Pagination */}
          <div
            ref={listRef}
            onScroll={handleListScroll}
            style={{
              flex: 1,
              overflowY: "auto",
              overflowX: "hidden",
              padding: "16px 14px",
              background: "var(--bg)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              ...getWallpaperStyle(wallpaper),
            }}
          >
            {hasMoreHistory && (
              <div style={{ textAlign: "center" }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={loadingOlder}
                  onClick={loadOlderMessages}
                  style={{ borderRadius: 999, fontSize: "0.78rem" }}
                >
                  {loadingOlder ? "Loading older messages..." : "↑ Load older messages"}
                </button>
              </div>
            )}
            {messages.length === 0 && (
              <div style={{ textAlign: "center", color: "var(--muted)", fontSize: "0.88rem", marginTop: 32 }}>
                No messages yet. Say hello or type @ to mention someone!
              </div>
            )}
            {messages.map((m, idx) => {
              const senderId = m.sender?.id ?? m.sender_id;
              const isMe = senderId === user?.id;
              const canDelete = (isMe || isGroupAdmin) && !m.is_deleted;
              const isSelected = selectedMsgIds.includes(m.id);
              const quoted = m.reply_to ? messages.find((x) => x.id === m.reply_to) : null;
              const quotedText = quoted
                ? isEncryptedEnvelope(quoted.content)
                  ? decryptedMap[quoted.id] || "Message"
                  : quoted.content
                : "";
              const senderAccent = getSenderColor(senderId);
              const currDateKey = getDateKey(m.created_at);
              const prevDateKey = idx > 0 ? getDateKey(messages[idx - 1].created_at) : "";
              const showDateDivider = currDateKey && currDateKey !== prevDateKey;

              return (
                <div key={m.id} style={{ display: "grid", gap: 10 }}>
                  {showDateDivider && (
                    <div style={{ display: "flex", justifyContent: "center", margin: "4px 0" }}>
                      <span
                        style={{
                          padding: "4px 12px",
                          borderRadius: 999,
                          background: "var(--card)",
                          color: "var(--text)",
                          border: "1px solid var(--border)",
                          fontSize: "0.74rem",
                          fontWeight: 700,
                          boxShadow: "0 1px 4px rgba(20, 18, 48, 0.12)",
                        }}
                      >
                        {formatChatDateLabel(m.created_at)}
                      </span>
                    </div>
                  )}
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-end",
                    gap: 8,
                    alignSelf: isMe ? "flex-end" : "flex-start",
                    maxWidth: "82%",
                  }}
                >
                  {selectMode && canDelete && (
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectMsg(m.id)}
                      style={{ width: 17, height: 17, accentColor: "var(--primary)", alignSelf: "center", flexShrink: 0 }}
                    />
                  )}
                  {!isMe && (
                    <UserAvatar
                      src={m.sender?.profile_picture_url}
                      name={m.sender?.full_name || m.sender?.username || "U"}
                      size={30}
                    />
                  )}
                  <div
                    style={{
                      background: isMe ? "var(--brand-gradient)" : "var(--card)",
                      color: isMe ? "#fff" : "var(--text)",
                      padding: "10px 14px",
                      borderRadius: isMe ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
                      border: isMe ? "none" : "1px solid var(--border)",
                      boxShadow: isMe
                        ? "0 4px 14px rgba(79, 70, 229, 0.2)"
                        : "0 2px 6px rgba(20, 19, 42, 0.08)",
                      overflowWrap: "anywhere",
                      wordBreak: "break-word",
                      minWidth: 130,
                      display: "grid",
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        fontSize: "0.73rem",
                        fontWeight: 700,
                        color: isMe ? "rgba(255,255,255,0.85)" : senderAccent,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <span>{isMe ? "You" : m.sender?.full_name || `@${m.sender?.username || m.sender_username}`}</span>
                      {m.metadata?.forwarded && (
                        <span style={{ fontSize: "0.68rem", opacity: 0.78, fontStyle: "italic" }}>
                          ↪ Forwarded
                        </span>
                      )}
                    </div>

                    {m.reply_to && (
                      <div
                        style={{
                          fontSize: "0.76rem",
                          padding: "6px 9px",
                          borderRadius: 9,
                          background: isMe ? "rgba(255,255,255,0.18)" : "var(--bg)",
                          borderLeft: `3px solid ${isMe ? "#fff" : senderAccent}`,
                        }}
                      >
                        <div style={{ fontWeight: 700, fontSize: "0.72rem" }}>
                          {quoted?.sender?.full_name || "Quoted message"}
                        </div>
                        <div style={{ opacity: 0.9 }}>{quotedText?.slice(0, 70) || "Attachment"}</div>
                      </div>
                    )}

                    {!m.is_deleted && m.message_type === "sticker" && m.metadata && (
                      <div
                        style={{
                          padding: "14px 18px",
                          borderRadius: 16,
                          background: m.metadata.bg || "var(--brand-gradient)",
                          color: "#fff",
                          display: "grid",
                          placeItems: "center",
                          gap: 4,
                          minWidth: 130,
                          textAlign: "center",
                          position: "relative",
                        }}
                      >
                        {m.metadata.is_gif && (
                          <span
                            style={{
                              position: "absolute",
                              top: 6,
                              right: 8,
                              fontSize: "0.6rem",
                              fontWeight: 800,
                              background: "rgba(0,0,0,0.32)",
                              padding: "1px 5px",
                              borderRadius: 6,
                            }}
                          >
                            GIF
                          </span>
                        )}
                        <span
                          className={m.metadata.anim ? `tz-gif-anim-${m.metadata.anim}` : ""}
                          style={{ fontSize: "2.4rem", lineHeight: 1 }}
                        >
                          {m.metadata.emoji || "✨"}
                        </span>
                        <span style={{ fontWeight: 800, fontSize: "0.86rem" }}>{m.metadata.label || "Sticker"}</span>
                      </div>
                    )}

                    {!m.is_deleted && m.message_type === "contact" && m.metadata && (
                      <div
                        style={{
                          padding: "10px 12px",
                          borderRadius: 12,
                          background: isMe ? "rgba(255,255,255,0.16)" : "#f4f3fb",
                          border: isMe ? "1px solid rgba(255,255,255,0.25)" : "1px solid var(--border)",
                          display: "grid",
                          gap: 8,
                          minWidth: 210,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <UserAvatar
                            src={m.metadata.profile_picture_url}
                            name={m.metadata.name || "Contact"}
                            size={38}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: "0.88rem" }}>{m.metadata.name}</div>
                            {m.metadata.username && (
                              <div style={{ fontSize: "0.75rem", opacity: 0.85 }}>@{m.metadata.username}</div>
                            )}
                            {m.metadata.phone && (
                              <div style={{ fontSize: "0.76rem", opacity: 0.9 }}>📞 {m.metadata.phone}</div>
                            )}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {m.metadata.username && (
                            <>
                              <Link
                                to={`/profile/${m.metadata.username}`}
                                style={{
                                  padding: "4px 10px",
                                  borderRadius: 999,
                                  background: isMe ? "#fff" : "var(--primary)",
                                  color: isMe ? "var(--primary)" : "#fff",
                                  fontSize: "0.74rem",
                                  fontWeight: 700,
                                }}
                              >
                                View Profile
                              </Link>
                              <button
                                type="button"
                                onClick={() => handleMessageContact(m.metadata.username)}
                                style={{
                                  padding: "4px 10px",
                                  borderRadius: 999,
                                  border: "none",
                                  background: isMe ? "rgba(255,255,255,0.22)" : "#e9e7f7",
                                  color: isMe ? "#fff" : "var(--primary)",
                                  fontSize: "0.74rem",
                                  fontWeight: 700,
                                  cursor: "pointer",
                                }}
                              >
                                Message
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )}

                    {(m.is_deleted || (m.content && m.message_type !== "sticker" && m.message_type !== "contact")) && (
                      <div style={{ fontSize: "0.93rem", lineHeight: 1.45 }}>
                        {m.is_deleted ? (
                          <em>Message deleted</em>
                        ) : (
                          renderMessageWithMentions(
                            isEncryptedEnvelope(m.content) ? decryptedMap[m.id] || "Loading..." : m.content,
                            isMe
                          )
                        )}
                      </div>
                    )}

                    {m._offlineQueued && (
                      <div style={{ fontSize: "0.72rem", opacity: 0.9, fontStyle: "italic" }}>
                        ⏳ Pending (offline) - will send automatically when online
                      </div>
                    )}

                    {/* Live Upload Progress Bar & Retry Controls for Optimistic Messages */}
                    {m._pending && (
                      <div style={{ display: "grid", gap: 4, fontSize: "0.74rem", opacity: 0.95 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {m._fileName ? `Uploading ${m._fileName}...` : "Sending..."}
                          </span>
                          <strong>{m._progress || 0}%</strong>
                        </div>
                        <div style={{ height: 5, borderRadius: 999, background: "rgba(255,255,255,0.22)", overflow: "hidden" }}>
                          <div
                            style={{
                              width: `${Math.max(8, m._progress || 0)}%`,
                              height: "100%",
                              background: "#fff",
                              transition: "width 0.15s ease",
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {m._failed && (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "6px 8px",
                          borderRadius: 8,
                          background: "rgba(239, 68, 68, 0.25)",
                          fontSize: "0.74rem",
                        }}
                      >
                        <span>Failed: {m._error || "Upload error"}</span>
                        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                          <button
                            type="button"
                            onClick={() => sendOrRetryPayload(m.id, m._retryPayload)}
                            style={{
                              background: "#fff",
                              color: "#b91c1c",
                              border: "none",
                              borderRadius: 999,
                              padding: "3px 9px",
                              fontWeight: 700,
                              cursor: "pointer",
                              fontSize: "0.72rem",
                            }}
                          >
                            ↻ Retry
                          </button>
                          <button
                            type="button"
                            onClick={() => setMessages((prev) => prev.filter((x) => x.id !== m.id))}
                            style={{
                              background: "rgba(255,255,255,0.2)",
                              color: "#fff",
                              border: "none",
                              borderRadius: 999,
                              padding: "3px 7px",
                              fontWeight: 700,
                              cursor: "pointer",
                              fontSize: "0.72rem",
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    )}

                    {!m.is_deleted &&
                      m.attachments?.map((att) => {
                        const fileUrl = apiUrl(att.file);
                        const isAud =
                          att.file_type === "audio" ||
                          /\.(mp3|wav|m4a|ogg|aac)(\?|$)/i.test(fileUrl);
                        const isImg =
                          !isAud &&
                          (att.file_type === "image" ||
                            /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(fileUrl));
                        const isVid =
                          !isAud &&
                          !isImg &&
                          (att.file_type === "video" ||
                            /\.(mp4|mov|webm|m4v)(\?|$)/i.test(fileUrl));
                        const docInfo = getFileBadge(fileUrl);

                        return (
                          <div key={att.id} style={{ display: "grid", gap: 6 }}>
                            {isAud ? (
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 8,
                                  padding: "6px 10px",
                                  borderRadius: 14,
                                  background: isMe ? "rgba(255,255,255,0.16)" : "#f4f3fb",
                                  maxWidth: 280,
                                }}
                              >
                                <span style={{ fontSize: "1.05rem", flexShrink: 0 }}>🎤</span>
                                <audio
                                  controls
                                  preload="metadata"
                                  src={fileUrl}
                                  style={{ width: 215, maxWidth: "100%", height: 34 }}
                                />
                              </div>
                            ) : isImg ? (
                              <div style={{ borderRadius: 12, overflow: "hidden", background: "rgba(0,0,0,0.08)", maxWidth: 320 }}>
                                <img
                                  src={fileUrl}
                                  alt="Shared photo"
                                  onClick={() => setLightboxMedia({ type: "image", url: fileUrl })}
                                  style={{ width: "100%", maxHeight: 260, objectFit: "cover", display: "block", cursor: "zoom-in" }}
                                />
                                <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 10px", background: isMe ? "rgba(0,0,0,0.22)" : "#f4f3fb", fontSize: "0.74rem" }}>
                                  <button
                                    type="button"
                                    onClick={() => setLightboxMedia({ type: "image", url: fileUrl })}
                                    style={{ background: "none", border: "none", color: isMe ? "#fff" : "var(--primary)", fontWeight: 600 }}
                                  >
                                    🔍 Fullscreen
                                  </button>
                                  <a
                                    href={fileUrl}
                                    download
                                    target="_blank"
                                    rel="noreferrer"
                                    style={{ color: isMe ? "#fff" : "var(--primary)", fontWeight: 600 }}
                                  >
                                    ⬇ Download
                                  </a>
                                </div>
                              </div>
                            ) : isVid ? (
                              <div style={{ borderRadius: 12, overflow: "hidden", background: "#09090f", maxWidth: 340 }}>
                                <video
                                  controls
                                  playsInline
                                  preload="metadata"
                                  src={fileUrl}
                                  style={{ width: "100%", maxHeight: 260, display: "block", objectFit: "contain", background: "#09090f" }}
                                />
                                <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 10px", background: isMe ? "rgba(0,0,0,0.3)" : "#f4f3fb", fontSize: "0.74rem" }}>
                                  <button
                                    type="button"
                                    onClick={() => setLightboxMedia({ type: "video", url: fileUrl })}
                                    style={{ background: "none", border: "none", color: isMe ? "#fff" : "var(--primary)", fontWeight: 600 }}
                                  >
                                    🔍 Watch Fullscreen
                                  </button>
                                  <a
                                    href={fileUrl}
                                    download
                                    target="_blank"
                                    rel="noreferrer"
                                    style={{ color: isMe ? "#fff" : "var(--primary)", fontWeight: 600 }}
                                  >
                                    ⬇ Download
                                  </a>
                                </div>
                              </div>
                            ) : (
                              /* Document Card (PDF, Word, Excel, PowerPoint, etc.) */
                              (() => {
                                const openUrl = getAuthAttachmentUrl(att, false);
                                const saveUrl = getAuthAttachmentUrl(att, true);
                                const displayName = att.original_name || docInfo.label;
                                const sizeText = formatFileSize(att.file_size);
                                return (
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "space-between",
                                      gap: 10,
                                      padding: "10px 12px",
                                      borderRadius: 12,
                                      background: isMe ? "rgba(255,255,255,0.16)" : "#f4f3fb",
                                      border: isMe ? "1px solid rgba(255,255,255,0.25)" : "1px solid var(--border)",
                                      minWidth: 220,
                                    }}
                                  >
                                    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                                      <span
                                        style={{
                                          width: 36,
                                          height: 36,
                                          borderRadius: 10,
                                          background: docInfo.color,
                                          color: "#fff",
                                          display: "inline-flex",
                                          alignItems: "center",
                                          justifyContent: "center",
                                          fontSize: "0.68rem",
                                          fontWeight: 800,
                                          flexShrink: 0,
                                        }}
                                      >
                                        {(displayName.split(".").pop() || "DOC").slice(0, 4).toUpperCase()}
                                      </span>
                                      <div style={{ minWidth: 0 }}>
                                        <div
                                          style={{
                                            fontWeight: 700,
                                            fontSize: "0.83rem",
                                            overflow: "hidden",
                                            textOverflow: "ellipsis",
                                            whiteSpace: "nowrap",
                                          }}
                                          title={displayName}
                                        >
                                          {displayName}
                                        </div>
                                        <div style={{ fontSize: "0.71rem", opacity: 0.85 }}>
                                          {docInfo.label}{sizeText ? ` · ${sizeText}` : ""}
                                        </div>
                                      </div>
                                    </div>
                                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                                      <a
                                        href={openUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        style={{
                                          padding: "5px 9px",
                                          borderRadius: 999,
                                          background: isMe ? "#fff" : "var(--primary)",
                                          color: isMe ? "var(--primary)" : "#fff",
                                          fontSize: "0.73rem",
                                          fontWeight: 700,
                                        }}
                                      >
                                        Open
                                      </a>
                                      <a
                                        href={saveUrl}
                                        download={displayName}
                                        style={{
                                          padding: "5px 9px",
                                          borderRadius: 999,
                                          background: isMe ? "rgba(255,255,255,0.2)" : "#e9e7f7",
                                          color: isMe ? "#fff" : "var(--primary)",
                                          fontSize: "0.73rem",
                                          fontWeight: 700,
                                        }}
                                      >
                                        ⬇
                                      </a>
                                    </div>
                                  </div>
                                );
                              })()
                            )}
                          </div>
                        );
                      })}

                    {/* Reactions Bar (existing reactions + quick picker) */}
                    {!m.is_deleted && Array.isArray(m.reactions) && m.reactions.length > 0 && (
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 2 }}>
                        {m.reactions.map((r) => (
                          <button
                            key={r.emoji}
                            type="button"
                            onClick={() => handleToggleReaction(m.id, r.emoji)}
                            title={Array.isArray(r.users) ? r.users.join(", ") : ""}
                            style={{
                              border: r.reacted_by_me
                                ? "1px solid #f472b6"
                                : isMe
                                ? "1px solid rgba(255,255,255,0.28)"
                                : "1px solid var(--border)",
                              background: r.reacted_by_me
                                ? isMe
                                  ? "rgba(255,255,255,0.28)"
                                  : "#f3e8ff"
                                : isMe
                                ? "rgba(255,255,255,0.14)"
                                : "#f8f7fe",
                              color: isMe ? "#fff" : "var(--text)",
                              borderRadius: 999,
                              padding: "1px 7px",
                              fontSize: "0.75rem",
                              fontWeight: 700,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                            }}
                          >
                            <span>{r.emoji}</span>
                            <span>{r.count}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {reactingMsgId === m.id && !m.is_deleted && (
                      <div style={{ display: "grid", gap: 6, width: "fit-content" }}>
                        <div
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            padding: "5px 10px",
                            borderRadius: 999,
                            background: "#ffffff",
                            boxShadow: "0 4px 16px rgba(15, 23, 42, 0.16)",
                          }}
                        >
                          {["👍", "❤️", "😂", "😮", "😢", "🙏"].map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => {
                                setExpandReactPicker(false);
                                handleToggleReaction(m.id, em);
                              }}
                              style={{
                                border: "none",
                                background: "transparent",
                                fontSize: "1.2rem",
                                cursor: "pointer",
                                padding: "2px 4px",
                                lineHeight: 1,
                              }}
                            >
                              {em}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setExpandReactPicker((v) => !v)}
                            title="More emojis"
                            style={{
                              border: "none",
                              background: "#f1f5f9",
                              color: "#334155",
                              width: 26,
                              height: 26,
                              borderRadius: "50%",
                              fontSize: "1rem",
                              fontWeight: 700,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              marginLeft: 2,
                            }}
                          >
                            {expandReactPicker ? "−" : "+"}
                          </button>
                        </div>
                        {expandReactPicker && (
                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "repeat(6, 1fr)",
                              gap: 4,
                              padding: "8px",
                              borderRadius: 14,
                              background: "#ffffff",
                              boxShadow: "0 8px 22px rgba(15, 23, 42, 0.16)",
                              width: 232,
                            }}
                          >
                            {QUICK_REACTIONS.map((em) => (
                              <button
                                key={em}
                                type="button"
                                onClick={() => {
                                  setExpandReactPicker(false);
                                  handleToggleReaction(m.id, em);
                                }}
                                style={{
                                  border: "none",
                                  background: "transparent",
                                  fontSize: "1.18rem",
                                  cursor: "pointer",
                                  padding: "4px",
                                  borderRadius: 8,
                                }}
                              >
                                {em}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Clean Footer Row: Timestamp + Read/Delivered/Sent Status + Actions */}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 12,
                        fontSize: "0.7rem",
                        paddingTop: 2,
                        borderTop: isMe ? "1px solid rgba(255,255,255,0.14)" : "1px solid #f1f0f9",
                      }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap", flexShrink: 0 }}>
                        <span style={{ opacity: 0.85, whiteSpace: "nowrap" }}>
                          {new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          {m.is_edited && !m.is_deleted ? " · edited" : ""}
                        </span>
                        {isMe && !m._pending && !m._failed && (
                          <span
                            style={{
                              fontWeight: 700,
                              padding: "1px 6px",
                              borderRadius: 999,
                              background:
                                m.status === "read"
                                  ? "rgba(56, 189, 248, 0.25)"
                                  : "rgba(255, 255, 255, 0.14)",
                              color: m.status === "read" ? "#7dd3fc" : "rgba(255,255,255,0.88)",
                            }}
                          >
                            {m.status === "read"
                              ? "✓✓"
                              : m.status === "delivered"
                              ? "✓✓"
                              : "✓"}
                          </span>
                        )}
                      </span>
                      <span style={{ display: "flex", gap: 6, opacity: 0.9, alignItems: "center", flexShrink: 0, whiteSpace: "nowrap" }}>
                        {!m.is_deleted && typeof m.id === "number" && (
                          <button
                            type="button"
                            onClick={() => {
                              setExpandReactPicker(false);
                              setReactingMsgId((cur) => (cur === m.id ? null : m.id));
                            }}
                            style={{ background: "none", border: "none", color: "inherit", fontSize: "0.82rem", padding: "2px 3px", lineHeight: 1 }}
                            title="React"
                            aria-label="React"
                          >
                            😊
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setReplyTo(m)}
                          style={{ background: "none", border: "none", color: "inherit", fontSize: "0.82rem", padding: "2px 3px", lineHeight: 1 }}
                          title="Reply"
                          aria-label="Reply"
                        >
                          ↩️
                        </button>
                        {!m.is_deleted && typeof m.id === "number" && (
                          <button
                            type="button"
                            onClick={() => openForwardModal(m)}
                            style={{ background: "none", border: "none", color: "inherit", fontSize: "0.82rem", padding: "2px 3px", lineHeight: 1 }}
                            title="Forward"
                            aria-label="Forward"
                          >
                            ↪️
                          </button>
                        )}
                        {isMe && !m.is_deleted && !m._pending && !m._failed && m.content && (
                          <button
                            type="button"
                            onClick={() => {
                              const plain = isEncryptedEnvelope(m.content)
                                ? decryptedMap[m.id] || ""
                                : m.content;
                              const safeText =
                                plain && !isEncryptedEnvelope(plain) && plain !== "Encrypted message (sent from another device)"
                                  ? plain
                                  : "";
                              setEditingMsg(m);
                              setEditDraft(safeText);
                            }}
                            style={{ background: "none", border: "none", color: "inherit", fontSize: "0.82rem", padding: "2px 3px", lineHeight: 1 }}
                            title="Edit"
                            aria-label="Edit"
                          >
                            ✏️
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteMessage(m.id)}
                            style={{ background: "none", border: "none", color: "inherit", fontSize: "0.82rem", padding: "2px 3px", lineHeight: 1 }}
                            title="Delete"
                            aria-label="Delete"
                          >
                            🗑️
                          </button>
                        )}
                      </span>
                    </div>
                  </div>
                </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>

          {/* Inline Message Edit Bar */}
          {editingMsg && (
            <form
              onSubmit={handleSaveEdit}
              style={{
                background: "var(--primary-light)",
                borderTop: "1px solid var(--border)",
                padding: "8px 12px",
                display: "flex",
                gap: 8,
                alignItems: "center",
              }}
            >
              <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--primary)", flexShrink: 0 }}>
                Editing:
              </span>
              <input
                className="input"
                type="text"
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                autoFocus
                style={{ flex: 1, minWidth: 0, padding: "6px 10px", fontSize: "0.86rem" }}
              />
              <button type="submit" className="btn btn-primary btn-sm">Save</button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setEditingMsg(null);
                  setEditDraft("");
                }}
              >
                Cancel
              </button>
            </form>
          )}

          {/* @Mention Autocomplete Bar */}
          {mentionCandidates.length > 0 && (
            <div
              style={{
                background: "#ffffff",
                borderTop: "1px solid var(--border)",
                padding: "8px 12px",
                display: "flex",
                gap: 8,
                overflowX: "auto",
              }}
            >
              {mentionCandidates.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => insertMention(p.username)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 10px",
                    borderRadius: 999,
                    border: "1px solid var(--border)",
                    background: "var(--primary-light)",
                    color: "var(--primary)",
                    fontSize: "0.8rem",
                    fontWeight: 600,
                    flexShrink: 0,
                  }}
                >
                  <UserAvatar src={p.profile_picture_url} name={p.full_name} size={20} />
                  <span>@{p.username}</span>
                </button>
              ))}
            </div>
          )}

          {replyTo && (
            <div style={{ fontSize: "0.8rem", color: "var(--muted)", padding: "6px 12px", background: "#eef0ff", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>
                ↩ Replying to <strong>{replyTo.sender?.full_name || "message"}</strong>:{" "}
                {(isEncryptedEnvelope(replyTo.content)
                  ? decryptedMap[replyTo.id] || "Message"
                  : replyTo.content
                )?.slice(0, 55) || "Attachment"}
              </span>
              <button type="button" onClick={() => setReplyTo(null)} style={{ border: "none", background: "none", color: "var(--danger)", fontWeight: 700 }}>✕</button>
            </div>
          )}

          {attachment && !voiceFile && (
            <div style={{ fontSize: "0.8rem", color: "var(--primary)", padding: "6px 12px", background: "#eef0ff", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>📎 Ready to send: <strong>{attachment.name}</strong></span>
              <button type="button" onClick={() => setAttachment(null)} style={{ border: "none", background: "none", color: "var(--danger)", fontWeight: 700 }}>✕</button>
            </div>
          )}

          {voicePreviewUrl && !isRecording && (
            <div style={{ padding: "8px 12px", background: "#eef0ff", borderTop: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: "0.82rem", fontWeight: 700, color: "var(--primary)" }}>Voice note ready:</span>
              <audio controls src={voicePreviewUrl} style={{ height: 34, flex: 1, minWidth: 180 }} />
              <button type="button" className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} onClick={clearVoicePreview}>
                ✕ Discard
              </button>
            </div>
          )}

          {/* Emoji, Stickers, GIFs & Contact Sharing Panel */}
          {showExtras && (
            <ChatExtrasPanel
              initialTab={extrasTab}
              onPickEmoji={(em) => {
                setText((prev) => `${prev}${em}`);
                inputRef.current?.focus();
              }}
              onSendSticker={(st) => handleSendSpecialMessage("sticker", st, `${st.emoji} ${st.label}`)}
              onSendContact={(contact) =>
                handleSendSpecialMessage("contact", contact, `👤 Contact: ${contact.name}`)
              }
              onClose={() => setShowExtras(false)}
            />
          )}

          {/* Hidden specialized file inputs triggered from the TZChat Attach Menu */}
          <input
            ref={docInputRef}
            type="file"
            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rtf,.odt,.ods,.odp"
            style={{ display: "none" }}
            onChange={(e) => {
              clearVoicePreview();
              setAttachment(e.target.files?.[0] || null);
              e.target.value = "";
            }}
          />
          <input
            ref={mediaInputRef}
            type="file"
            accept="image/*,video/*"
            style={{ display: "none" }}
            onChange={(e) => {
              clearVoicePreview();
              setAttachment(e.target.files?.[0] || null);
              e.target.value = "";
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*,video/*"
            capture="environment"
            style={{ display: "none" }}
            onChange={(e) => {
              clearVoicePreview();
              setAttachment(e.target.files?.[0] || null);
              e.target.value = "";
            }}
          />
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
            style={{ display: "none" }}
            onChange={(e) => {
              clearVoicePreview();
              setAttachment(e.target.files?.[0] || null);
              e.target.value = "";
            }}
          />

          {isRecording ? (
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                borderTop: "1px solid var(--border)",
                padding: "10px 14px",
                background: "#fff1f2",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#e11d48", fontWeight: 700, fontSize: "0.9rem" }}>
                <span>● Recording</span>
                <span>{formatDuration(recordSeconds)}</span>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={cancelRecording}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ borderRadius: 20 }}
                  onClick={stopRecording}
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleSend}
              style={{
                position: "relative",
                display: "flex",
                gap: 8,
                borderTop: "1px solid var(--border)",
                padding: "10px 12px",
                alignItems: "center",
                background: "var(--card)",
              }}
            >
              {showAttachMenu && (
                <div className="chat-attach-popover">
                  <button
                    type="button"
                    className="chat-attach-item"
                    onClick={() => {
                      setShowAttachMenu(false);
                      docInputRef.current?.click();
                    }}
                  >
                    <span className="chat-attach-icon" style={{ background: "#0f766e" }}>
                      📄
                    </span>
                    <span>Document</span>
                  </button>
                  <button
                    type="button"
                    className="chat-attach-item"
                    onClick={() => {
                      setShowAttachMenu(false);
                      mediaInputRef.current?.click();
                    }}
                  >
                    <span className="chat-attach-icon" style={{ background: "#0284c7" }}>
                      🖼️
                    </span>
                    <span>Photos &amp; Videos</span>
                  </button>
                  <button
                    type="button"
                    className="chat-attach-item"
                    onClick={() => {
                      setShowAttachMenu(false);
                      setShowCameraModal(true);
                    }}
                  >
                    <span className="chat-attach-icon" style={{ background: "#dc2626" }}>
                      📷
                    </span>
                    <span>Camera</span>
                  </button>
                  <button
                    type="button"
                    className="chat-attach-item"
                    onClick={() => {
                      setShowAttachMenu(false);
                      audioInputRef.current?.click();
                    }}
                  >
                    <span className="chat-attach-icon" style={{ background: "#d97706" }}>
                      🎧
                    </span>
                    <span>Audio</span>
                  </button>
                  <button
                    type="button"
                    className="chat-attach-item"
                    onClick={() => {
                      setShowAttachMenu(false);
                      setExtrasTab("contact");
                      setShowExtras(true);
                    }}
                  >
                    <span className="chat-attach-icon" style={{ background: "#059669" }}>
                      👤
                    </span>
                    <span>Contact</span>
                  </button>
                  <button
                    type="button"
                    className="chat-attach-item"
                    onClick={() => {
                      setShowAttachMenu(false);
                      setExtrasTab("gifs");
                      setShowExtras(true);
                    }}
                  >
                    <span className="chat-attach-icon" style={{ background: "#475569" }}>
                      🎞️
                    </span>
                    <span>GIFs &amp; Stickers</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                className="chat-attach-btn"
                onClick={() => {
                  setShowExtras(false);
                  setShowAttachMenu((v) => !v);
                }}
                title="Attach document, photo, video, camera, audio, or contact"
                aria-label="Attach"
              >
                <PaperclipIcon />
              </button>
              <button
                type="button"
                className="chat-attach-btn"
                onClick={() => {
                  setShowAttachMenu(false);
                  setExtrasTab("emoji");
                  setShowExtras((v) => !v);
                }}
                title="Emojis, Stickers, and GIFs"
                aria-label="Emojis, Stickers, and GIFs"
                style={{ fontSize: "1.1rem" }}
              >
                😊
              </button>
              <input
                ref={inputRef}
                className="input"
                type="text"
                placeholder={voiceFile ? "Optional caption for voice note..." : "Type a message..."}
                value={text}
                onChange={(e) => handleTyping(e.target.value)}
                style={{ flex: 1, minWidth: 0, borderRadius: 24, padding: "10px 16px" }}
              />
              {text.trim() || attachment || voiceFile ? (
                <button
                  type="submit"
                  className="chat-mic-btn"
                  title="Send message"
                  aria-label="Send message"
                >
                  <SendIcon />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startRecording}
                  className="chat-mic-btn"
                  title="Record voice message"
                  aria-label="Record voice message"
                >
                  <MicIcon />
                </button>
              )}
            </form>
          )}
        </>
      )}

      {/* Forward / Share Message Modal */}
      {forwardMsg && (
        <div className="modal-backdrop" onClick={() => setForwardMsg(null)}>
          <div
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 420, padding: 16, display: "grid", gap: 12 }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: "1rem" }}>↪ Forward or Share Message</strong>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setForwardMsg(null)}>
                ✕
              </button>
            </div>

            {forwardNotice && <div className="alert alert-success">{forwardNotice}</div>}

            <button
              type="button"
              className="btn btn-outline btn-sm"
              style={{ borderRadius: 999 }}
              onClick={() => handleExternalShare(forwardMsg)}
            >
              🔗 Share Externally / Copy
            </button>

            <div style={{ fontSize: "0.82rem", color: "var(--muted)", fontWeight: 600 }}>
              Select chats or groups to forward to:
            </div>

            <div style={{ display: "grid", gap: 6, maxHeight: 230, overflowY: "auto" }}>
              {forwardConvs.map((c) => {
                const title =
                  c.conversation_type === "group"
                    ? c.group_name || "Group Chat"
                    : c.participants?.find((p) => p.id !== user?.id)?.full_name || "Direct Chat";
                const checked = forwardSelectedIds.includes(c.id);
                return (
                  <label
                    key={c.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "8px 10px",
                      borderRadius: 10,
                      border: checked ? "1.5px solid var(--primary)" : "1px solid var(--border)",
                      background: checked ? "var(--primary-light)" : "var(--bg)",
                      cursor: "pointer",
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: "0.88rem" }}>
                      {c.conversation_type === "group" ? "👥 " : "💬 "}
                      {title}
                    </span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setForwardSelectedIds((prev) =>
                          prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                        )
                      }
                      style={{ width: 17, height: 17, accentColor: "var(--primary)" }}
                    />
                  </label>
                );
              })}
            </div>

            <button
              type="button"
              className="btn btn-primary"
              disabled={forwarding || forwardSelectedIds.length === 0}
              onClick={handleConfirmForward}
              style={{ borderRadius: 999 }}
            >
              {forwarding
                ? "Forwarding..."
                : `Forward to ${forwardSelectedIds.length || ""} Chat${forwardSelectedIds.length === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      )}

      {/* Chat Background / Wallpaper Picker Modal */}
      {showWallpaperModal && (
        <ChatWallpaperModal
          conversationId={id}
          currentWallpaper={wallpaper}
          onApply={(wp) => setWallpaper(wp)}
          onClose={() => setShowWallpaperModal(false)}
        />
      )}

      {/* Live Camera Capture Modal with Real-Time Filters */}
      {showCameraModal && (
        <CameraCaptureModal
          onCapture={(file) => {
            clearVoicePreview();
            setAttachment(file);
          }}
          onFallbackFilePicker={() => cameraInputRef.current?.click()}
          onClose={() => setShowCameraModal(false)}
        />
      )}

      {/* Fullscreen Image & Video Lightbox */}
      {lightboxMedia && (
        <div className="modal-backdrop" onClick={() => setLightboxMedia(null)} style={{ zIndex: 120 }}>
          <div style={{ position: "relative", maxWidth: "94vw", maxHeight: "90vh", textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxMedia(null)}
              style={{
                position: "absolute",
                top: -14,
                right: -14,
                width: 34,
                height: 34,
                borderRadius: "50%",
                border: "none",
                background: "#14132a",
                color: "#fff",
                fontWeight: 700,
                zIndex: 2,
              }}
            >
              ✕
            </button>
            {lightboxMedia.type === "video" ? (
              <video
                src={lightboxMedia.url}
                controls
                autoPlay
                playsInline
                style={{ maxWidth: "92vw", maxHeight: "82vh", borderRadius: 14, background: "#000", display: "block", margin: "0 auto" }}
              />
            ) : (
              <img
                src={lightboxMedia.url}
                alt="Full preview"
                style={{ maxWidth: "92vw", maxHeight: "82vh", borderRadius: 14, display: "block", margin: "0 auto" }}
              />
            )}
            <a
              href={lightboxMedia.url}
              download
              target="_blank"
              rel="noreferrer"
              className="btn btn-primary btn-sm"
              style={{ marginTop: 12, borderRadius: 999 }}
            >
              ⬇ Download
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
