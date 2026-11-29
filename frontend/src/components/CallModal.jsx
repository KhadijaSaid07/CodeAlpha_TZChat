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

  return (
    <div className="modal-backdrop" style={{ zIndex: 110 }}>
      <div
        className="modal-card"
        style={{
          maxWidth: 740,
          width: "100%",
          padding: 16,
          background: "linear-gradient(160deg, #13102b 0%, #21184d 100%)",
          color: "#ffffff",
          border: "1px solid rgba(255,255,255,0.16)",
          display: "grid",
          gap: 12,
        }}
      >
        {/* Call Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: "1.02rem" }}>
              {isVideo ? "📹 Video Call" : "📞 Audio Call"} · {chatTitle}
            </div>
            <div style={{ fontSize: "0.78rem", color: "#c4b5fd" }}>
              {remotePeers.length > 0
                ? `${remotePeers.length + 1} in call · ${formatCallTime(seconds)}`
                : `${statusText} · ${formatCallTime(seconds)}`}
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setMinimized(true)}
              title="Minimize call so you can chat or browse while staying on the call"
              style={{
                borderRadius: 999,
                background: "rgba(255,255,255,0.14)",
                color: "#fff",
                border: "1px solid rgba(255,255,255,0.22)",
              }}
            >
              🗕 Minimize
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowAddMember((v) => !v)}
              style={{
                borderRadius: 999,
                background: "rgba(255,255,255,0.14)",
                color: "#fff",
                border: "1px solid rgba(255,255,255,0.22)",
              }}
            >
              + Add Member
            </button>
          </div>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {/* Live Participant Online / Ringing / Calling Status Strip */}
        {otherParticipants.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {otherParticipants.map((p) => {
              const joined = remotePeers.some((rp) => rp.userId === p.id);
              return (
                <span
                  key={p.id}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "4px 10px",
                    borderRadius: 999,
                    fontSize: "0.74rem",
                    fontWeight: 600,
                    background: joined
                      ? "rgba(20, 184, 166, 0.24)"
                      : p.is_online
                      ? "rgba(34, 197, 94, 0.18)"
                      : "rgba(255, 255, 255, 0.1)",
                    border: joined
                      ? "1px solid #2dd4bf"
                      : p.is_online
                      ? "1px solid #4ade80"
                      : "1px solid rgba(255, 255, 255, 0.16)",
                    color: "#fff",
                  }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: "50%",
                      background: joined ? "#2dd4bf" : p.is_online ? "#4ade80" : "#94a3b8",
                    }}
                  />
                  <span>{p.full_name || p.username}</span>
                  <span style={{ opacity: 0.82 }}>
                    {joined ? "· Connected" : p.is_online ? "· Ringing..." : "· Calling (Offline)"}
                  </span>
                </span>
              );
            })}
          </div>
        )}

        {/* Add Member Inline Drawer */}
        {showAddMember && (
          <div
            style={{
              background: "rgba(255,255,255,0.08)",
              borderRadius: 12,
              padding: 10,
              display: "grid",
              gap: 8,
            }}
          >
            <input
              className="input"
              type="search"
              placeholder="Search TZChat users to add to this call..."
              value={memberQuery}
              onChange={(e) => setMemberQuery(e.target.value)}
              style={{ padding: "7px 10px", fontSize: "0.84rem" }}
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
                      background: "rgba(255,255,255,0.08)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <UserAvatar src={u.profile_picture_url} name={u.full_name} size={28} />
                      <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                        {u.full_name} <span style={{ opacity: 0.7 }}>@{u.username}</span>
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={alreadyInvited}
                      onClick={() => handleInviteUser(u)}
                      className="btn btn-primary btn-sm"
                      style={{ borderRadius: 999, fontSize: "0.74rem", padding: "4px 10px" }}
                    >
                      {alreadyInvited ? "Ringing..." : "Invite"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Video / Audio Participant Grid */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              remotePeers.length > 0 ? "repeat(auto-fit, minmax(220px, 1fr))" : "1fr",
            gap: 10,
          }}
        >
          {/* Local Tile */}
          <div
            style={{
              position: "relative",
              borderRadius: 16,
              overflow: "hidden",
              background: "#0b091c",
              minHeight: isVideo ? 230 : 120,
              display: "grid",
              placeItems: "center",
              border: "1px solid rgba(168, 85, 247, 0.4)",
            }}
          >
            {isVideo && !camOff ? (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                style={{
                  width: "100%",
                  height: "100%",
                  maxHeight: 310,
                  objectFit: "cover",
                  display: "block",
                  filter: activeFilter.css,
                  transform: facingMode === "user" ? "scaleX(-1)" : "none",
                }}
              />
            ) : (
              <div style={{ display: "grid", placeItems: "center", gap: 8, padding: 18 }}>
                <UserAvatar name={currentUser?.full_name || "You"} size={56} />
                <div style={{ fontWeight: 700, fontSize: "0.9rem" }}>You</div>
                <span style={{ fontSize: "0.75rem", color: "#c4b5fd" }}>
                  {micMuted ? "Mic muted" : isVideo ? "Camera paused" : "Speaking..."}
                </span>
              </div>
            )}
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
              You {filterId !== "none" && isVideo ? `· ${activeFilter.label}` : ""}
            </span>
          </div>

          {/* Remote Participant Tiles */}
          {remotePeers.map((peer) => (
            <RemoteVideoTile key={peer.userId} peer={peer} isVideo={isVideo} />
          ))}
        </div>

        {/* Live Video Filters Strip (Includes Ice Filter - Sent Live to Remote Peers!) */}
        {isVideo && !camOff && (
          <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
            {CALL_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterId(f.id)}
                style={{
                  border: filterId === f.id ? "1.5px solid #38bdf8" : "1px solid rgba(255,255,255,0.2)",
                  background: filterId === f.id ? "rgba(56, 189, 248, 0.25)" : "rgba(255,255,255,0.08)",
                  color: "#fff",
                  borderRadius: 999,
                  padding: "4px 12px",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        {/* Call Control Bar */}
        <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap", paddingTop: 4 }}>
          <button
            type="button"
            onClick={toggleMic}
            style={{
              border: "none",
              borderRadius: 999,
              padding: "10px 16px",
              background: micMuted ? "#e11d48" : "rgba(255,255,255,0.14)",
              color: "#fff",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {micMuted ? "🔇 Unmute" : "🎤 Mute"}
          </button>

          {isVideo && (
            <>
              <button
                type="button"
                onClick={toggleCam}
                style={{
                  border: "none",
                  borderRadius: 999,
                  padding: "10px 16px",
                  background: camOff ? "#e11d48" : "rgba(255,255,255,0.14)",
                  color: "#fff",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {camOff ? "📷 Cam On" : "📹 Cam Off"}
              </button>
              <button
                type="button"
                onClick={handleFlipCamera}
                style={{
                  border: "none",
                  borderRadius: 999,
                  padding: "10px 16px",
                  background: "rgba(255,255,255,0.14)",
                  color: "#fff",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                🔄 {facingMode === "user" ? "Back Cam" : "Front Cam"}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            style={{
              border: "none",
              borderRadius: 999,
              padding: "10px 22px",
              background: "#dc2626",
              color: "#fff",
              fontWeight: 800,
              cursor: "pointer",
            }}
          >
            📞 End Call
          </button>
        </div>
      </div>
    </div>
  );
}
