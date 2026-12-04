import { Router, type IRouter } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { HealthCheckResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

/**
 * Database health — Supabase pause/outage ko jaldi pakadne ke liye.
 *
 * 200 = DB reachable, 503 = DB down. Ye endpoint Render ke health check me
 * use NAHI hota (wo `/api/healthz` hai), isliye DB down hone par bhi service
 * restart nahi hoti — website/forms apna fallback chala sakte hain.
 *
 * `select 1` sirf connection verify karta hai; koi table/migration assume
 * nahi karta. 5s timeout isliye ki Supabase paused ho toh request latak na
 * jaye.
 */
router.get("/health/db", async (_req, res) => {
  const startedAt = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("DB health check timed out")), 5_000);
      }),
    ]);
    res.status(200).json({
      status: "ok",
      database: "ok",
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    // Detail sirf server log me; public response generic rehta hai.
    console.error("[health/db] database unavailable:", err);
    res.status(503).json({
      status: "degraded",
      database: "unavailable",
      latencyMs: Date.now() - startedAt,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
});

export default router;
