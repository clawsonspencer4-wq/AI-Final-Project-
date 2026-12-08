import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, migrate } from "./db.js";
import { createApp } from "./app.js";
import { SimulatedPayments } from "./payments.js";
import { releaseDuePayouts } from "./orders.js";

const uploadDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../uploads");
const db = createDb(process.env.DATABASE_URL);
await migrate(db);

// Stripe replaces this once test keys are in .env (see DECISIONS.md).
const payments = new SimulatedPayments(true);

const port = 3002;
createApp(db, uploadDir, payments).listen(port, () => {
  console.log(`API listening on http://localhost:${port} (payments: simulated)`);
});

// Pay sellers whose inspection window has ended.
const RELEASE_EVERY_MS = 5 * 60 * 1000;
setInterval(() => {
  releaseDuePayouts(db, payments).catch((e) => console.error("Releasing payouts failed:", e));
}, RELEASE_EVERY_MS);
