// Standard Web Crypto API End-to-End Encryption (ECDH P-256 + HKDF-SHA256 + AES-GCM-256)
// Private keys are generated non-extractable inside IndexedDB and NEVER sent to the server.

const KEY_DB_NAME = "tzchat_e2ee_keys_v1";
const KEY_STORE = "keypairs";
const E2EE_PREFIX = "e2ee:v1:";
const PLAIN_CACHE_KEY = "tzchat_e2ee_plain_cache_v1";
const MAX_PLAIN_CACHE = 400;

export const UNDECRYPTABLE_FALLBACK = "Encrypted message (sent from another device)";

function isWebCryptoAvailable() {
  return typeof window !== "undefined" && Boolean(window.crypto?.subtle);
}

function readPlainCache() {
  try {
    const raw = localStorage.getItem(PLAIN_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function savePlainToCache(iv, plaintext) {
  if (!iv || typeof plaintext !== "string") return;
  try {
    const cache = readPlainCache();
    cache[iv] = plaintext;
    const keys = Object.keys(cache);
    if (keys.length > MAX_PLAIN_CACHE) {
      keys.slice(0, keys.length - MAX_PLAIN_CACHE).forEach((k) => delete cache[k]);
    }
    localStorage.setItem(PLAIN_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota errors
  }
}

function getPlainFromCache(iv) {
  if (!iv) return null;
  const cache = readPlainCache();
  return typeof cache[iv] === "string" ? cache[iv] : null;
}

function openKeyDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(KEY_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(KEY_STORE)) {
        req.result.createObjectStore(KEY_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadStoredKeyPair(userId) {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, "readonly");
    const req = tx.objectStore(KEY_STORE).get(`user_${userId}`);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function saveStoredKeyPair(userId, record) {
  const db = await openKeyDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, "readwrite");
    tx.objectStore(KEY_STORE).put(record, `user_${userId}`);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(req.error);
  });
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function isEncryptedEnvelope(text) {
  return typeof text === "string" && text.startsWith(E2EE_PREFIX);
}

export async function ensureDeviceKeyPair(userId) {
  if (!isWebCryptoAvailable() || !userId) return null;
  try {
    const existing = await loadStoredKeyPair(userId);
    if (existing?.privateKey && existing?.publicKeyJwk) {
      return existing;
    }
    const kp = await window.crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"]
    );
    const publicKeyJwk = await window.crypto.subtle.exportKey("jwk", kp.publicKey);
    const safePublicJwk = {
      kty: publicKeyJwk.kty,
      crv: publicKeyJwk.crv,
      x: publicKeyJwk.x,
      y: publicKeyJwk.y,
    };
    const record = { privateKey: kp.privateKey, publicKeyJwk: safePublicJwk };
    await saveStoredKeyPair(userId, record);
    return record;
  } catch {
    return null;
  }
}

async function deriveSharedAesKey(privateKey, peerPublicKeyJwk) {
  const peerPubKey = await window.crypto.subtle.importKey(
    "jwk",
    peerPublicKeyJwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const sharedBits = await window.crypto.subtle.deriveBits(
    { name: "ECDH", public: peerPubKey },
    privateKey,
    256
  );
  const hkdfKey = await window.crypto.subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
  return window.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(32),
      info: new TextEncoder().encode("TZChat-E2EE-v1"),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptForPeer(userId, peerPublicKeyJwk, plaintext) {
  if (!isWebCryptoAvailable() || !peerPublicKeyJwk || !plaintext) return null;
  const kp = await ensureDeviceKeyPair(userId);
  if (!kp) return null;
  const aesKey = await deriveSharedAesKey(kp.privateKey, peerPublicKeyJwk);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const ivB64 = bytesToBase64(iv);
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await window.crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, encoded);
  // Remember our own sent plaintext locally by IV so it ALWAYS displays cleanly on this device
  savePlainToCache(ivB64, plaintext);
  const envelope = {
    iv: ivB64,
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
    spk: kp.publicKeyJwk,
    rpk: peerPublicKeyJwk,
  };
  return `${E2EE_PREFIX}${JSON.stringify(envelope)}`;
}

/**
 * Decrypts an E2EE envelope.
 * Returns:
 *  - decrypted string if successful
 *  - null if peerPublicKeyJwk is still loading (caller should retry once key arrives)
 *  - UNDECRYPTABLE_FALLBACK if permanently undecryptable on this device
 */
export async function decryptFromPeer(userId, peerPublicKeyJwk, envelopeStr, isOwnMessage = false) {
  if (!isEncryptedEnvelope(envelopeStr)) return envelopeStr;
  let parsed = null;
  try {
    parsed = JSON.parse(envelopeStr.slice(E2EE_PREFIX.length));
  } catch {
    return UNDECRYPTABLE_FALLBACK;
  }

  // 1. Check local plaintext cache first (instant & resilient to key rotations)
  const cached = getPlainFromCache(parsed.iv);
  if (cached !== null) return cached;

  if (!isWebCryptoAvailable()) return UNDECRYPTABLE_FALLBACK;
  const kp = await ensureDeviceKeyPair(userId);
  if (!kp) return UNDECRYPTABLE_FALLBACK;

  // Build candidate remote keys to try
  const candidateKeys = isOwnMessage
    ? [parsed.rpk, peerPublicKeyJwk].filter(Boolean)
    : [parsed.spk, peerPublicKeyJwk].filter(Boolean);

  if (candidateKeys.length === 0) {
    // Peer public key has not loaded yet — signal caller to retry
    return null;
  }

  const iv = base64ToBytes(parsed.iv);
  const ct = base64ToBytes(parsed.ct);

  for (const remoteJwk of candidateKeys) {
    try {
      const aesKey = await deriveSharedAesKey(kp.privateKey, remoteJwk);
      const plainBuf = await window.crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ct);
      const text = new TextDecoder().decode(plainBuf);
      savePlainToCache(parsed.iv, text);
      return text;
    } catch {
      // Try next candidate key
    }
  }

  // If peerPublicKeyJwk hasn't loaded yet, return null so we retry when it arrives
  if (!peerPublicKeyJwk) return null;
  return UNDECRYPTABLE_FALLBACK;
}
