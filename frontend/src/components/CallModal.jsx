import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../api/client";
import { startOutboundRingback } from "../utils/pushNotifications";
import UserAvatar from "./UserAvatar";

const ICE_SERVERS = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

export const CALL_FILTERS = [
  { id: "none", label: "Normal", css: "none" },
  { id: "ice", label: "❄️ Ice", css: "hue-rotate(175deg) saturate(1.25) brightness(1.08) contrast(1.06)" },
  { id: "warm", label: "Warm", css: "sepia(0.28) saturate(1.35) brightness(1.04)" },
  { id: "cool", label: "Cool", css: "hue-rotate(18deg) saturate(1.15) contrast(1.05)" },
  { id: "bw", label: "B&W", css: "grayscale(1) contrast(1.18)" },
  { id: "vivid", label: "Vivid", css: "saturate(1.65) contrast(1.12)" },
  { id: "vintage", label: "Vintage", css: "sepia(0.48) contrast(0.95) brightness(0.96)" },
  { id: "golden", label: "Golden", css: "sepia(0.35) saturate(1.5) brightness(1.08)" },
];

function formatCallTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function RemoteVideoTile({ peer, isVideo }) {
  const videoRef = useRef(null);
  useEffect(() => {
    if (videoRef.current && peer.stream) {
      videoRef.current.srcObject = peer.stream;
    }
  }, [peer.stream]);

  return (
    <div
      style={{
        position: "relative",
        borderRadius: 16,
        overflow: "hidden",
        background: "linear-gradient(145deg, #1b153d, #2c1e63)",
        minHeight: isVideo ? 200 : 120,
        display: "grid",
        placeItems: "center",
        border: "1px solid rgba(255,255,255,0.14)",
      }}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          display: isVideo ? "block" : "none",
        }}
      />
      {!isVideo && (
        <div style={{ display: "grid", placeItems: "center", gap: 8, padding: 16 }}>
          <UserAvatar name={peer.name || peer.username} size={56} />
          <div style={{ color: "#fff", fontWeight: 700, fontSize: "0.92rem" }}>
            {peer.name || peer.username}
          </div>
          <span style={{ fontSize: "0.74rem", color: "#a5f3fc" }}>● Connected (Audio)</span>
        </div>
      )}
      {isVideo && (
        <span
          style={{
            position: "absolute",
            bottom: 8,
            left: 10,
            background: "rgba(15, 13, 40, 0.72)",
            color: "#fff",
            padding: "3px 9px",
            borderRadius: 999,
            fontSize: "0.74rem",
            fontWeight: 600,
          }}
        >
          {peer.name || peer.username}
        </span>
      )}
    </div>
  );
}

