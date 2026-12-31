import crypto from "node:crypto";
import type { CookieOptions, Request, Response } from "express";
import { ownerPasscodeCredentialVersion } from "./owner-passcode";

/**
 * Admin session: HttpOnly, Secure, SameSite=Lax cookie + signed stateless token.
 *
 * Pehle login endpoint ADMIN_SECRET ko hi token bana kar response me bhejta tha
 * aur frontend use localStorage me rakhta tha. Us design me:
 *  - secret browser ke JavaScript se readable tha (XSS par steal ho sakta tha),
 *  - token kabhi expire nahi hota tha,
 *  - logout ka koi server-side effect nahi tha.
 *
 * Ab browser sirf opaque signed session token rakhta hai (HttpOnly cookie),
 * token 8 ghante me expire hota hai (ya 30 din, jab owner ne "Remember this
 * device" select kiya ho), logout par `jti` revoke hota hai, aur
 * state-changing requests ke liye alag CSRF token chahiye.
 */
const SESSION_COOKIE_BASE_NAME = "bvps_admin_session";

/**
 * Production me `__Host-` prefix use hota hai. Ye browser-enforced hai:
 * cookie sirf Secure + host-only + Path=/ ke saath accept hoti hai, isliye koi
 * subdomain ya HTTP page ise overwrite/steal nahi kar sakta. Local HTTP dev me
 * prefix nahi lagta (warna dev me cookie set hi na hoti).
 */
export function sessionCookieName(): string {
  return process.env.NODE_ENV === "production"
    ? `__Host-${SESSION_COOKIE_BASE_NAME}`
    : SESSION_COOKIE_BASE_NAME;
}

/** Base name — tests aur backward-compatible reads ke liye. */
export const SESSION_COOKIE_NAME = SESSION_COOKIE_BASE_NAME;
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours (default session lifetime)
export const REMEMBERED_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days ("remember this device")
const MAX_TOKEN_LENGTH = 4096;

export type AdminSession = {
  email: string;
  csrf: string;
  jti: string;
  iat: number;
  exp: number;
  /**
   * Credential version. Password ya 2FA secret badalne par purani saari
   * sessions apne aap invalid ho jaati hain (server restart ka wait nahi).
   */
  v: string;
};

const revoked = new Map<string, number>();

function sessionSecret(): string {
  const secret = process.env.ADMIN_SESSION_SECRET;
  // Production me fallback nahi — sirf ADMIN_SESSION_SECRET hi session signing
  // ke liye use hota hai. Dev/local me ADMIN_SECRET bhi allowed hai.
  if (secret) return secret;
  if (process.env.NODE_ENV !== "production") return process.env.ADMIN_SECRET ?? "";
  return "";
}

/** Server par session signing configured hai ya nahi (login config check). */
export function sessionSigningConfigured(): boolean {
  return Boolean(sessionSecret());
}

/**
 * Password/2FA change karne par existing sessions ko invalid karne ke liye
 * signed session me credential version rakhte hain. Isme sirf HMAC digest
 * jaata hai — plaintext password kabhi token me nahi hota.
 */
function credentialVersion(secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(
      [
        "bvps-admin-credential-v1",
        process.env.ADMIN_PASSWORD ?? "",
        process.env.ADMIN_TOTP_SECRET ?? "",
        ownerPasscodeCredentialVersion(),
      ].join("|"),
    )
    .digest("hex")
    .slice(0, 20);
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  // Hash dono ko fixed length me la kar timingSafeEqual use karo.
  const ah = crypto.createHash("sha256").update(a).digest();
  const bh = crypto.createHash("sha256").update(b).digest();
  return ah.length === bh.length && crypto.timingSafeEqual(ah, bh);
}

/** Plain password/secret compare ke liye bhi constant-time helper. */
export function timingSafeStringEqual(a: string, b: string): boolean {
  return safeEqual(a, b);
}

