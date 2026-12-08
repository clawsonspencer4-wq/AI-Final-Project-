import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { createDb, migrate, type Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { SimulatedPayments } from "../src/payments.js";

export const db: Db = createDb(process.env.TEST_DATABASE_URL);
export const uploadDir = mkdtempSync(path.join(tmpdir(), "second-vows-test-"));
export const payments = new SimulatedPayments();

/** The time the app sees. Tests move it forward to pass inspection windows. */
export const START = new Date("2027-05-01T12:00:00");
export const clock = { now: START };
export const app = createApp(db, uploadDir, payments, () => clock.now);

// Bring the schema up to date once per test file; each test then only clears the data.
let migrated: Promise<void> | undefined;

export async function resetDb() {
  migrated ??= migrate(db);
  await migrated;
  await db.query("TRUNCATE messages, conversations, orders, listing_photos, listings, sessions, users RESTART IDENTITY CASCADE");
  payments.events = [];
  clock.now = START;
}

let counter = 0;

/** Signs up a made-up member and returns a logged-in agent. */
export async function member(opts: { verified?: boolean } = {}) {
  counter += 1;
  const agent = request.agent(app);
  const email = `member${counter}@example.test`;
  const res = await agent
    .post("/api/auth/signup")
    .send({ email, password: "test-pass-123", displayName: `Member ${counter}` });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status}`);
  if (opts.verified) await db.query("UPDATE users SET verified = TRUE WHERE id = $1", [res.body.id]);
  return { agent, id: res.body.id as number, email };
}

export const validListing = {
  brand: "Maison Ivoire",
  size: 8,
  description: "A-line gown with lace sleeves, worn once.",
  salePrice: 90000,
  rentalPrice: null,
  shipping: true,
  pickup: false,
};

export const rentalListing = {
  brand: "Rosa Blanca",
  size: 6,
  description: "Silk slip dress, available to rent.",
  salePrice: null,
  rentalPrice: 15000,
  lateFeePerDay: 2000,
  availableFrom: "2027-05-01",
  availableTo: "2027-09-30",
  shipping: true,
  pickup: true,
};

export async function listingCount(): Promise<number> {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM listings");
  return rows[0].n;
}
