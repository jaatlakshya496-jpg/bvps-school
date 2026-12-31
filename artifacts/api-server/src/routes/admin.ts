import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { desc, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  contactSubmissionsTable,
  admissionEnquiriesTable,
  feedbackSubmissionsTable,
  principalMessagesTable,
} from "@workspace/db";
import { z } from "zod";
import { requireAdmin } from "../lib/admin-auth";
import { publicError } from "../lib/http";
import {
  loginAccountLimiter,
  loginEmailLimiter,
  loginIpLimiter,
  passcodeLimiter,
  sitemapPasscodeGlobalLimiter,
  sitemapPasscodeIpLimiter,
} from "../lib/rate-limit";
import { verifyOwnerPasscode } from "../lib/owner-passcode";
import {
  clearSessionCookie,
  createAdminSession,
  readSession,
  revokeSession,
  sessionSigningConfigured,
  setSessionCookie,
  timingSafeStringEqual,
} from "../lib/session";
import {
  getTotpSecret,
  totpConfigState,
  verifyTotp,
  verifyTotpRecoveryCode,
} from "../lib/totp";

const router = Router();

const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ADMIN_SECRET = process.env.ADMIN_SECRET;

/**
 * GitHub OAuth (owner-only login).
 *
 * Render env vars:
 *  - GITHUB_OAUTH_CLIENT_ID / GITHUB_OAUTH_CLIENT_SECRET (GitHub OAuth App)
 *  - ADMIN_GITHUB_LOGINS = comma-separated GitHub usernames (owner only)
 *  - PUBLIC_SITE_ORIGIN = https://bvps-school.vercel.app
 *  - GITHUB_OAUTH_CALLBACK_URL (optional; default PUBLIC_SITE_ORIGIN + path)
 *
 * Production me admin portal sirf GitHub OAuth se khulta hai (neeche email/password
 * ke routes `NODE_ENV=production` par 404 dete hain). Local/dev me email/password
 * fallback ke roop me available rehta hai.
 */
const GITHUB_CLIENT_ID = process.env.GITHUB_OAUTH_CLIENT_ID;
const GITHUB_CLIENT_SECRET = process.env.GITHUB_OAUTH_CLIENT_SECRET;
const GITHUB_ALLOWED_LOGINS = (
  (process.env.ADMIN_GITHUB_LOGINS ?? "").trim() || "jaatlakshya496-jpg"
)
  .split(",")
  .map((login) => login.trim().toLowerCase())
  .filter(Boolean);
const PUBLIC_SITE_ORIGIN = (
  process.env.PUBLIC_SITE_ORIGIN ??
  process.env.SITE_ORIGIN ??
  "https://bvps-school.vercel.app"
).replace(/\/+$/, "");
const GITHUB_CALLBACK_URL =
  process.env.GITHUB_OAUTH_CALLBACK_URL || `${PUBLIC_SITE_ORIGIN}/api/admin/github/callback`;
const GITHUB_STATE_COOKIE = "bvps_github_oauth_state";
const GITHUB_STATE_TTL_MS = 10 * 60 * 1000;

function githubConfigError(): string | null {
  if (!GITHUB_CLIENT_ID || !GITHUB_CLIENT_SECRET) return "github_not_configured";
  if (!GITHUB_ALLOWED_LOGINS.length) return "github_allowlist_missing";
  return null;
}

function githubErrorRedirect(res: Response, code: string) {
  res.clearCookie(GITHUB_STATE_COOKIE, { path: "/api/admin/github" });
  // `/admin` bina session ke edge par 404 hai, isliye error home page par
  // dikhata hai (wahan App ek temporary notice render karta hai).
  res.redirect(302, `${PUBLIC_SITE_ORIGIN}/?github_error=${encodeURIComponent(code)}`);
}

const credentialSchema = z.object({
  email: z.string().trim().max(254).optional(),
  password: z.string().max(200).optional(),
  // 2FA enabled hone par 6-digit authenticator code (ya emergency recovery code).
  totp: z.string().trim().max(12).optional(),
  recoveryCode: z.string().trim().max(200).optional(),
  // "Remember this device" — sirf exact boolean `true` 30-day session enable karta.
  remember: z.boolean().optional(),
});