/**
 * Admin session ki lifetime decide karta hai. Default 8 ghante; sirf
 * "Remember this device" ke liye (login me exact boolean `true` bheja gaya ho)
 * 30 din. Truthy strings / numbers kabhi 30-day session enable nahi karte —
 * server hi strict check karta hai (sirf exact `true` accepted).
 */
export function resolveSessionTtlMs(remember: unknown): number {
  return remember === true ? REMEMBERED_SESSION_TTL_MS : SESSION_TTL_MS;
}

export function createAdminSession(
  email: string,
  remember: boolean = false,
): { token: string; session: AdminSession; ttlMs: number } | null {
  const secret = sessionSecret();
  if (!secret) return null;

  const ttlMs = resolveSessionTtlMs(remember);
  const now = Date.now();
  const session: AdminSession = {
    email,
    csrf: crypto.randomBytes(32).toString("hex"),
    jti: crypto.randomBytes(16).toString("hex"),
    iat: now,
    exp: now + ttlMs,
    v: credentialVersion(secret),
  };
  const payload = b64url(JSON.stringify(session));
  const token = `${payload}.${sign(payload, secret)}`;
  return { token, session, ttlMs };
}

export function verifySessionToken(token: string | undefined | null): AdminSession | null {
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const secret = sessionSecret();
  if (!secret) return null;

  const dot = token.lastIndexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;

  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!safeEqual(signature, sign(payload, secret))) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object") return null;
  const session = parsed as Partial<AdminSession>;
  if (
    typeof session.email !== "string" ||
    typeof session.csrf !== "string" ||
    typeof session.jti !== "string" ||
    typeof session.exp !== "number" ||
    typeof session.iat !== "number" ||
    typeof session.v !== "string"
  ) {
    return null;
  }

  // Password / 2FA secret badla ho toh purani session turant invalid.
  if (!safeEqual(session.v, credentialVersion(secret))) return null;

  const now = Date.now();
  if (session.exp <= now || session.iat > now + 60_000) return null;
  if (revoked.has(session.jti)) return null;

  return session as AdminSession;
}

export function revokeSession(session: AdminSession | null | undefined) {
  if (!session) return;
  revoked.set(session.jti, session.exp);
  // Expired entries cleanup (chhota map, par unbounded grow na ho).
  if (revoked.size > 500) {
    const now = Date.now();
    for (const [jti, exp] of revoked) {
      if (exp <= now) revoked.delete(jti);
    }
  }
}

export function readSession(req: Request): AdminSession | null {
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  return verifySessionToken(cookies?.[sessionCookieName()]);
}

export function sessionCookieOptions(ttlMs: number = SESSION_TTL_MS): CookieOptions {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    // Production me frontend same-origin `/api/*` proxy use karta hai, isliye
    // `SameSite=Lax` kaafi hai aur CSRF surface ko `None` se chhota rakhta hai.
    // Local HTTP dev par bhi `lax` hi rehta hai.
    secure: isProd,
    sameSite: "lax",
    path: "/",
    priority: "high",
    // maxAge express me milliseconds me hota hai; Set-Cookie Max-Age header
    // isi ko seconds me convert karke deta hai (8h = 28800s, 30 din = 2592000s).
    maxAge: ttlMs,
  };
}

export function setSessionCookie(res: Response, token: string, ttlMs: number = SESSION_TTL_MS) {
  res.cookie(sessionCookieName(), token, sessionCookieOptions(ttlMs));
}

export function clearSessionCookie(res: Response) {
  const opts = sessionCookieOptions();
  res.clearCookie(sessionCookieName(), {
    httpOnly: opts.httpOnly,
    secure: opts.secure,
    sameSite: opts.sameSite,
    path: opts.path,
  });
}

/** Cookie-auth wali state-changing request ke liye CSRF token match. */
export function hasValidCsrf(req: Request, session: AdminSession): boolean {
  const header = req.headers["x-csrf-token"];
  const token = Array.isArray(header) ? header[0] : header;
  return typeof token === "string" && token.length > 0 && safeEqual(token, session.csrf);
}
