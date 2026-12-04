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
import { loginEmailLimiter, loginIpLimiter, passcodeLimiter } from "../lib/rate-limit";
import {
  clearSessionCookie,
  createAdminSession,
  readSession,
  revokeSession,
  setSessionCookie,
  timingSafeStringEqual,
} from "../lib/session";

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
 * Email/password login hamesha fallback ke roop me available rehta hai.
 */
const GITHUB_CLIENT_ID = process.env.GITHUB_OAUTH_CLIENT_ID;
const GITHUB_CLIENT_SECRET = process.env.GITHUB_OAUTH_CLIENT_SECRET;
const GITHUB_ALLOWED_LOGINS = (process.env.ADMIN_GITHUB_LOGINS ?? "")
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
  // Query param frontend login page padhta hai aur friendly message dikhata hai.
  res.redirect(302, `${PUBLIC_SITE_ORIGIN}/admin?github_error=${encodeURIComponent(code)}`);
}

const credentialSchema = z.object({
  email: z.string().trim().max(254).optional(),
  password: z.string().max(200).optional(),
  // "Remember this device" — sirf exact boolean `true` 30-day session enable karta.
  remember: z.boolean().optional(),
});

function adminConfigured(res: Response): boolean {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !ADMIN_SECRET) {
    res.status(500).json({
      success: false,
      error: "Admin not configured. Set ADMIN_EMAIL, ADMIN_PASSWORD and ADMIN_SECRET on the server.",
    });
    return false;
  }
  return true;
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
  res.json({
    success: true,
    data: { githubEnabled: githubConfigError() === null },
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
// Sirf `ADMIN_GITHUB_LOGINS` me listed username hi session paata hai.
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

// Email + password login. Success par HttpOnly cookie set hoti hai; response
// me sirf email, CSRF token aur expiry jaati hai — ADMIN_SECRET kabhi nahi.
// `remember` boolean optional hai; server hi decide karta hai ki session 8h (default)
// ya 30 din (sirf exact boolean `true` pe) rahegi.
router.post("/login", loginIpLimiter, loginEmailLimiter, (req: Request, res: Response) => {
  if (!adminConfigured(res)) return;

  const parsed = credentialSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ success: false, error: "Invalid email or password" });
    return;
  }

  const email = parsed.data.email ?? "";
  const password = parsed.data.password ?? "";
  const emailOk = email.trim().toLowerCase() === ADMIN_EMAIL!.toLowerCase();
  const passwordOk = timingSafeStringEqual(password, ADMIN_PASSWORD!);

  if (!emailOk || !passwordOk) {
    res.status(401).json({ success: false, error: "Invalid email or password" });
    return;
  }

  issueSession(res, ADMIN_EMAIL!, parsed.data.remember === true);
});

// Fee editor ka passcode gate. Purana design ADMIN_SECRET ko localStorage me
// rakhta tha; ab passcode sirf ek baar verify hota hai aur cookie milti hai.
router.post("/session", passcodeLimiter, (req: Request, res: Response) => {
  if (!adminConfigured(res)) return;

  const secret = typeof req.body?.secret === "string" ? req.body.secret : "";
  if (!secret || secret.length > 200 || !timingSafeStringEqual(secret, ADMIN_SECRET!)) {
    res.status(401).json({ success: false, error: "Invalid passcode" });
    return;
  }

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
      mode: session ? "cookie" : "legacy-key",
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
