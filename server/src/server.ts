// Runs the API on your laptop (`npm run dev:api`). Vercel never runs this file:
// there, api/index.ts serves the same app, and a daily cron job releases payouts.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDb } from "./db.js";
import { createApp } from "./app.js";
import { SimulatedPayments } from "./payments.js";
import { releaseDuePayouts } from "./orders.js";
import { photoStoreFromEnv } from "./photos.js";

// Migrations are their own step (`npm run migrate`), never at start-up.
const uploadDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../uploads");
const db = createDb(process.env.DATABASE_URL);
const photos = photoStoreFromEnv(uploadDir);

// Stripe replaces this once test keys are in .env (see DECISIONS.md).
const payments = new SimulatedPayments(true);

const port = 3002;
createApp(db, photos, payments).listen(port, () => {
  const where = process.env.BLOB_READ_WRITE_TOKEN ? "Vercel Blob" : "server/uploads";
  console.log(`API listening on http://localhost:${port} (payments: simulated, photos: ${where})`);
});

// Pay sellers whose inspection window has ended.
const RELEASE_EVERY_MS = 5 * 60 * 1000;
setInterval(() => {
  releaseDuePayouts(db, payments).catch((e) => console.error("Releasing payouts failed:", e));
}, RELEASE_EVERY_MS);
