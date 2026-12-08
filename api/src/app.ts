import express, { type Request, type Response, type NextFunction } from "express";
import type { Db } from "./db.js";
import { loadUser } from "./auth.js";
import { authRoutes, meRoute } from "./routes/auth.js";
import { listingRoutes, userRoutes } from "./routes/listings.js";
import { orderRoutes, simulateRoutes } from "./routes/orders.js";
import { messageRoutes } from "./routes/messages.js";
import type { Payments } from "./payments.js";

export function createApp(db: Db, uploadDir: string, payments: Payments, now: () => Date = () => new Date()) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use("/uploads", express.static(uploadDir, { fallthrough: false }));
  app.use(loadUser(db));

  app.get("/api/status", (_req, res) => {
    res.status(200).json({ ok: true });
  });
  app.use("/api/auth", authRoutes(db));
  app.use("/api/me", meRoute());
  app.use("/api/users", userRoutes(db));
  app.use("/api/listings", listingRoutes(db, uploadDir));
  app.use("/api/orders", orderRoutes(db, payments, now));
  app.use("/api/conversations", messageRoutes(db));
  if (process.env.NODE_ENV !== "production") app.use("/api/simulate", simulateRoutes(db, now));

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
