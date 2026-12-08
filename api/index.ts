// The API on Vercel: this file becomes one function, and vercel.json sends
// every /api/... address here (except /api/mcp, kept free for a later function).
// The app itself lives in server/src. On the laptop, server/src/server.ts runs it.
import { createDb } from "../server/src/db.js";
import { createApp } from "../server/src/app.js";
import { SimulatedPayments } from "../server/src/payments.js";
import { BlobPhotoStore } from "../server/src/photos.js";

const db = createDb(process.env.DATABASE_URL);

// Payments and shipping stay simulated (CLAUDE.md). Photos go to Vercel Blob.
export default createApp(db, new BlobPhotoStore(), new SimulatedPayments(true));
