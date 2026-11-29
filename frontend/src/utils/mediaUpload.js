// Fast client-side image compression, direct signed Cloudinary upload, and attachment helpers.
import { apiRequest, apiUrl, getAccessToken } from "../api/client";

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Resize and compress large camera photos (e.g. 5MB -> ~220KB) on the client
 * before upload so mobile uploads feel instant without visible quality loss.
 */
export async function compressImageFile(file, maxDimension = 1600, quality = 0.82) {
  if (!file || !file.type || !file.type.startsWith("image/")) return file;
  if (file.type === "image/gif" || file.size < 300 * 1024) return file;

  return new Promise((resolve) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      let { width, height } = img;
      if (width > maxDimension || height > maxDimension) {
        if (width >= height) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        } else {
          width = Math.round((width * maxDimension) / height);
          height = maxDimension;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);

      const outType = file.type === "image/png" ? "image/png" : "image/jpeg";
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
            return;
          }
          const ext = outType === "image/png" ? ".png" : ".jpg";
          const baseName = (file.name || "photo").replace(/\.[^.]+$/, "");
          resolve(new File([blob], `${baseName}${ext}`, { type: outType, lastModified: Date.now() }));
        },
        outType,
        quality
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(file);
    };

    img.src = objUrl;
  });
}

/**
 * Returns the authenticated backend download/preview URL for a chat attachment.
 * Passes the JWT token in query string so opening PDFs/docs in a new tab works
 * cleanly while still enforcing ConversationMember access control on the backend.
 */
export function getAuthAttachmentUrl(att, forceDownload = false) {
  if (!att?.id) return apiUrl(att?.file || "");
  const base = apiUrl(att.download_url || `/api/messaging/attachments/${att.id}/download/`);
  const token = getAccessToken();
  const params = new URLSearchParams();
  if (token) params.set("token", token);
  if (forceDownload) params.set("dl", "1");
  const qs = params.toString();
  return qs ? `${base}${base.includes("?") ? "&" : "?"}${qs}` : base;
}

const RESOURCE_PREFIX = { image: "i:", video: "v:", raw: "r:" };

/**
 * Direct signed Browser -> Cloudinary upload (skips the Django/Render middle hop
 * for fast video/document uploads). Returns null if direct upload is disabled
 * (e.g. local dev without CLOUDINARY_URL), allowing seamless fallback.
 */
export async function directUploadToCloudinary(file, fileType, onProgress) {
  const sign = await apiRequest("/api/messaging/uploads/sign/", {
    method: "POST",
    body: JSON.stringify({
      file_name: file.name || "attachment",
      file_type: fileType,
      file_size: file.size || 0,
    }),
  });
  if (!sign?.direct_upload) return null;

  const form = new FormData();
  form.append("file", file);
  form.append("api_key", sign.api_key);
  form.append("timestamp", String(sign.timestamp));
  form.append("signature", sign.signature);
  form.append("folder", sign.folder);
  form.append("public_id", sign.public_id);

  const cloudData = await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", sign.upload_url, true);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && typeof onProgress === "function") {
        onProgress(Math.min(95, Math.round((ev.loaded / ev.total) * 95)));
      }
    };
    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300 && parsed.public_id) {
          resolve(parsed);
        } else {
          reject(new Error(parsed?.error?.message || "Direct cloud upload failed."));
        }
      } catch {
        reject(new Error("Direct cloud upload failed."));
      }
    };
    xhr.onerror = () => reject(new Error("Network error uploading file to cloud storage."));
    xhr.send(form);
  });

  const resType = cloudData.resource_type || sign.resource_type || "raw";
  const prefix = RESOURCE_PREFIX[resType] || "r:";
  const pubId = cloudData.public_id;
  const fmt = cloudData.format || "";
  const suffix = resType !== "raw" && fmt && !pubId.endsWith(`.${fmt}`) ? `.${fmt}` : "";

  return {
    cloudinary_ref: `${prefix}${pubId}${suffix}`,
    original_name: file.name || "attachment",
    file_size: file.size || 0,
    mime_type: file.type || "",
  };
}
