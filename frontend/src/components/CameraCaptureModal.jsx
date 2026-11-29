import { useEffect, useRef, useState } from "react";

const FILTERS = [
  { id: "none", label: "Normal", css: "none" },
  { id: "ice", label: "❄️ Ice", css: "hue-rotate(175deg) saturate(1.25) brightness(1.08) contrast(1.06)" },
  { id: "warm", label: "Warm", css: "sepia(0.28) saturate(1.35) brightness(1.04)" },
  { id: "cool", label: "Cool", css: "hue-rotate(18deg) saturate(1.15) contrast(1.05)" },
  { id: "bw", label: "B&W", css: "grayscale(1) contrast(1.18)" },
  { id: "vivid", label: "Vivid", css: "saturate(1.65) contrast(1.12)" },
  { id: "vintage", label: "Vintage", css: "sepia(0.48) contrast(0.95) brightness(0.96)" },
  { id: "golden", label: "Golden", css: "sepia(0.35) saturate(1.5) brightness(1.08)" },
  { id: "dramatic", label: "Dramatic", css: "contrast(1.35) saturate(1.15) brightness(0.94)" },
];

export default function CameraCaptureModal({ onCapture, onFallbackFilePicker, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [facingMode, setFacingMode] = useState("user"); // "user" (front) | "environment" (back)
  const [videoDevices, setVideoDevices] = useState([]);
  const [deviceIdx, setDeviceIdx] = useState(0);
  const [filterId, setFilterId] = useState("none");
  const [previewUrl, setPreviewUrl] = useState("");
  const [capturedFile, setCapturedFile] = useState(null);
  const [cameraError, setCameraError] = useState("");

  const activeFilter = FILTERS.find((f) => f.id === filterId) || FILTERS[0];
  const isFront = facingMode === "user";

  useEffect(() => {
    let active = true;

    async function startCamera() {
      setCameraError("");
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Live camera is not supported on this browser.");
        return;
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }

      const selectedDevice = videoDevices[deviceIdx];
      const attempts = [
        selectedDevice?.deviceId
          ? { video: { deviceId: { exact: selectedDevice.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }
          : { video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
        { video: { facingMode }, audio: false },
        { video: true, audio: false },
      ];

      let stream = null;
      for (const constraints of attempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch {
          // Try next constraint fallback
        }
      }

      if (!active) {
        if (stream) stream.getTracks().forEach((t) => t.stop());
        return;
      }

      if (!stream) {
        setCameraError("Camera access was blocked or no camera was detected.");
        return;
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }

      // Discover available cameras (front & back) once permission is granted
      try {
        const allDevs = await navigator.mediaDevices.enumerateDevices();
        const cams = allDevs.filter((d) => d.kind === "videoinput");
        if (active && cams.length > 0 && videoDevices.length === 0) {
          setVideoDevices(cams);
        }
      } catch {
        // Ignore device enumeration errors
      }
    }

    if (!previewUrl) {
      startCamera();
    }

    return () => {
      active = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [facingMode, deviceIdx, previewUrl]);

  function handleFlipCamera() {
    setFacingMode((m) => (m === "user" ? "environment" : "user"));
    if (videoDevices.length > 1) {
      setDeviceIdx((idx) => (idx + 1) % videoDevices.length);
    }
  }

  function handleSnap() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.filter = activeFilter.css;
    if (isFront) {
      // Un-mirror selfie cleanly so captured photo matches live preview
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `tzchat_camera_${Date.now()}.jpg`, { type: "image/jpeg" });
        setCapturedFile(file);
        setPreviewUrl(URL.createObjectURL(blob));
      },
      "image/jpeg",
      0.88
    );
  }

  function handleRetake() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl("");
    setCapturedFile(null);
  }

  function handleSend() {
    if (!capturedFile) return;
    onCapture(capturedFile);
    onClose();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 460, padding: 16, display: "grid", gap: 12 }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <strong style={{ fontSize: "1rem" }}>📷 TZChat Camera</strong>
            <span className="pill pill-purple" style={{ fontSize: "0.7rem" }}>
              {isFront ? "Front" : "Back"}
            </span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {!previewUrl && !cameraError && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={handleFlipCamera}
                title="Switch between front and back camera"
              >
                🔄 {isFront ? "Back Cam" : "Front Cam"}
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        {cameraError ? (
          <div style={{ display: "grid", gap: 10, textAlign: "center", padding: "18px 8px" }}>
            <div style={{ color: "var(--muted)", fontSize: "0.88rem" }}>{cameraError}</div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                onClose();
                onFallbackFilePicker?.();
              }}
            >
              Open Device Camera / Gallery Instead
            </button>
          </div>
        ) : previewUrl ? (
          <>
            <img
              src={previewUrl}
              alt="Captured preview"
              style={{ width: "100%", maxHeight: 340, objectFit: "cover", borderRadius: 14, background: "#09090f" }}
            />
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
              <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={handleRetake}>
                Retake
              </button>
              <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={handleSend}>
                Use Photo
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{ borderRadius: 14, overflow: "hidden", background: "#09090f", position: "relative" }}>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                style={{
                  width: "100%",
                  maxHeight: 320,
                  objectFit: "cover",
                  display: "block",
                  filter: activeFilter.css,
                  transform: isFront ? "scaleX(-1)" : "none",
                }}
              />
            </div>

            {/* Live Filter Strip */}
            <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterId(f.id)}
                  className={`btn btn-sm ${filterId === f.id ? "btn-primary" : "btn-outline"}`}
                  style={{ borderRadius: 999, fontSize: "0.74rem", padding: "4px 11px", flexShrink: 0 }}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSnap}
              style={{ borderRadius: 999, fontWeight: 700 }}
            >
              📸 Capture Photo
            </button>
          </>
        )}
      </div>
    </div>
  );
}