export default function CallModal({
  callType = "video", // "video" | "audio"
  chatTitle,
  currentUser,
  participants = [],
  isPeerOnline = false,
  wsRef,
  incomingSignalRef,
  autoJoin = false,
  onClose,
}) {
  const isVideo = callType === "video";
  const otherParticipants = (participants || []).filter((p) => p.id !== currentUser?.id);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(!isVideo);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [showMorePanel, setShowMorePanel] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [facingMode, setFacingMode] = useState("user");
  const [videoDevices, setVideoDevices] = useState([]);
  const [deviceIdx, setDeviceIdx] = useState(0);
  const [filterId, setFilterId] = useState("none");
  const [seconds, setSeconds] = useState(0);
  const [statusText, setStatusText] = useState(
    autoJoin ? "Connecting..." : isPeerOnline ? "Ringing..." : "Calling..."
  );
  const [minimized, setMinimized] = useState(false);
  const [error, setError] = useState("");
  const [remotePeers, setRemotePeers] = useState([]); // [{ userId, name, username, stream }]

  // Add Member to Call state
  const [showAddMember, setShowAddMember] = useState(false);
  const [memberQuery, setMemberQuery] = useState("");
  const [memberResults, setMemberResults] = useState([]);
  const [invitedIds, setInvitedIds] = useState([]);

  const localVideoRef = useRef(null);
  const rawStreamRef = useRef(null);
  const outgoingStreamRef = useRef(null);
  const filterCanvasRef = useRef(null);
  const filterRafRef = useRef(null);
  const filterCssRef = useRef("none");
  const peersRef = useRef({}); // userId -> RTCPeerConnection

  const activeFilter = CALL_FILTERS.find((f) => f.id === filterId) || CALL_FILTERS[0];
  filterCssRef.current = activeFilter.css;

  function sendSignal(payload) {
    const ws = wsRef.current;
    if (!ws) return;
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    } else if (ws.readyState === WebSocket.CONNECTING) {
      ws.addEventListener("open", () => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(payload));
        }
      }, { once: true });
    }
  }

  // Call duration timer
  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // Play outbound ringback tone ONLY while recipient is online and not yet connected
  useEffect(() => {
    if (autoJoin || !isPeerOnline || remotePeers.length > 0) return undefined;
    const stopRingback = startOutboundRingback();
    return () => stopRingback();
  }, [autoJoin, isPeerOnline, remotePeers.length]);

  // Search users to invite into active call
  useEffect(() => {
    if (!showAddMember) return;
    let active = true;
    const t = setTimeout(async () => {
      try {
        const q = memberQuery.trim();
        const data = await apiRequest(`/api/explore/users/${q ? `?q=${encodeURIComponent(q)}` : ""}`);
        if (active) {
          setMemberResults((data || []).filter((u) => u.id !== currentUser?.id).slice(0, 8));
        }
      } catch {
        if (active) setMemberResults([]);
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [showAddMember, memberQuery, currentUser?.id]);

  // Create or get RTCPeerConnection for a remote participant
  function getOrCreatePeer(remoteUserId, remoteName, remoteUsername) {
    if (peersRef.current[remoteUserId]) return peersRef.current[remoteUserId];
    const pc = new RTCPeerConnection(ICE_SERVERS);
    peersRef.current[remoteUserId] = pc;

    const outStream = outgoingStreamRef.current || rawStreamRef.current;
    if (outStream) {
      outStream.getTracks().forEach((track) => pc.addTrack(track, outStream));
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendSignal({
          type: "call_ice",
          target_user_id: remoteUserId,
          call_type: callType,
          candidate: ev.candidate,
        });
      }
    };

    pc.ontrack = (ev) => {
      const [stream] = ev.streams;
      if (!stream) return;
      setStatusText("Connected");
      setRemotePeers((prev) => {
        const exists = prev.some((p) => p.userId === remoteUserId);
        if (exists) {
          return prev.map((p) => (p.userId === remoteUserId ? { ...p, stream } : p));
        }
        return [...prev, { userId: remoteUserId, name: remoteName, username: remoteUsername, stream }];
      });
    };

    pc.onconnectionstatechange = () => {
      if (["disconnected", "failed", "closed"].includes(pc.connectionState)) {
        pc.close();
        delete peersRef.current[remoteUserId];
        setRemotePeers((prev) => prev.filter((p) => p.userId !== remoteUserId));
      }
    };

    return pc;
  }

  // Real-time canvas pipeline so remote participants actually SEE live video filters (e.g. Ice)!
  function setupFilteredOutgoingStream(rawStream) {
    if (!isVideo) {
      outgoingStreamRef.current = rawStream;
      return rawStream;
    }
    const videoEl = document.createElement("video");
    videoEl.srcObject = rawStream;
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.play().catch(() => {});

    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    filterCanvasRef.current = canvas;
    const ctx = canvas.getContext("2d");

    const drawFrame = () => {
      if (ctx && videoEl.readyState >= 2 && videoEl.videoWidth) {
        if (canvas.width !== videoEl.videoWidth || canvas.height !== videoEl.videoHeight) {
          canvas.width = Math.min(videoEl.videoWidth, 960);
          canvas.height = Math.round((canvas.width * videoEl.videoHeight) / videoEl.videoWidth);
        }
        ctx.filter = filterCssRef.current || "none";
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      }
      filterRafRef.current = requestAnimationFrame(drawFrame);
    };
    drawFrame();

    const canvasStream = canvas.captureStream(25);
    const combined = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...rawStream.getAudioTracks(),
    ]);
    outgoingStreamRef.current = combined;
    return combined;
  }

  // Initialize local camera/mic + register WebRTC signaling handler
  useEffect(() => {
    let active = true;

    async function initMedia() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: isVideo ? { facingMode: { ideal: facingMode }, width: { ideal: 960 }, height: { ideal: 540 } } : false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        rawStreamRef.current = stream;
        if (localVideoRef.current && isVideo) {
          localVideoRef.current.srcObject = stream;
        }
        setupFilteredOutgoingStream(stream);

        // Discover front & back cameras once permission is granted
        if (isVideo && navigator.mediaDevices?.enumerateDevices) {
          navigator.mediaDevices
            .enumerateDevices()
            .then((devs) => {
              const cams = devs.filter((d) => d.kind === "videoinput");
              if (active && cams.length > 0) setVideoDevices(cams);
            })
            .catch(() => {});
        }

        // Announce join (and ring room if caller)
        if (!autoJoin) {
          sendSignal({ type: "call_ring", call_type: callType });
        }
        sendSignal({ type: "call_join", call_type: callType });
      } catch {
        if (active) {
          setError("Could not access microphone/camera. Please allow browser permissions.");
        }
      }
    }

    initMedia();

    // Wire incoming WebRTC signals from ChatPage's WebSocket
    incomingSignalRef.current = async (payload) => {
      if (!payload || payload.from_user_id === currentUser?.id) return;
      const { signal, from_user_id, from_name, from_username, target_user_id, sdp, candidate } = payload;
      if (target_user_id && target_user_id !== currentUser?.id) return;

      if (signal === "call_join") {
        // Existing participant creates WebRTC offer to the newcomer
        const pc = getOrCreatePeer(from_user_id, from_name, from_username);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal({
          type: "call_offer",
          target_user_id: from_user_id,
          call_type: callType,
          sdp: offer,
        });
      } else if (signal === "call_offer" && sdp) {
        const pc = getOrCreatePeer(from_user_id, from_name, from_username);
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal({
          type: "call_answer",
          target_user_id: from_user_id,
          call_type: callType,
          sdp: answer,
        });
      } else if (signal === "call_answer" && sdp) {
        const pc = peersRef.current[from_user_id];
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        }
      } else if (signal === "call_ice" && candidate) {
        const pc = peersRef.current[from_user_id];
        if (pc) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch {
            // Ignore late ICE candidates
          }
        }
      } else if (signal === "call_leave") {
        const pc = peersRef.current[from_user_id];
        if (pc) {
          pc.close();
          delete peersRef.current[from_user_id];
        }
        setRemotePeers((prev) => prev.filter((p) => p.userId !== from_user_id));
      }
    };

    return () => {
      active = false;
      incomingSignalRef.current = null;
      sendSignal({ type: "call_leave", call_type: callType });
      if (filterRafRef.current) cancelAnimationFrame(filterRafRef.current);
      Object.values(peersRef.current).forEach((pc) => pc.close());
      peersRef.current = {};
      if (rawStreamRef.current) {
        rawStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (outgoingStreamRef.current) {
        outgoingStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  async function handleFlipCamera() {
    if (!isVideo) return;
    setError("");
    const nextFacing = facingMode === "user" ? "environment" : "user";
    const nextIdx = videoDevices.length > 1 ? (deviceIdx + 1) % videoDevices.length : 0;
    const nextDev = videoDevices[nextIdx];
    setFacingMode(nextFacing);
    setDeviceIdx(nextIdx);

    const attempts = [
      nextDev?.deviceId
        ? { video: { deviceId: { exact: nextDev.deviceId }, width: { ideal: 960 }, height: { ideal: 540 } }, audio: false }
        : { video: { facingMode: { ideal: nextFacing }, width: { ideal: 960 }, height: { ideal: 540 } }, audio: false },
      { video: { facingMode: nextFacing }, audio: false },
      { video: true, audio: false },
    ];

    let newVideoStream = null;
    for (const c of attempts) {
      try {
        newVideoStream = await navigator.mediaDevices.getUserMedia(c);
        break;
      } catch {
        // Try next constraint
      }
    }

    if (!newVideoStream) {
      setError("Could not switch camera on this device.");
      return;
    }

    const newTrack = newVideoStream.getVideoTracks()[0];
    if (!newTrack) return;

    const oldTracks = rawStreamRef.current?.getVideoTracks() || [];
    oldTracks.forEach((t) => {
      rawStreamRef.current.removeTrack(t);
      t.stop();
    });
    rawStreamRef.current?.addTrack(newTrack);
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = rawStreamRef.current;
    }
    if (filterRafRef.current) cancelAnimationFrame(filterRafRef.current);
    const updatedOut = setupFilteredOutgoingStream(rawStreamRef.current);
    const outVidTrack = updatedOut.getVideoTracks()[0];
    if (outVidTrack) {
      Object.values(peersRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender) sender.replaceTrack(outVidTrack).catch(() => {});
      });
    }
  }

  function toggleMic() {
    const next = !micMuted;
    setMicMuted(next);
    rawStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  }

  function toggleCam() {
    if (!isVideo) return;
    const next = !camOff;
    setCamOff(next);
    rawStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  }

  function handleInviteUser(targetUser) {
    sendSignal({
      type: "call_invite_user",
      target_user_id: targetUser.id,
      call_type: callType,
    });
    setInvitedIds((prev) => (prev.includes(targetUser.id) ? prev : [...prev, targetUser.id]));
  }

  // Keep localVideoRef attached when switching between expanded and minimized views
  useEffect(() => {
    if (localVideoRef.current && rawStreamRef.current && isVideo) {
      localVideoRef.current.srcObject = rawStreamRef.current;
    }
  }, [minimized, camOff, isVideo]);

  if (minimized) {
    return (
      <div
        style={{
          position: "fixed",
          bottom: 78,
          right: 16,
          zIndex: 130,
          width: 270,
          borderRadius: 18,
          padding: "10px 12px",
          background: "linear-gradient(155deg, #161236 0%, #2b1d63 100%)",
          color: "#fff",
          border: "1.5px solid rgba(168, 85, 247, 0.55)",
          boxShadow: "0 14px 34px rgba(15, 13, 40, 0.42)",
          display: "grid",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: "0.84rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {isVideo ? "📹" : "📞"} {chatTitle}
            </div>
            <div style={{ fontSize: "0.72rem", color: "#a5f3fc" }}>
              {remotePeers.length > 0 ? "● In call" : statusText} · {formatCallTime(seconds)}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMinimized(false)}
            title="Expand call"
            style={{
              border: "none",
              borderRadius: 999,
              padding: "4px 10px",
              background: "rgba(255,255,255,0.16)",
              color: "#fff",
              fontSize: "0.74rem",
              fontWeight: 700,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            ⤢ Expand
          </button>
        </div>

        {isVideo && !camOff && (
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            style={{
              width: "100%",
              height: 110,
              objectFit: "cover",
              borderRadius: 10,
              background: "#09090f",
              filter: activeFilter.css,
              transform: facingMode === "user" ? "scaleX(-1)" : "none",
            }}
          />
        )}

        <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
          <button
            type="button"
            onClick={toggleMic}
            style={{
              flex: 1,
              border: "none",
              borderRadius: 999,
              padding: "6px 8px",
              background: micMuted ? "#e11d48" : "rgba(255,255,255,0.14)",
              color: "#fff",
              fontSize: "0.75rem",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {micMuted ? "🔇 Unmute" : "🎤 Mute"}
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{
              flex: 1,
              border: "none",
              borderRadius: 999,
              padding: "6px 8px",
              background: "#dc2626",
              color: "#fff",
              fontSize: "0.75rem",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            End Call
          </button>
        </div>
      </div>
    );
  }

  const primaryPeer = otherParticipants[0] || null;
  const activeRemotePeer = remotePeers[0] || null;

  async function handleShareCall() {
    const link = typeof window !== "undefined" ? window.location.href : "";
    try {
      if (navigator.share) {
        await navigator.share({ title: `TZChat Call · ${chatTitle}`, url: link });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(link);
        setShareCopied(true);
        setTimeout(() => setShareCopied(false), 2000);
      }
    } catch {
      // Ignore share cancel
    }
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 130,
        background: "#0B141A",
        backgroundImage:
          "radial-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), radial-gradient(rgba(255,255,255,0.02) 1px, transparent 1px)",
        backgroundSize: "28px 28px",
        backgroundPosition: "0 0, 14px 14px",
        color: "#FFFFFF",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        overflow: "hidden",
      }}
    >
      {/* Fullscreen Video Layer when in Video Call */}
      {isVideo && (
        <div style={{ position: "absolute", inset: 0, zIndex: 0, background: "#050a0e" }}>
          {activeRemotePeer?.stream ? (
            <RemoteVideoTile peer={activeRemotePeer} isVideo />
          ) : !camOff ? (
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                filter: activeFilter.css,
                transform: facingMode === "user" ? "scaleX(-1)" : "none",
              }}
            />
          ) : null}
          <div
            style={{
              position: "absolute",
              inset: 0,
              background:
                "linear-gradient(180deg, rgba(11,20,26,0.72) 0%, rgba(11,20,26,0.12) 38%, rgba(11,20,26,0.18) 65%, rgba(11,20,26,0.82) 100%)",
              pointerEvents: "none",
            }}
          />
        </div>
      )}

      {/* Hidden audio elements for remote audio peers */}
      {!isVideo &&
        remotePeers.map((peer) => (
          <div key={peer.userId} style={{ display: "none" }}>
            <RemoteVideoTile peer={peer} isVideo={false} />
          </div>
        ))}

      {/* Top Bar: Minimize | Name & Ringing/Timer | Add Person */}
      <div
        style={{
          position: "relative",
          zIndex: 2,
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          padding: "18px 18px 8px",
          maxWidth: 520,
          width: "100%",
          margin: "0 auto",
        }}
      >
        <button
          type="button"
          onClick={() => setMinimized(true)}
          title="Minimize call"
          aria-label="Minimize call"
          style={{
            width: 44,
            height: 44,
            borderRadius: "50%",
            border: "none",
            background: "rgba(255,255,255,0.12)",
            color: "#fff",
            display: "grid",
            placeItems: "center",
            cursor: "pointer",
            backdropFilter: "blur(8px)",
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="4 14 10 14 10 20" />
            <polyline points="20 10 14 10 14 4" />
            <line x1="14" y1="10" x2="21" y2="3" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
        </button>

        <div style={{ textAlign: "center", flex: 1, padding: "2px 12px" }}>
          <div style={{ fontSize: "1.15rem", fontWeight: 700, letterSpacing: "-0.01em", color: "#fff" }}>
            {chatTitle || primaryPeer?.full_name || "Call"}
          </div>
          <div style={{ fontSize: "0.84rem", color: "#A0AEB7", marginTop: 3 }}>
            {remotePeers.length > 0
              ? `${formatCallTime(seconds)}${remotePeers.length > 1 ? ` · ${remotePeers.length + 1} in call` : ""}`
              : `${statusText}`}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowAddMember((v) => !v)}
          title="Add participant"
          aria-label="Add participant"
          style={{
            width: 44,
            height: 44,
            borderRadius: "50%",
            border: "none",
            background: showAddMember ? "rgba(225,29,72,0.85)" : "rgba(255,255,255,0.12)",
            color: "#fff",
            display: "grid",
            placeItems: "center",
            cursor: "pointer",
            backdropFilter: "blur(8px)",
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
            <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="8.5" cy="7" r="4" />
            <line x1="20" y1="8" x2="20" y2="14" />
            <line x1="23" y1="11" x2="17" y2="11" />
          </svg>
        </button>
      </div>

      {/* Optional Add Member Drawer */}
      {showAddMember && (
        <div
          style={{
            position: "relative",
            zIndex: 4,
            maxWidth: 440,
            width: "calc(100% - 32px)",
            margin: "0 auto",
            background: "rgba(24, 34, 41, 0.96)",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 18,
            padding: 12,
            display: "grid",
            gap: 8,
            backdropFilter: "blur(12px)",
          }}
        >
          <input
            className="input"
            type="search"
            placeholder="Search people to add to call..."
            value={memberQuery}
            onChange={(e) => setMemberQuery(e.target.value)}
            style={{
              padding: "8px 12px",
              fontSize: "0.85rem",
              background: "rgba(255,255,255,0.08)",
              color: "#fff",
              border: "1px solid rgba(255,255,255,0.14)",
              borderRadius: 10,
            }}
          />
          <div style={{ display: "grid", gap: 6, maxHeight: 150, overflowY: "auto" }}>
            {memberResults.map((u) => {
              const alreadyInvited = invitedIds.includes(u.id);
              return (
                <div
                  key={u.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "6px 8px",
                    borderRadius: 10,
                    background: "rgba(255,255,255,0.06)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <UserAvatar src={u.profile_picture_url} name={u.full_name} size={28} />
                    <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                      {u.full_name}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={alreadyInvited}
                    onClick={() => handleInviteUser(u)}
                    style={{
                      border: "none",
                      borderRadius: 999,
                      padding: "5px 12px",
                      fontSize: "0.74rem",
                      fontWeight: 700,
                      background: alreadyInvited ? "rgba(255,255,255,0.14)" : "#E11D48",
                      color: "#fff",
                      cursor: alreadyInvited ? "default" : "pointer",
                    }}
                  >
                    {alreadyInvited ? "Ringing..." : "Add"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Center Stage: Circular Avatar (Audio / Camera Off) or Floating Self PiP (Video) */}
      <div
        style={{
          position: "relative",
          zIndex: 2,
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: 20,
        }}
      >
        {error && (
          <div
            style={{
              marginBottom: 14,
              background: "rgba(225,29,72,0.18)",
              border: "1px solid rgba(225,29,72,0.5)",
              color: "#fecdd3",
              padding: "8px 14px",
              borderRadius: 12,
              fontSize: "0.82rem",
              maxWidth: 360,
              textAlign: "center",
            }}
          >
            {error}
          </div>
        )}

        {(!isVideo || camOff) && (
          <div
            style={{
              width: 172,
              height: 172,
              borderRadius: "50%",
              overflow: "hidden",
              boxShadow: "0 16px 48px rgba(0,0,0,0.55)",
              border: "3px solid rgba(255,255,255,0.14)",
              display: "grid",
              placeItems: "center",
              background: "#1F2C34",
            }}
          >
            <UserAvatar
              src={primaryPeer?.profile_picture_url}
              name={chatTitle || primaryPeer?.full_name || "Call"}
              size={172}
            />
          </div>
        )}

        {/* Floating Local Self-View PiP when remote video is connected */}
        {isVideo && !camOff && activeRemotePeer?.stream && (
          <div
            onClick={handleFlipCamera}
            title="Tap to switch camera"
            style={{
              position: "fixed",
              top: 84,
              right: 18,
              width: 108,
              height: 152,
              borderRadius: 16,
              overflow: "hidden",
              border: "2px solid rgba(255,255,255,0.28)",
              boxShadow: "0 10px 28px rgba(0,0,0,0.45)",
              background: "#090d11",
              cursor: "pointer",
              zIndex: 5,
            }}
          >
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                filter: activeFilter.css,
                transform: facingMode === "user" ? "scaleX(-1)" : "none",
              }}
            />
          </div>
        )}
      </div>

      {/* Bottom Rounded Control Sheet (Exact 2x3 WhatsApp-Style Layout) */}
      <div
        style={{
          position: "relative",
          zIndex: 3,
          width: "100%",
          maxWidth: 440,
          margin: "0 auto",
          padding: "0 14px 20px",
        }}
      >
        {/* Expandable More Tray (Camera Flip & Video Filters) */}
        {showMorePanel && (
          <div
            style={{
              marginBottom: 10,
              background: "rgba(26, 36, 43, 0.96)",
              border: "1px solid rgba(255,255,255,0.1)",
              borderRadius: 20,
              padding: "12px 14px",
              display: "grid",
              gap: 10,
              backdropFilter: "blur(12px)",
            }}
          >
            {isVideo && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: "0.8rem", color: "#cbd5e1", fontWeight: 600 }}>
                  Camera Direction
                </span>
                <button
                  type="button"
                  onClick={handleFlipCamera}
                  style={{
                    border: "1px solid rgba(255,255,255,0.18)",
                    background: "rgba(255,255,255,0.1)",
                    color: "#fff",
                    borderRadius: 999,
                    padding: "5px 12px",
                    fontSize: "0.76rem",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Switch to {facingMode === "user" ? "Back" : "Front"}
                </button>
              </div>
            )}
            {isVideo && !camOff && (
              <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
                {CALL_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilterId(f.id)}
                    style={{
                      border: filterId === f.id ? "1.5px solid #E11D48" : "1px solid rgba(255,255,255,0.16)",
                      background: filterId === f.id ? "rgba(225,29,72,0.28)" : "rgba(255,255,255,0.08)",
                      color: "#fff",
                      borderRadius: 999,
                      padding: "4px 12px",
                      fontSize: "0.74rem",
                      fontWeight: 600,
                      cursor: "pointer",
                      flexShrink: 0,
                    }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
            {!isVideo && (
              <p style={{ margin: 0, fontSize: "0.78rem", color: "#94a3b8", textAlign: "center" }}>
                End-to-end encrypted TZChat audio call · {formatCallTime(seconds)}
              </p>
            )}
          </div>
        )}

        <div
          style={{
            background: "rgba(28, 35, 40, 0.94)",
            borderRadius: 28,
            padding: "20px 16px 18px",
            border: "1px solid rgba(255,255,255,0.08)",
            boxShadow: "0 18px 42px rgba(0,0,0,0.5)",
            backdropFilter: "blur(14px)",
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            rowGap: 18,
            columnGap: 12,
          }}
        >
          {/* Speaker */}
          <button
            type="button"
            onClick={() => setSpeakerOn((v) => !v)}
            style={{ background: "none", border: "none", color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", gap: 7, cursor: "pointer" }}
          >
            <span
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                background: speakerOn ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.07)",
                display: "grid",
                placeItems: "center",
              }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" />
                {speakerOn && (
                  <>
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  </>
                )}
              </svg>
            </span>
            <span style={{ fontSize: "0.78rem", color: "#E2E8F0", fontWeight: 500 }}>Speaker</span>
          </button>

          {/* Video */}
          <button
            type="button"
            onClick={toggleCam}
            disabled={!isVideo}
            style={{ background: "none", border: "none", color: isVideo ? "#fff" : "#64748B", display: "flex", flexDirection: "column", alignItems: "center", gap: 7, cursor: isVideo ? "pointer" : "default" }}
          >
            <span
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                background: isVideo && !camOff ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.07)",
                display: "grid",
                placeItems: "center",
              }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="23 7 16 12 23 17 23 7" />
                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                {(!isVideo || camOff) && <line x1="2" y1="2" x2="22" y2="22" />}
              </svg>
            </span>
            <span style={{ fontSize: "0.78rem", color: isVideo ? "#E2E8F0" : "#64748B", fontWeight: 500 }}>
              Video
            </span>
          </button>

          {/* Mute */}
          <button
            type="button"
            onClick={toggleMic}
            style={{ background: "none", border: "none", color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", gap: 7, cursor: "pointer" }}
          >
            <span
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                background: micMuted ? "#FFFFFF" : "rgba(255,255,255,0.12)",
                color: micMuted ? "#0B141A" : "#FFFFFF",
                display: "grid",
                placeItems: "center",
              }}
            >
              <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
                {micMuted && <line x1="2" y1="2" x2="22" y2="22" />}
              </svg>
            </span>
            <span style={{ fontSize: "0.78rem", color: "#E2E8F0", fontWeight: 500 }}>
              {micMuted ? "Unmute" : "Mute"}
            </span>
          </button>

          {/* More */}
          <button
            type="button"
            onClick={() => setShowMorePanel((v) => !v)}
            style={{ background: "none", border: "none", color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", gap: 7, cursor: "pointer" }}
          >
            <span
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                background: showMorePanel ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.12)",
                display: "grid",
                placeItems: "center",
              }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="2.1" />
                <circle cx="12" cy="12" r="2.1" />
                <circle cx="19" cy="12" r="2.1" />
              </svg>
            </span>
            <span style={{ fontSize: "0.78rem", color: "#E2E8F0", fontWeight: 500 }}>More</span>
          </button>

          {/* Share */}
          <button
            type="button"
            onClick={handleShareCall}
            style={{ background: "none", border: "none", color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", gap: 7, cursor: "pointer" }}
          >
            <span
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                background: "rgba(255,255,255,0.12)",
                display: "grid",
                placeItems: "center",
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="14" rx="2" />
                <polyline points="8 11 12 7 16 11" />
                <line x1="12" y1="7" x2="12" y2="15" />
              </svg>
            </span>
            <span style={{ fontSize: "0.78rem", color: "#E2E8F0", fontWeight: 500 }}>
              {shareCopied ? "Copied" : "Share"}
            </span>
          </button>

          {/* End */}
          <button
            type="button"
            onClick={onClose}
            style={{ background: "none", border: "none", color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", gap: 7, cursor: "pointer" }}
          >
            <span
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                background: "#E11D48",
                boxShadow: "0 6px 20px rgba(225,29,72,0.45)",
                display: "grid",
                placeItems: "center",
              }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.956.956 0 0 1 0-1.36C3.35 8.68 7.45 7 12 7s8.65 1.68 11.71 4.72c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z" />
              </svg>
            </span>
            <span style={{ fontSize: "0.78rem", color: "#E2E8F0", fontWeight: 500 }}>End</span>
          </button>
        </div>
      </div>
    </div>
  );
}