const ownerPasscodeSchema = z.object({
  passcode: z.string().trim().max(128),
});

/**
 * Login ke liye email/password + session signing zaroori hai. `ADMIN_SECRET`
 * (fee-page passcode) alag credential hai — uske bina bhi admin portal login
 * chalta rahega, taaki ek env var missing hone par poora portal na ruke.
 */
function adminConfigured(res: Response): boolean {
  const missing: string[] = [];
  if (!ADMIN_EMAIL) missing.push("ADMIN_EMAIL");
  if (!ADMIN_PASSWORD) missing.push("ADMIN_PASSWORD");
  if (!sessionSigningConfigured()) missing.push("ADMIN_SESSION_SECRET (32+ random chars)");
  if (missing.length) {
    res.status(500).json({
      success: false,
      error: `Admin login not configured. Missing: ${missing.join(", ")}.`,
    });
    return false;
  }
  return true;
}

function passcodeConfigured(res: Response): boolean {
  if (!ADMIN_SECRET) {
    res.status(500).json({
      success: false,
      error: "Fee passcode not configured. Set ADMIN_SECRET on the server.",
    });
    return false;
  }
  // Passcode unlock bhi wahi signed session deta hai, jisme admin email hota hai.
  if (!ADMIN_EMAIL) {
    res.status(500).json({
      success: false,
      error: "Admin not configured. Set ADMIN_EMAIL on the server.",
    });
    return false;
  }
  if (!sessionSigningConfigured()) {
    res.status(500).json({
      success: false,
      error: "Session signing not configured. Set ADMIN_SESSION_SECRET on the server.",
    });
    return false;
  }
  return true;
}

/** Brute-force ko slow karne ke liye failed login par chhota fixed delay. */
function failedLoginDelay(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 350));
}

function issueSession(res: Response, email: string, remember = false) {
  const created = createAdminSession(email, remember);
  if (!created) {
    res.status(500).json({ success: false, error: "Session could not be created. Check server configuration." });
    return false;
  }
  // Cookie maxAge server-side decide kar raha hai (8h default / 30 din remember).
  setSessionCookie(res, created.token, created.ttlMs);
  res.json({
    success: true,
    data: {
      email,
      csrfToken: created.session.csrf,
      expiresAt: new Date(created.session.exp).toISOString(),
    },
  });
  return true;
}

// Public config: login page isse decide karta hai ki "Continue with GitHub"
// button dikhana hai ya nahi. Koi secret leak nahi hota — sirf boolean.
router.get("/config", (_req: Request, res: Response) => {
  const totp = totpConfigState();
  res.json({
    success: true,
    data: {
      githubEnabled: githubConfigError() === null,
      // Frontend ko sirf boolean chahiye — secret kabhi response me nahi.
      totpEnabled: totp === "enabled",
      totpMisconfigured: totp === "misconfigured",
    },
  });
});

// GitHub OAuth start: random `state` HttpOnly cookie me rakhte hain (CSRF),
// phir browser ko GitHub par bhejte hain. Ye full-page redirect hai.
router.get("/github/start", loginIpLimiter, (_req: Request, res: Response) => {
  if (githubConfigError()) {
    res.status(503).json({
      success: false,
      error: "GitHub login is not configured on the server.",
    });
    return;
  }

  const state = crypto.randomBytes(24).toString("hex");
  res.cookie(GITHUB_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    // GitHub se wapas aana top-level GET navigation hai, isliye `lax` kaafi
    // hai (aur third-party cookie blocking se affected nahi hota, kyunki
    // callback site ke apne /api proxy path par aata hai).
    sameSite: "lax",
    path: "/api/admin/github",
    maxAge: GITHUB_STATE_TTL_MS,
  });

  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", GITHUB_CLIENT_ID!);
  url.searchParams.set("redirect_uri", GITHUB_CALLBACK_URL);
  url.searchParams.set("scope", "read:user");
  url.searchParams.set("state", state);
  url.searchParams.set("allow_signup", "false");
  res.redirect(302, url.toString());
});

