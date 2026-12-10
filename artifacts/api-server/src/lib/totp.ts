import crypto from "node:crypto";

/**
 * Owner-only TOTP (RFC 6238) 2FA — Google Authenticator / Authy / Microsoft
 * Authenticator compatible.
 *
 * Design:
 *  - Secret sirf server environment (`ADMIN_TOTP_SECRET`) me rehta hai. Kabhi
 *    API response me nahi jaata, kabhi DB me nahi likha jaata.
 *  - `ADMIN_TOTP_SECRET` set na ho toh 2FA off rehta hai (email/password login
 *    pehle jaisa chalta hai). Isse owner kabhi lockout nahi hota.
 *  - `ADMIN_TOTP_RECOVERY_CODE` optional emergency code hai (phone kho jaye toh).
 *  - Invalid base32 secret ko silently ignore nahi karte — login fail-closed
 *    hota hai aur log me clear configuration error aata hai.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const DEFAULT_DIGITS = 6;
const DEFAULT_PERIOD_SECONDS = 30;
const DEFAULT_WINDOW = 1; // ±30s clock skew allowed

/** Secret me spaces, dashes aur `=` padding allowed hai (copy-paste friendly). */
export function normalizeBase32(input: string): string {
  return input.replace(/[\s-]/g, "").replace(/=+$/g, "").toUpperCase();
}

export function isValidBase32(input: string): boolean {
  const normalized = normalizeBase32(input);
  if (!normalized) return false;
  for (const char of normalized) {
    if (!BASE32_ALPHABET.includes(char)) return false;
  }
  return true;
}

export function base32Decode(input: string): Buffer {
  const normalized = normalizeBase32(input);
  if (!normalized) return Buffer.alloc(0);

  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (const char of normalized) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error("Invalid base32 character");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((value >>> bits) & 0xff);
    }
  }

  return Buffer.from(output);
}

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32_ALPHABET[(value >>> bits) & 0x1f];
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f];
  }

  return output;
}

export function generateTotpSecret(bytes = 20): string {
  return base32Encode(crypto.randomBytes(bytes));
}

function hotp(secret: string, counter: number, digits = DEFAULT_DIGITS): string {
  const key = base32Decode(secret);
  if (!key.length) throw new Error("Empty TOTP secret");

  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));

  const digest = crypto.createHmac("sha1", key).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % 10 ** digits).padStart(digits, "0");
}

export function generateTotpCode(
  secret: string,
  timeMs: number = Date.now(),
  periodSeconds = DEFAULT_PERIOD_SECONDS,
): string {
  const counter = Math.floor(timeMs / 1000 / periodSeconds);
  return hotp(secret, counter);
}

function safeEqual(a: string, b: string): boolean {
  const ah = crypto.createHash("sha256").update(a).digest();
  const bh = crypto.createHash("sha256").update(b).digest();
  return ah.length === bh.length && crypto.timingSafeEqual(ah, bh);
}

/**
 * 6-digit code verify karta hai. Default ±1 time-step (30s) window, taaki
 * phone aur server ke chhote clock difference se login fail na ho.
 */
export function verifyTotp(
  secret: string,
  code: string,
  options: { timeMs?: number; window?: number } = {},
): boolean {
  const normalized = String(code ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized)) return false;
  if (!isValidBase32(secret)) return false;

  const timeMs = options.timeMs ?? Date.now();
  const window = options.window ?? DEFAULT_WINDOW;
  const counter = Math.floor(timeMs / 1000 / DEFAULT_PERIOD_SECONDS);

  for (let offset = -window; offset <= window; offset += 1) {
    const candidateCounter = counter + offset;
    if (candidateCounter < 0) continue;
    const candidate = hotp(secret, candidateCounter);
    if (safeEqual(candidate, normalized)) return true;
  }
  return false;
}

export function totpUri(secret: string, accountName: string, issuer = "BVPS Admin"): string {
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const params = new URLSearchParams({
    secret: normalizeBase32(secret),
    issuer,
    algorithm: "SHA1",
    digits: String(DEFAULT_DIGITS),
    period: String(DEFAULT_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export type TotpConfigState = "disabled" | "enabled" | "misconfigured";

export function totpConfigState(): TotpConfigState {
  const raw = process.env.ADMIN_TOTP_SECRET;
  if (!raw || !raw.trim()) return "disabled";
  return isValidBase32(raw) ? "enabled" : "misconfigured";
}

export function getTotpSecret(): string | null {
  if (totpConfigState() !== "enabled") return null;
  return normalizeBase32(process.env.ADMIN_TOTP_SECRET!);
}

/** Optional single emergency recovery code (bcrypt ki zaroorat nahi — env secret hai). */
export function verifyTotpRecoveryCode(code: string): boolean {
  const expected = process.env.ADMIN_TOTP_RECOVERY_CODE;
  if (!expected || expected.length < 8) return false;
  return safeEqual(String(code ?? "").trim(), expected.trim());
}
