import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";

/**
 * AES-256-GCM encryption for LeetCode session cookies.
 *
 * Cookies are bearer credentials for leetcode.com, so they are never stored
 * in plaintext. The key comes from LEETCODE_ENCRYPTION_KEY (hex or base64
 * 32-byte value, or any passphrase string which is stretched with scrypt).
 * When no dedicated key is set we fall back to BETTER_AUTH_SECRET so local
 * dev works without another env var, still never in plaintext.
 */

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;

let cachedKey: Buffer | null = null;

function loadKey(): Buffer {
  if (cachedKey) return cachedKey;
  const raw =
    process.env.LEETCODE_ENCRYPTION_KEY ?? process.env.BETTER_AUTH_SECRET ?? "";
  if (!raw) {
    throw new Error(
      "LEETCODE_ENCRYPTION_KEY (or BETTER_AUTH_SECRET) is not set — cannot encrypt LeetCode cookies",
    );
  }
  // Accept a proper 32-byte key encoded as hex/base64, otherwise stretch
  // any passphrase with scrypt so short secrets still yield a full key.
  const asHex = /^[0-9a-fA-F]{64}$/.test(raw.trim())
    ? Buffer.from(raw.trim(), "hex")
    : null;
  const asBase64 = Buffer.from(raw.trim(), "base64");
  if (asHex && asHex.length === KEY_BYTES) {
    cachedKey = asHex;
  } else if (
    asBase64.length === KEY_BYTES &&
    asBase64.toString("base64").replace(/=+$/, "") ===
      raw.trim().replace(/=+$/, "")
  ) {
    cachedKey = asBase64;
  } else {
    cachedKey = scryptSync(raw, "keystone-leetcode-cookie-v1", KEY_BYTES);
  }
  return cachedKey;
}

/** For tests that rotate env vars between cases. */
export function resetLeetCodeKeyCache(): void {
  cachedKey = null;
}

export function encryptLeetCodeSecret(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, loadKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptLeetCodeSecret(payload: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Malformed encrypted LeetCode secret");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv(
    ALGORITHM,
    loadKey(),
    Buffer.from(ivB64, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/** Redact a secret for logs: keep only a short fingerprint. */
export function fingerprintSecret(value: string): string {
  if (!value) return "(empty)";
  return `${value.slice(0, 4)}…${value.slice(-4)} (${value.length} chars)`;
}