// GitHub OAuth callback: code -> access token -> /user -> allowlist check.
// Sirf owner GitHub account (`ADMIN_GITHUB_LOGINS`, default repo owner) hi
// session paata hai. Owner login start URL: `/api/admin/github/start`.
router.get("/github/callback", async (req: Request, res: Response) => {
  const configError = githubConfigError();
  if (configError) {
    githubErrorRedirect(res, configError);
    return;
  }

  const state = typeof req.query.state === "string" ? req.query.state : "";
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  const expectedState = cookies?.[GITHUB_STATE_COOKIE];

  if (!state || typeof expectedState !== "string" || !timingSafeStringEqual(state, expectedState)) {
    githubErrorRedirect(res, "state_mismatch");
    return;
  }
  if (!code) {
    githubErrorRedirect(res, "missing_code");
    return;
  }

  try {
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_id: GITHUB_CLIENT_ID,
        client_secret: GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: GITHUB_CALLBACK_URL,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const tokenJson = (await tokenRes.json().catch(() => null)) as { access_token?: unknown } | null;
    const accessToken = typeof tokenJson?.access_token === "string" ? tokenJson.access_token : "";
    if (!tokenRes.ok || !accessToken) {
      console.error("[admin/github] token exchange failed", tokenRes.status, tokenJson);
      githubErrorRedirect(res, "token_exchange_failed");
      return;
    }

    const userRes = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "bvps-admin-portal",
      },
      signal: AbortSignal.timeout(15_000),
    });
    const userJson = (await userRes.json().catch(() => null)) as { login?: unknown } | null;
    const login = typeof userJson?.login === "string" ? userJson.login.toLowerCase() : "";
    if (!userRes.ok || !login) {
      console.error("[admin/github] user fetch failed", userRes.status, userJson);
      githubErrorRedirect(res, "github_user_failed");
      return;
    }

    if (!GITHUB_ALLOWED_LOGINS.includes(login)) {
      // Log me username rakho (secret nahi) taaki allowlist galti pakdi ja sake.
      console.warn(`[admin/github] rejected GitHub login: ${login}`);
      githubErrorRedirect(res, "not_owner");
      return;
    }

    const created = createAdminSession(`github:${login}`);
    if (!created) {
      githubErrorRedirect(res, "session_failed");
      return;
    }
    setSessionCookie(res, created.token, created.ttlMs);
    res.clearCookie(GITHUB_STATE_COOKIE, { path: "/api/admin/github" });
    res.redirect(302, `${PUBLIC_SITE_ORIGIN}/admin?github=ok`);
  } catch (err) {
    console.error("[admin/github] OAuth error:", err);
    githubErrorRedirect(res, "oauth_failed");
  }
});

/**
 * Hidden Sitemap owner-access gate (production owner login).
 *
 * Footer ke "Sitemap" column me chhupa hua lock icon isse passcode leta hai.
 * Passcode server par scrypt hash se constant-time verify hota hai; plaintext
 * passcode ya hash browser ko kabhi nahi jaata. Brute force par per-IP + global
 * rate limit aur failed attempt delay lage hain. Success par wahi HttpOnly
 * signed session cookie milti hai jo `/admin` portal ke liye zaroori hai
 * (`/admin` bina cookie ke Vercel edge par 404 rehta hai).
 */
router.post(
  "/passcode-login",
  sitemapPasscodeIpLimiter,
  sitemapPasscodeGlobalLimiter,
  async (req: Request, res: Response) => {
    if (!sessionSigningConfigured()) {
      res.status(503).json({ success: false, error: "Admin access is not configured on the server." });
      return;
    }

    const parsed = ownerPasscodeSchema.safeParse(req.body ?? {});
    const passcode = parsed.success ? parsed.data.passcode : "";
    const valid = verifyOwnerPasscode(passcode);

    if (!valid) {
      await failedLoginDelay();
      console.warn(`[admin/passcode-login] failed ip=${req.ip}`);
      res.status(401).json({ success: false, error: "Invalid passcode" });
      return;
    }

    console.info(`[admin/passcode-login] success ip=${req.ip}`);
    issueSession(res, ADMIN_EMAIL || "owner", false);
  },
);

