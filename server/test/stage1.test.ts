import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, db, listingCount, member, rentalListing, resetDb, validListing } from "./helpers.js";

// A 1x1 PNG, made up for tests.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

beforeEach(resetDb);
afterAll(() => db.end());

describe("status", () => {
  it("answers ok", async () => {
    const res = await request(app).get("/api/status");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });
});

describe("Done Means: Stage 1", () => {
  it("refuses signing up with an email that already has an account", async () => {
    const first = await member();
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email: first.email.toUpperCase(), password: "another-pass-1", displayName: "Copy" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBeTruthy();
  });

  it("refuses a listing with neither a sale price nor a rental price, and saves nothing", async () => {
    const { agent } = await member({ verified: true });
    const res = await agent.post("/api/listings").send({ ...validListing, salePrice: null, rentalPrice: null });
    expect(res.status).toBe(400);
    expect(await listingCount()).toBe(0);
  });

  it("refuses a listing with a rental price but no availability dates", async () => {
    const { agent } = await member({ verified: true });
    const res = await agent
      .post("/api/listings")
      .send({ ...rentalListing, availableFrom: undefined, availableTo: undefined });
    expect(res.status).toBe(400);
    expect(await listingCount()).toBe(0);
  });

  it("refuses editing another member's listing and leaves it unchanged", async () => {
    const owner = await member({ verified: true });
    const created = await owner.agent.post("/api/listings").send(validListing);
    const other = await member({ verified: true });

    const res = await other.agent.patch(`/api/listings/${created.body.id}`).send({ salePrice: 100 });
    expect(res.status).toBe(403);

    const after = await request(app).get(`/api/listings/${created.body.id}`);
    expect(after.body.salePrice).toBe(90000);
  });

  it("lets someone who is not logged in browse and view, but not create", async () => {
    const owner = await member({ verified: true });
    const created = await owner.agent.post("/api/listings").send(validListing);

    expect((await request(app).get("/api/listings")).status).toBe(200);
    expect((await request(app).get(`/api/listings/${created.body.id}`)).status).toBe(200);

    const res = await request(app).post("/api/listings").send(validListing);
    expect(res.status).toBe(401);
    expect(await listingCount()).toBe(1);
  });

  it('shows only listings with a rental price when filtering by "rent"', async () => {
    const { agent } = await member({ verified: true });
    await agent.post("/api/listings").send(validListing);
    const rental = await agent.post("/api/listings").send(rentalListing);

    const res = await request(app).get("/api/listings?mode=rent");
    expect(res.status).toBe(200);
    expect(res.body.map((l: { id: number }) => l.id)).toEqual([rental.body.id]);
  });

  it("hides a $900 listing when filtering by max price $800", async () => {
    const { agent } = await member({ verified: true });
    await agent.post("/api/listings").send(validListing); // $900
    const cheaper = await agent.post("/api/listings").send({ ...validListing, salePrice: 75000 });

    const res = await request(app).get("/api/listings?maxPrice=80000");
    expect(res.body.map((l: { id: number }) => l.id)).toEqual([cheaper.body.id]);
  });
});

describe("accounts", () => {
  it("logs in, shows me, and logs out", async () => {
    const { email } = await member();
    const agent = request.agent(app);
    expect((await agent.post("/api/auth/login").send({ email, password: "wrong-password" })).status).toBe(401);

    const login = await agent.post("/api/auth/login").send({ email, password: "test-pass-123" });
    expect(login.status).toBe(200);
    expect(login.body.email).toBe(email);
    expect(login.body).not.toHaveProperty("password_hash");

    expect((await agent.get("/api/me")).status).toBe(200);
    expect((await agent.post("/api/auth/logout")).status).toBe(204);
    expect((await agent.get("/api/me")).status).toBe(401);
  });

  it("refuses a password under 8 characters", async () => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email: "short@example.test", password: "short", displayName: "Short" });
    expect(res.status).toBe(400);
  });

  it("shows a profile with listings and verification status", async () => {
    const seller = await member({ verified: true });
    await seller.agent.post("/api/listings").send(validListing);
    const res = await request(app).get(`/api/users/${seller.id}`);
    expect(res.status).toBe(200);
    expect(res.body.verified).toBe(true);
    expect(res.body.listings).toHaveLength(1);
    expect(res.body.reviews).toEqual([]);
    expect(res.body).not.toHaveProperty("email");
  });
});

