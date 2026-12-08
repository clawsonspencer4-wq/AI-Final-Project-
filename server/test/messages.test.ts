import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { db, member, resetDb, validListing } from "./helpers.js";
import { app } from "./helpers.js";

beforeEach(resetDb);
afterAll(() => db.end());

async function setup() {
  const seller = await member({ verified: true });
  const listing = (await seller.agent.post("/api/listings").send(validListing)).body;
  const buyer = await member();
  return { seller, buyer, listingId: listing.id as number };
}

describe("starting a conversation", () => {
  it("lets a member message a seller about a listing, once per listing", async () => {
    const { seller, buyer, listingId } = await setup();
    const first = await buyer.agent.post("/api/conversations").send({ listingId });
    expect(first.status).toBe(201);
    expect(first.body.other).toEqual({ id: seller.id, displayName: expect.any(String) });
    expect(first.body.listing.id).toBe(listingId);

    const again = await buyer.agent.post("/api/conversations").send({ listingId });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
  });

  it("refuses messaging about your own listing", async () => {
    const { seller, listingId } = await setup();
    expect((await seller.agent.post("/api/conversations").send({ listingId })).status).toBe(403);
  });

  it("lets a seller message a buyer only if they ordered the dress", async () => {
    const { seller, buyer, listingId } = await setup();
    const before = await seller.agent.post("/api/conversations").send({ listingId, buyerId: buyer.id });
    expect(before.status).toBe(403);

    await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" }).expect(201);
    const after = await seller.agent.post("/api/conversations").send({ listingId, buyerId: buyer.id });
    expect(after.status).toBe(201);
    expect(after.body.other.id).toBe(buyer.id);

    // The buyer opening "message seller" lands in the same conversation.
    const fromBuyer = await buyer.agent.post("/api/conversations").send({ listingId });
    expect(fromBuyer.body.id).toBe(after.body.id);
  });

  it("requires login, a listing id, and a real listing", async () => {
    const { buyer, listingId } = await setup();
    expect((await request(app).post("/api/conversations").send({ listingId })).status).toBe(401);
    expect((await buyer.agent.post("/api/conversations").send({})).status).toBe(400);
    expect((await buyer.agent.post("/api/conversations").send({ listingId: 9999 })).status).toBe(404);
  });
});

describe("sending and reading", () => {
  it("delivers messages both ways in order and tracks unread", async () => {
    const { seller, buyer, listingId } = await setup();
    const convo = (await buyer.agent.post("/api/conversations").send({ listingId })).body;
    const url = `/api/conversations/${convo.id}/messages`;

    const sent = await buyer.agent.post(url).send({ body: "  Is the hem original?  " });
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ senderId: buyer.id, body: "Is the hem original?" });
    await buyer.agent.post(url).send({ body: "And would you do $850?" }).expect(201);

    // The seller sees 2 unread; the sender sees none of their own as unread.
    const sellerList = (await seller.agent.get("/api/conversations")).body;
    expect(sellerList[0]).toMatchObject({ id: convo.id, unread: 2, lastMessage: { body: "And would you do $850?" } });
    expect((await buyer.agent.get("/api/conversations")).body[0].unread).toBe(0);

    // Opening the thread marks it read.
    const thread = (await seller.agent.get(url)).body;
    expect(thread.messages.map((m: { body: string }) => m.body)).toEqual(["Is the hem original?", "And would you do $850?"]);
    expect((await seller.agent.get("/api/conversations")).body[0].unread).toBe(0);

    await seller.agent.post(url).send({ body: "Yes, original. Price is firm, sorry!" }).expect(201);
    expect((await buyer.agent.get("/api/conversations")).body[0].unread).toBe(1);
  });

  it("keeps other members out", async () => {
    const { buyer, listingId } = await setup();
    const convo = (await buyer.agent.post("/api/conversations").send({ listingId })).body;
    const stranger = await member();
    expect((await stranger.agent.get(`/api/conversations/${convo.id}/messages`)).status).toBe(403);
    expect((await stranger.agent.post(`/api/conversations/${convo.id}/messages`).send({ body: "hi" })).status).toBe(403);
    expect((await stranger.agent.get("/api/conversations")).body).toEqual([]);
    expect((await stranger.agent.get("/api/conversations/9999/messages")).status).toBe(404);
  });

  it("refuses empty and overly long messages", async () => {
    const { buyer, listingId } = await setup();
    const convo = (await buyer.agent.post("/api/conversations").send({ listingId })).body;
    const url = `/api/conversations/${convo.id}/messages`;
    expect((await buyer.agent.post(url).send({ body: "   " })).status).toBe(400);
    expect((await buyer.agent.post(url).send({ body: "x".repeat(2001) })).status).toBe(400);
    expect((await buyer.agent.post(url).send({ body: "x".repeat(2000) })).status).toBe(201);
  });

  it("lists the most recently active conversation first", async () => {
    const seller = await member({ verified: true });
    const a = (await seller.agent.post("/api/listings").send(validListing)).body.id;
    const b = (await seller.agent.post("/api/listings").send({ ...validListing, brand: "Other" })).body.id;
    const buyer = await member();
    const ca = (await buyer.agent.post("/api/conversations").send({ listingId: a })).body;
    const cb = (await buyer.agent.post("/api/conversations").send({ listingId: b })).body;
    await buyer.agent.post(`/api/conversations/${cb.id}/messages`).send({ body: "first" });
    await buyer.agent.post(`/api/conversations/${ca.id}/messages`).send({ body: "second" });
    const list = (await buyer.agent.get("/api/conversations")).body;
    expect(list.map((c: { id: number }) => c.id)).toEqual([ca.id, cb.id]);
  });
});