// Email + password login. Success par HttpOnly cookie set hoti hai; response
// me sirf email, CSRF token aur expiry jaati hai — ADMIN_SECRET kabhi nahi.
// `remember` boolean optional hai; server hi decide karta hai ki session 8h (default)
// ya 30 din (sirf exact boolean `true` pe) rahegi.
//
// Security layers (sab server-side, frontend par koi bharosa nahi):
//  1. IP limiter (10 / 15 min) + email limiter (5 / 15 min) + global account
//     limiter (20 / 15 min) — distributed brute force bhi thak jaata hai.
//  2. Constant-time compare (email + password dono).
//  3. Optional 2FA (ADMIN_TOTP_SECRET) — authenticator code ya recovery code.
//  4. Fixed 350ms delay failed attempts par (credential stuffing slow).
//  5. Har attempt audit log hota hai (sirf IP + success flag, password nahi).
router.post(
  "/login",
  loginIpLimiter,
  loginEmailLimiter,
  loginAccountLimiter,
  async (req: Request, res: Response) => {
    // Production me admin sirf GitHub OAuth se khulta hai. Email/password
    // endpoint dev/local ke liye hai — production me route 404 deta hai.
    if (process.env.NODE_ENV === "production") {
      res.status(404).json({ success: false, error: "Not found" });
      return;
    }
    if (!adminConfigured(res)) return;

    const parsed = credentialSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ success: false, error: "Invalid email or password" });
      return;
    }

    const email = (parsed.data.email ?? "").trim().toLowerCase();
    const password = parsed.data.password ?? "";
    const emailOk = timingSafeStringEqual(email, (ADMIN_EMAIL ?? "").toLowerCase());
    const passwordOk = timingSafeStringEqual(password, ADMIN_PASSWORD ?? "");

    if (!emailOk || !passwordOk) {
      await failedLoginDelay();
      console.warn(`[admin/login] failed email/password attempt ip=${req.ip}`);
      res.status(401).json({ success: false, error: "Invalid email or password" });
      return;
    }

    // 2FA enabled ho toh authenticator code / recovery code zaroori hai.
    const totpState = totpConfigState();
    if (totpState === "misconfigured") {
      console.error("[admin/login] ADMIN_TOTP_SECRET is set but is not valid base32 — 2FA fails closed.");
      res.status(503).json({
        success: false,
        error: "Two-factor authentication is misconfigured on the server (ADMIN_TOTP_SECRET).",
      });
      return;
    }
    if (totpState === "enabled") {
      const secret = getTotpSecret()!;
      const code = parsed.data.totp ?? "";
      const recovery = parsed.data.recoveryCode ?? "";
      const recoveryUsed = recovery.length > 0 && verifyTotpRecoveryCode(recovery);
      const codeOk = verifyTotp(secret, code) || recoveryUsed;
      if (!codeOk) {
        await failedLoginDelay();
        console.warn(`[admin/login] failed 2FA attempt ip=${req.ip}`);
        res.status(401).json({
          success: false,
          error: "Authenticator code galat hai ya missing hai. App me 6-digit code daalein.",
          totpRequired: true,
        });
        return;
      }
      if (recoveryUsed) {
        console.warn(`[admin/login] recovery code used ip=${req.ip} (rotate it now)`);
      }
    }

    console.info(`[admin/login] success ip=${req.ip} remember=${parsed.data.remember === true}`);
    issueSession(res, ADMIN_EMAIL!, parsed.data.remember === true);
  },
);

