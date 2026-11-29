// Standard Web Crypto API End-to-End Encryption (ECDH P-256 + HKDF-SHA256 + AES-GCM-256)
// Private keys are generated non-extractable inside IndexedDB and NEVER sent to the server.

const KEY_DB_NAME = "tzchat_e2ee_keys_v1";
const KEY_STORE = "keypairs";
const E2EE_PREFIX = "e2ee:v1:";

function isWebCryptoAvailable() {
  return typeof window !== "undefined" && Boolean(window.crypto?.subtle);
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
    tx.onerror = () => reject(tx.error);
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

/**
 * Ensures the current user has a persistent non-extractable ECDH P-256 keypair
 * in IndexedDB and returns its public JWK for publishing to the server.
 */
export async function ensureDeviceKeyPair(userId) {
  if (!isWebCryptoAvailable() || !userId) return null;
  try {
    const existing = await loadStoredKeyPair(userId);
    if (existing?.privateKey && existing?.publicKeyJwk) {
      return existing;
    }
    const kp = await window.crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      false, // privateKey is non-extractable (cannot be exported or leaked)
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
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await window.crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, encoded);
  const envelope = {
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
    spk: kp.publicKeyJwk,
  };
  return `${E2EE_PREFIX}${JSON.stringify(envelope)}`;
}

export async function decryptFromPeer(userId, peerPublicKeyJwk, envelopeStr, isOwnMessage = false) {
  if (!isEncryptedEnvelope(envelopeStr)) return envelopeStr;
  if (!isWebCryptoAvailable()) return "🔒 Encrypted message";
  try {
    const kp = await ensureDeviceKeyPair(userId);
    if (!kp) return "🔒 Encrypted message";
    const parsed = JSON.parse(envelopeStr.slice(E2EE_PREFIX.length));
    // If we sent it, derive using the recipient's public key; if received, prefer sender's embedded key
    const remoteJwk = isOwnMessage ? peerPublicKeyJwk : parsed.spk || peerPublicKeyJwk;
    if (!remoteJwk) return "🔒 Encrypted message";
    const aesKey = await deriveSharedAesKey(kp.privateKey, remoteJwk);
    const iv = base64ToBytes(parsed.iv);
    const ct = base64ToBytes(parsed.ct);
    const plainBuf = await window.crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ct);
    return new TextDecoder().decode(plainBuf);
  } catch {
    return "🔒 Encrypted on another device";
  }
}
