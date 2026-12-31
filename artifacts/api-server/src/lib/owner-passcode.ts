import crypto from "node:crypto";

/**
 * Owner-only portal passcode (Sitemap page par hidden entry se unlock hota hai).
 *
 * Passcode plaintext repo me kabhi store nahi hota — sirf scrypt hash.
 * Server env `ADMIN_PASSCODE_HASH` se hash rotate kiya ja sakta hai; na ho toh
 * embedded hash use hota hai. Format: `scrypt$<saltHex>$<hashHex>`.
 */
const EMBEDDED_PASSCODE_HASH =
  "scrypt$aa61e0ca51d7fada441aafd929018aa7$c3af4f6e124fdc2b68d4468b132e8d8fd3d75d21492018e06060d86ff8949bdba0799051c65dc3a2e65b3a8668eedd248a22c0fd631387b1389fb9d8575fc47d";

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 64;
const MAX_PASSCODE_LENGTH = 128;

function configuredHash(): string {
  return (process.env.ADMIN_PASSCODE_HASH ?? "").trim() || EMBEDDED_PASSCODE_HASH;
}

function parseHash(raw: string): { salt: Buffer; expected: Buffer } | null {
  const parts = raw.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return null;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  if (salt.length < 16 || expected.length !== KEY_LENGTH) return null;
  return { salt, expected };
}

/** Passcode ko constant-time compare karta hai; invalid config par fail-closed. */
export function verifyOwnerPasscode(input: unknown): boolean {
  if (typeof input !== "string" || !input || input.length > MAX_PASSCODE_LENGTH) return false;
  const parsed = parseHash(configuredHash());
  if (!parsed) return false;
  try {
    const actual = crypto.scryptSync(input, parsed.salt, parsed.expected.length, SCRYPT_PARAMS);
    return actual.length === parsed.expected.length && crypto.timingSafeEqual(actual, parsed.expected);
  } catch {
    return false;
  }
}

/**
 * Session token me credential version ke liye — passcode hash badalne par purani
 * sessions turant invalid ho jaati hain (plaintext/hash token me nahi jaata).
 */
export function ownerPasscodeCredentialVersion(): string {
  return crypto.createHash("sha256").update(configuredHash()).digest("hex").slice(0, 20);
}
