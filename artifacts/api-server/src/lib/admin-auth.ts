import type { NextFunction, Request, Response } from "express";
import { hasValidCsrf, readSession } from "./session";

/**
 * Server-side admin authorization — har admin endpoint par lagta hai.
 *
 * Sirf ek hi mode support hai: **HttpOnly signed session cookie** (email/password
 * login ya GitHub OAuth se milti hai) + state-changing requests ke liye
 * `x-csrf-token` header.
 *
 * Purana `x-admin-key: ADMIN_SECRET` bypass (jisme long-lived master secret
 * browser/scripts me rakha jaata tha) poora hata diya gaya hai. Ab frontend
 * kabhi koi admin secret store nahi karta, aur sirf session cookie kaafi nahi
 * hoti — CSRF token bhi chahiye.
 *
 * Frontend ke kisi bhi check par bharosa nahi kiya jaata.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const session = readSession(req);

  if (!session) {
    res.status(401).json({ success: false, error: "Unauthorized. Please log in again." });
    return;
  }

  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase());
  if (isMutation && !hasValidCsrf(req, session)) {
    res.status(403).json({
      success: false,
      error: "Invalid or missing CSRF token. Please reload the admin portal.",
    });
    return;
  }

  next();
}
