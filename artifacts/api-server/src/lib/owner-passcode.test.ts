import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ownerPasscodeCredentialVersion, verifyOwnerPasscode } from "./owner-passcode";

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function makeHash(passcode: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(passcode, salt, 64, SCRYPT_PARAMS);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

describe("owner passcode (sitemap hidden admin access)", () => {
  const prev = process.env.ADMIN_PASSCODE_HASH;

  afterEach(() => {
    if (prev === undefined) delete process.env.ADMIN_PASSCODE_HASH;
    else process.env.ADMIN_PASSCODE_HASH = prev;
  });

  it("verifies the configured passcode via scrypt hash and rejects wrong ones", () => {
    process.env.ADMIN_PASSCODE_HASH = makeHash("unit-test-passcode");
    expect(verifyOwnerPasscode("unit-test-passcode")).toBe(true);
    expect(verifyOwnerPasscode("unit-test-passcode ")).toBe(false);
    expect(verifyOwnerPasscode("wrong")).toBe(false);
    expect(verifyOwnerPasscode("")).toBe(false);
    expect(verifyOwnerPasscode("x".repeat(200))).toBe(false);
    expect(verifyOwnerPasscode(null)).toBe(false);
  });

  it("fails closed when the configured hash is malformed", () => {
    process.env.ADMIN_PASSCODE_HASH = "not-a-valid-hash";
    expect(verifyOwnerPasscode("unit-test-passcode")).toBe(false);

    process.env.ADMIN_PASSCODE_HASH = "scrypt$abcd$abcd";
    expect(verifyOwnerPasscode("unit-test-passcode")).toBe(false);
  });

  it("changes the credential version when the passcode hash changes", () => {
    process.env.ADMIN_PASSCODE_HASH = makeHash("passcode-a");
    const first = ownerPasscodeCredentialVersion();
    expect(first).toHaveLength(20);

    process.env.ADMIN_PASSCODE_HASH = makeHash("passcode-b");
    const second = ownerPasscodeCredentialVersion();
    expect(second).toHaveLength(20);
    expect(second).not.toBe(first);
  });
});