// Fee editor ka passcode gate. Purana design ADMIN_SECRET ko localStorage me
// rakhta tha; ab passcode sirf ek baar verify hota hai aur HttpOnly cookie
// milti hai — browser me kabhi secret store nahi hota.
router.post("/session", passcodeLimiter, (req: Request, res: Response) => {
  // Legacy fee-page passcode unlock production me band hai — owner GitHub
  // login se session paata hai. Dev me convenience ke liye rakha hai.
  if (process.env.NODE_ENV === "production") {
    res.status(404).json({ success: false, error: "Not found" });
    return;
  }
  if (!passcodeConfigured(res)) return;

  const secret = typeof req.body?.secret === "string" ? req.body.secret : "";
  if (!secret || secret.length > 200 || !timingSafeStringEqual(secret, ADMIN_SECRET!)) {
    console.warn(`[admin/session] failed passcode attempt ip=${req.ip}`);
    res.status(401).json({ success: false, error: "Invalid passcode" });
    return;
  }

  console.info(`[admin/session] passcode unlock ip=${req.ip}`);
  issueSession(res, ADMIN_EMAIL!);
});

router.post("/logout", (req: Request, res: Response) => {
  revokeSession(readSession(req));
  clearSessionCookie(res);
  res.json({ success: true });
});

router.get("/status", requireAdmin, (_req: Request, res: Response) => {
  const session = readSession(_req);
  res.json({
    success: true,
    data: {
      email: session?.email ?? ADMIN_EMAIL ?? "admin",
      // Page reload ke baad frontend ko mutation requests ke liye CSRF token
      // chahiye. Ye token sirf authenticated response me jaata hai aur cookie
      // ke bina kaam nahi aata.
      csrfToken: session?.csrf ?? null,
      expiresAt: session ? new Date(session.exp).toISOString() : null,
      mode: "cookie",
      totpEnabled: totpConfigState() === "enabled",
    },
  });
});

function pagination(req: Request): { limit: number; offset: number } {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  return { limit, offset };
}

router.get("/contact", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { limit, offset } = pagination(req);
    const rows = await db
      .select()
      .from(contactSubmissionsTable)
      .orderBy(desc(contactSubmissionsTable.createdAt))
      .limit(limit)
      .offset(offset);
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(503).json({ success: false, error: publicError(err, "Messages could not be loaded.") });
  }
});

router.get("/admissions", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { limit, offset } = pagination(req);
    const rows = await db
      .select()
      .from(admissionEnquiriesTable)
      .orderBy(desc(admissionEnquiriesTable.createdAt))
      .limit(limit)
      .offset(offset);
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(503).json({ success: false, error: publicError(err, "Admissions could not be loaded.") });
  }
});

router.get("/feedback", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { limit, offset } = pagination(req);
    const rows = await db
      .select()
      .from(feedbackSubmissionsTable)
      .orderBy(desc(feedbackSubmissionsTable.createdAt))
      .limit(limit)
      .offset(offset);
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(503).json({ success: false, error: publicError(err, "Feedback could not be loaded.") });
  }
});

router.get("/principal", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { limit, offset } = pagination(req);
    const rows = await db
      .select()
      .from(principalMessagesTable)
      .orderBy(desc(principalMessagesTable.createdAt))
      .limit(limit)
      .offset(offset);
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(503).json({ success: false, error: publicError(err, "Principal messages could not be loaded.") });
  }
});

// Submission delete (garbage/spam cleaning)
router.delete("/:kind/:id", requireAdmin, async (req: Request, res: Response) => {
  const kind = String(req.params.kind ?? "");
  const id = Number(req.params.id);
  if (!["contact", "admissions", "feedback", "principal"].includes(kind) || !Number.isInteger(id) || id <= 0) {
    res.status(400).json({ success: false, error: "Invalid request" });
    return;
  }
  try {
    if (kind === "contact") await db.delete(contactSubmissionsTable).where(eq(contactSubmissionsTable.id, id));
    else if (kind === "admissions") await db.delete(admissionEnquiriesTable).where(eq(admissionEnquiriesTable.id, id));
    else if (kind === "principal") await db.delete(principalMessagesTable).where(eq(principalMessagesTable.id, id));
    else await db.delete(feedbackSubmissionsTable).where(eq(feedbackSubmissionsTable.id, id));
    res.json({ success: true, message: "Deleted" });
  } catch (err) {
    res.status(503).json({ success: false, error: publicError(err, "Delete failed. Please try again.") });
  }
});

export default router;
