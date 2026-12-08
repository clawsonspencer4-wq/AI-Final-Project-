import { randomBytes } from "node:crypto";
import { createHash } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, db, listingCount, member, rentalListing, resetDb, validListing } from "./helpers.js";
import { setApiKey } from "../src/apiKeys.js";

beforeEach(resetDb);
afterAll(() => db.end());

/** A made-up key for tests only: long and random, like a real one. */
const newKey = () => `test_${randomBytes(24).toString("hex")}`;
const withKey = (key: string) => ({ Authorization: `Bearer ${key}` });

describe("API keys", () => {
  it("lets a request with a member's key act as that member", async () => {
    const buyer = await member();
    const key = newKey();
    await setApiKey(db, buyer.id, key);

    const res = await request(app).get("/api/me").set(withKey(key));
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(buyer.id);
  });

  it("refuses an unknown key with 401", async () => {
    const res = await request(app).get("/api/me").set(withKey(newKey()));
    expect(res.status).toBe(401);
  });

  it("stores only a hash of the key", async () => {
    const buyer = await member();
    const key = newKey();
    await setApiKey(db, buyer.id, key);

    const { rows } = await db.query("SELECT * FROM api_keys WHERE user_id = $1", [buyer.id]);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).not.toContain(key);
    expect(rows[0].key_hash).toBe(createHash("sha256").update(key).digest("hex"));
  });

  it("refuses keys shorter than 32 characters", async () => {
    const buyer = await member();
    await expect(setApiKey(db, buyer.id, "too-short")).rejects.toThrow(/32/);
  });

  it("replaces the member's old key", async () => {
    const buyer = await member();
    const oldKey = newKey();
    const newerKey = newKey();
    await setApiKey(db, buyer.id, oldKey);
    await setApiKey(db, buyer.id, newerKey);

    expect((await request(app).get("/api/me").set(withKey(oldKey))).status).toBe(401);
    expect((await request(app).get("/api/me").set(withKey(newerKey))).status).toBe(200);
  });

  it("refuses a key on routes other than orders with 403, and saves nothing", async () => {
    const seller = await member({ verified: true });
    const key = newKey();
    await setApiKey(db, seller.id, key);

    const res = await request(app).post("/api/listings").set(withKey(key)).send(validListing);
    expect(res.status).toBe(403);
    expect(await listingCount()).toBe(0);
  });

  it("places an order as the key's member, with the usual rules", async () => {
    const seller = await member({ verified: true });
    const listing = await seller.agent.post("/api/listings").send(rentalListing);
    const buyer = await member();
    const key = newKey();
    await setApiKey(db, buyer.id, key);

    const res = await request(app)
      .post("/api/orders")
      .set(withKey(key))
      .send({ listingId: listing.body.id, kind: "rent", delivery: "pickup", start: "2027-06-04", end: "2027-06-06" });
    expect(res.status).toBe(201);
    expect(res.body.buyer.id).toBe(buyer.id);
  });

  it("checks the key's member's role itself: a seller's key can't rent their own dress (403)", async () => {
    const seller = await member({ verified: true });
    const listing = await seller.agent.post("/api/listings").send(rentalListing);
    const key = newKey();
    await setApiKey(db, seller.id, key);

    const res = await request(app)
      .post("/api/orders")
      .set(withKey(key))
      .send({ listingId: listing.body.id, kind: "rent", delivery: "pickup", start: "2027-06-04", end: "2027-06-06" });
    expect(res.status).toBe(403);
  });

  it("still accepts session cookies", async () => {
    const buyer = await member();
    expect((await buyer.agent.get("/api/me")).status).toBe(200);
  });
});