describe("listings", () => {
  it("refuses an unverified seller", async () => {
    const { agent } = await member();
    const res = await agent.post("/api/listings").send(validListing);
    expect(res.status).toBe(403);
    expect(await listingCount()).toBe(0);
  });

  it("refuses availability that starts after it ends", async () => {
    const { agent } = await member({ verified: true });
    const res = await agent
      .post("/api/listings")
      .send({ ...rentalListing, availableFrom: "2027-06-10", availableTo: "2027-06-01" });
    expect(res.status).toBe(400);
  });

  it("refuses a listing with neither shipping nor pickup", async () => {
    const { agent } = await member({ verified: true });
    const res = await agent.post("/api/listings").send({ ...validListing, shipping: false, pickup: false });
    expect(res.status).toBe(400);
  });

  it("lets the owner edit, and still checks the rules on edit", async () => {
    const { agent } = await member({ verified: true });
    const created = await agent.post("/api/listings").send(validListing);

    const ok = await agent.patch(`/api/listings/${created.body.id}`).send({ salePrice: 85000 });
    expect(ok.status).toBe(200);
    expect(ok.body.salePrice).toBe(85000);

    const bad = await agent.patch(`/api/listings/${created.body.id}`).send({ salePrice: null });
    expect(bad.status).toBe(400);
  });

  it("returns 404 for a listing that does not exist", async () => {
    expect((await request(app).get("/api/listings/9999")).status).toBe(404);
  });

  it("returns the seller and booked dates on the detail page", async () => {
    const seller = await member({ verified: true });
    const created = await seller.agent.post("/api/listings").send(rentalListing);
    const res = await request(app).get(`/api/listings/${created.body.id}`);
    expect(res.body.seller).toEqual({ id: seller.id, displayName: expect.any(String), verified: true });
    expect(res.body.booked).toEqual([]);
    expect(res.body.availableFrom).toBe("2027-05-01");
  });

  it("searches by text, brand and size", async () => {
    const { agent } = await member({ verified: true });
    const a = await agent.post("/api/listings").send(validListing);
    const b = await agent.post("/api/listings").send(rentalListing);

    const ids = async (qs: string) => (await request(app).get(`/api/listings?${qs}`)).body.map((l: { id: number }) => l.id);
    expect(await ids("q=lace")).toEqual([a.body.id]);
    expect(await ids("brand=rosa%20blanca")).toEqual([b.body.id]);
    expect(await ids("size=8")).toEqual([a.body.id]);
    expect(await ids("q=100%25")).toEqual([]);
  });
});

describe("photos", () => {
  it("uploads photos for the owner and refuses others", async () => {
    const owner = await member({ verified: true });
    const created = await owner.agent.post("/api/listings").send(validListing);
    const url = `/api/listings/${created.body.id}/photos`;

    const ok = await owner.agent.post(url).attach("photos", PNG, { filename: "a.png", contentType: "image/png" });
    expect(ok.status).toBe(201);
    expect(ok.body.photos).toHaveLength(1);
    expect((await request(app).get(ok.body.photos[0])).status).toBe(200);

    const other = await member({ verified: true });
    const denied = await other.agent.post(url).attach("photos", PNG, { filename: "b.png", contentType: "image/png" });
    expect(denied.status).toBe(403);
  });

  it("refuses non-images and more than 10 photos", async () => {
    const { agent } = await member({ verified: true });
    const created = await agent.post("/api/listings").send(validListing);
    const url = `/api/listings/${created.body.id}/photos`;

    const text = await agent.post(url).attach("photos", Buffer.from("hi"), { filename: "a.txt", contentType: "text/plain" });
    expect(text.status).toBe(400);

    let req = agent.post(url);
    for (let i = 0; i < 10; i++) req = req.attach("photos", PNG, { filename: `${i}.png`, contentType: "image/png" });
    expect((await req).status).toBe(201);

    const eleventh = await agent.post(url).attach("photos", PNG, { filename: "11.png", contentType: "image/png" });
    expect(eleventh.status).toBe(400);
    expect((await request(app).get(`/api/listings/${created.body.id}`)).body.photos).toHaveLength(10);
  });
});
