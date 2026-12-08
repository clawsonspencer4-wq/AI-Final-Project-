import { timingSafeEqual } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import type { Db } from "./db.js";
import { loadUser } from "./auth.js";
import { authRoutes, meRoute } from "./routes/auth.js";
import { listingRoutes, userRoutes } from "./routes/listings.js";
import { orderRoutes, simulateRoutes } from "./routes/orders.js";
import { messageRoutes } from "./routes/messages.js";
import type { Payments } from "./payments.js";
import { releaseDuePayouts } from "./orders.js";
import { DiskPhotoStore, type PhotoStore } from "./photos.js";
import { limitApiKeys } from "./apiKeys.js";

/** True on the live site (and Vercel previews), where test-only routes are off. */
export function isLive(): boolean {
  return (
    process.env.NODE_ENV === "production" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.VERCEL_ENV === "preview"
  );
}

/** Compares the request's Authorization header with "Bearer <CRON_SECRET>" in constant time. */
function hasCronSecret(header: string | undefined): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * photos: a PhotoStore, or a folder path (saved on disk and served at /uploads).
 */
export function createApp(
  db: Db,
  photos: string | PhotoStore,
  payments: Payments,
  now: () => Date = () => new Date(),
) {
  const store = typeof photos === "string" ? new DiskPhotoStore(photos) : photos;
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  if (store instanceof DiskPhotoStore) app.use("/uploads", express.static(store.dir, { fallthrough: false }));

  // Before loadUser, so a database problem gives 503 here rather than 500.
  app.get("/api/health", async (_req, res) => {
    try {
      await db.query("select 1");
      res.status(200).json({ status: "ok", database: "ok" });
    } catch (e) {
      console.error("Health check: database unreachable:", (e as Error).message);
      res.status(503).json({ status: "error", database: "unreachable" });
    }
  });

  // Called once a day by Vercel's cron job (see vercel.json).
  app.get("/api/cron/release-payouts", async (req, res) => {
    if (!hasCronSecret(req.headers.authorization)) {
      res.status(401).json({ error: "Not allowed." });
      return;
    }
    const released = await releaseDuePayouts(db, payments, now());
    console.log(`Cron: released ${released} order(s).`);
    res.status(200).json({ released });
  });

  app.use(loadUser(db));
  app.use("/api", limitApiKeys);

  app.get("/api/status", (_req, res) => {
    res.status(200).json({ ok: true });
  });
  app.use("/api/auth", authRoutes(db));
  app.use("/api/me", meRoute());
  app.use("/api/users", userRoutes(db));
  app.use("/api/listings", listingRoutes(db, store));
  app.use("/api/orders", orderRoutes(db, payments, now));
  app.use("/api/conversations", messageRoutes(db));
  if (!isLive()) app.use("/api/simulate", simulateRoutes(db, now));

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err.type === "entity.parse.failed") {
      res.status(400).json({ error: "The request body is not valid JSON." });
      return;
    }
    if (err.status === 404) {
      res.status(404).json({ error: "Not found." });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "Something went wrong." });
  });

  return app;
}
