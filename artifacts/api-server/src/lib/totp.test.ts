import { describe, it, expect } from "vitest";
import {
  base32Decode,
  base32Encode,
  generateTotpCode,
  isValidBase32,
  normalizeBase32,
  verifyTotp,
} from "./totp";

// RFC 6238 Appendix B test seed: ASCII "12345678901234567890".
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("TOTP (2FA)", () => {
  it("encodes and decodes base32 correctly", () => {
    const bytes = Buffer.from("12345678901234567890", "ascii");
    const encoded = base32Encode(bytes);
    expect(encoded).toBe(RFC_SECRET);
    expect(base32Decode(encoded).toString("ascii")).toBe("12345678901234567890");
    expect(normalizeBase32("gezd gnbv-gy3t qojq")).toBe("GEZDGNBVGY3TQOJQ");
  });

  it("matches RFC 6238 SHA-1 test vectors (6-digit truncation)", () => {
    const vectors: Array<[number, string]> = [
      [59, "287082"],
      [1111111109, "081804"],
      [1111111111, "050471"],
      [1234567890, "005924"],
      [2000000000, "279037"],
      [20000000000, "353130"],
    ];

    for (const [seconds, expected] of vectors) {
      expect(generateTotpCode(RFC_SECRET, seconds * 1000)).toBe(expected);
    }
  });

  it("accepts the current code and rejects wrong / malformed codes", () => {
    const now = 1_700_000_000_000;
    const code = generateTotpCode(RFC_SECRET, now);

    expect(verifyTotp(RFC_SECRET, code, { timeMs: now })).toBe(true);
    expect(verifyTotp(RFC_SECRET, "000000", { timeMs: now })).toBe(false);
    expect(verifyTotp(RFC_SECRET, "", { timeMs: now })).toBe(false);
    expect(verifyTotp(RFC_SECRET, "12345", { timeMs: now })).toBe(false);
    expect(verifyTotp(RFC_SECRET, "abcdef", { timeMs: now })).toBe(false);
    expect(verifyTotp("not-base32!", code, { timeMs: now })).toBe(false);
  });

  it("allows one 30-second step of clock skew in either direction", () => {
    const now = 1_700_000_000_000;
    const previous = generateTotpCode(RFC_SECRET, now - 30_000);
    const next = generateTotpCode(RFC_SECRET, now + 30_000);
    const tooOld = generateTotpCode(RFC_SECRET, now - 90_000);

    expect(verifyTotp(RFC_SECRET, previous, { timeMs: now })).toBe(true);
    expect(verifyTotp(RFC_SECRET, next, { timeMs: now })).toBe(true);
    expect(verifyTotp(RFC_SECRET, tooOld, { timeMs: now })).toBe(false);
  });

  it("detects valid and invalid secrets for configuration checks", () => {
    expect(isValidBase32(RFC_SECRET)).toBe(true);
    expect(isValidBase32("GEZD-GNBV GY3TQOJQ")).toBe(true);
    expect(isValidBase32("NOT-A-SECRET!")).toBe(false);
    expect(isValidBase32("")).toBe(false);
  });
});
