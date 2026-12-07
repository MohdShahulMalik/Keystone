// Intent: LeetCode cookies are bearer credentials. They must round-trip
// through AES-256-GCM, fail loudly on tampering, and the key cache must be
// resettable for env rotation in tests.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  decryptLeetCodeSecret,
  encryptLeetCodeSecret,
  fingerprintSecret,
  resetLeetCodeKeyCache,
} from "@/lib/leetcode/crypto";

const HEX_KEY = "ab".repeat(32);

beforeEach(() => {
  process.env.LEETCODE_ENCRYPTION_KEY = HEX_KEY;
  resetLeetCodeKeyCache();
});

afterEach(() => {
  delete process.env.LEETCODE_ENCRYPTION_KEY;
  resetLeetCodeKeyCache();
});

describe("leetcode cookie crypto", () => {
  test("round-trips a session cookie", () => {
    const secret = "eyJhbGciOiJIUzI1NiJ9.session-value-here";
    const encrypted = encryptLeetCodeSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(encrypted.startsWith("v1.")).toBe(true);
    expect(decryptLeetCodeSecret(encrypted)).toBe(secret);
  });

  test("every encryption uses a fresh IV", () => {
    const a = encryptLeetCodeSecret("same-value");
    const b = encryptLeetCodeSecret("same-value");
    expect(a).not.toBe(b);
    expect(decryptLeetCodeSecret(a)).toBe("same-value");
    expect(decryptLeetCodeSecret(b)).toBe("same-value");
  });

  test("tampered ciphertext fails authentication", () => {
    const encrypted = encryptLeetCodeSecret("secret");
    const parts = encrypted.split(".");
    parts[3] = Buffer.from("tampered-bytes").toString("base64url");
    expect(() => decryptLeetCodeSecret(parts.join("."))).toThrow();
  });

  test("malformed payloads are rejected", () => {
    expect(() => decryptLeetCodeSecret("not-a-payload")).toThrow();
    expect(() => decryptLeetCodeSecret("v2.a.b.c")).toThrow();
  });

  test("a passphrase-style env value still derives a working key", () => {
    process.env.LEETCODE_ENCRYPTION_KEY = "correct horse battery staple";
    resetLeetCodeKeyCache();
    const encrypted = encryptLeetCodeSecret("csrf-token-value");
    expect(decryptLeetCodeSecret(encrypted)).toBe("csrf-token-value");
  });

  test("fingerprint never reveals the middle of a secret", () => {
    const fp = fingerprintSecret("abcdefghijklmnopqrstuvwxyz");
    expect(fp).not.toContain("mnop");
    expect(fp).toContain("(26 chars)");
  });
});
