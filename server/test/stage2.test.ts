import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, clock, db, member, payments, rentalListing, resetDb, START, validListing } from "./helpers.js";
import { releaseDuePayouts } from "../src/orders.js";

beforeEach(resetDb);
afterAll(() => db.end());

const DAY = 86_400_000;
const later = (days: number) => new Date(START.getTime() + days * DAY);

async function orderCount(): Promise<number> {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM orders");
  return rows[0].n;
}

/** A verified seller with one listing, and a separate logged-in buyer. */
async function setup(listing: object = rentalListing) {
  const seller = await member({ verified: true });
  const created = await seller.agent.post("/api/listings").send(listing);
  expect(created.status).toBe(201);
  const buyer = await member();
  return { seller, buyer, listingId: created.body.id as number };
}

const rent = (listingId: number, start: string, end: string, delivery = "shipping") => ({
  listingId,
  kind: "rent",
  delivery,
  start,
  end,
});

describe("Done Means: Stage 2", () => {
  it("does not let an unverified member publish a listing", async () => {
    const { agent } = await member();
    expect((await agent.post("/api/listings").send(validListing)).status).toBe(403);
  });

  describe("dress booked June 4-6 for pickup", () => {
    let ctx: Awaited<ReturnType<typeof setup>>;
    beforeEach(async () => {
      ctx = await setup();
      const first = await ctx.buyer.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-04", "2027-06-06", "pickup"));
      expect(first.status).toBe(201);
    });

    it("refuses June 3-5 and saves nothing", async () => {
      const other = await member();
      const res = await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-03", "2027-06-05", "pickup"));
      expect(res.status).toBe(409);
      expect(await orderCount()).toBe(1);
    });

    it("refuses June 6-8, because a booking includes its end date", async () => {
      const other = await member();
      const res = await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-06", "2027-06-08", "pickup"));
      expect(res.status).toBe(409);
      expect(await orderCount()).toBe(1);
    });

    it("refuses June 7-9, because June 7 is the cleaning day", async () => {
      const other = await member();
      const res = await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-07", "2027-06-09", "pickup"));
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/shipping and cleaning/);
      expect(await orderCount()).toBe(1);
    });

    it("accepts June 8-10", async () => {
      const other = await member();
      const res = await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-08", "2027-06-10", "pickup"));
      expect(res.status).toBe(201);
    });

    it("shows the booked dates and the cleaning day on the listing", async () => {
      const res = await request(app).get(`/api/listings/${ctx.listingId}`);
      expect(res.body.booked).toEqual([{ start: "2027-06-04", end: "2027-06-07" }]);
    });
  });

  describe("dress booked June 4-6 with shipping (blocked May 31 - June 10)", () => {
    let ctx: Awaited<ReturnType<typeof setup>>;
    beforeEach(async () => {
      ctx = await setup();
      await ctx.buyer.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-04", "2027-06-06")).expect(201);
    });

    it("shows the shipping and cleaning days as unavailable", async () => {
      const res = await request(app).get(`/api/listings/${ctx.listingId}`);
      expect(res.body.booked).toEqual([{ start: "2027-05-31", end: "2027-06-10" }]);
    });

    it("refuses a shipped booking for June 14-16, whose shipping days start June 10", async () => {
      const other = await member();
      expect((await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-14", "2027-06-16"))).status).toBe(409);
    });

    it("accepts a shipped booking for June 15-17", async () => {
      const other = await member();
      expect((await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-15", "2027-06-17"))).status).toBe(201);
    });

    it("accepts a pickup booking from June 11, the day after the gap", async () => {
      const other = await member();
      expect((await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-10", "2027-06-12", "pickup"))).status).toBe(409);
      expect((await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-06-11", "2027-06-13", "pickup"))).status).toBe(201);
    });

    it("refuses an earlier pickup whose cleaning day lands on the shipping days", async () => {
      const other = await member();
      // Pickup ends May 30 with a cleaning day on May 31, which the shipped rental already holds.
      expect((await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-05-28", "2027-05-30", "pickup"))).status).toBe(409);
      expect((await other.agent.post("/api/orders").send(rent(ctx.listingId, "2027-05-27", "2027-05-29", "pickup"))).status).toBe(201);
    });
  });

  it("adds a seller's extra cleaning days: after a pickup June 4-6 with 2 extra days, June 10 is the first free day", async () => {
    const { buyer, listingId } = await setup({ ...rentalListing, extraGapDays: 2 });
    await buyer.agent.post("/api/orders").send(rent(listingId, "2027-06-04", "2027-06-06", "pickup")).expect(201);
    const other = await member();
    expect((await other.agent.post("/api/orders").send(rent(listingId, "2027-06-09", "2027-06-11", "pickup"))).status).toBe(409);
    expect((await other.agent.post("/api/orders").send(rent(listingId, "2027-06-10", "2027-06-12", "pickup"))).status).toBe(201);
  });

  it("keeps a booking's gap when the seller later changes their extra cleaning days", async () => {
    const { seller, buyer, listingId } = await setup({ ...rentalListing, extraGapDays: 2 });
    await buyer.agent.post("/api/orders").send(rent(listingId, "2027-06-04", "2027-06-06", "pickup")).expect(201);
    await seller.agent.patch(`/api/listings/${listingId}`).send({ extraGapDays: 0 }).expect(200);
    const other = await member();
    expect((await other.agent.post("/api/orders").send(rent(listingId, "2027-06-08", "2027-06-10", "pickup"))).status).toBe(409);
  });

  it("charges $1,076.25 for a $1,000 sale with $25 shipping ($51.25 service fee) and pays the seller $900", async () => {
    const { seller, buyer, listingId } = await setup({ ...validListing, salePrice: 100000 });
    const res = await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ itemPrice: 100000, shippingPrice: 2500, serviceFee: 5125, total: 107625, commission: 10000, sellerPayout: 90000 });
    expect(payments.events).toEqual([expect.objectContaining({ type: "charge", amount: 107625 })]);

    await seller.agent.post(`/api/orders/${res.body.id}/shipped`).expect(200);
    await request(app).post(`/api/simulate/orders/${res.body.id}/delivered`).expect(200);
    await releaseDuePayouts(db, payments, later(4));
    expect(payments.events.filter((e) => e.type === "payout")).toEqual([
      expect.objectContaining({ amount: 90000, sellerId: seller.id }),
    ]);
  });

  it("pays the seller nothing before delivery plus the inspection window", async () => {
    const { seller, buyer, listingId } = await setup(validListing);
    const order = (await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" })).body;
    const payouts = () => payments.events.filter((e) => e.type === "payout");

    await releaseDuePayouts(db, payments, later(30)); // paid, not shipped
    expect(payouts()).toHaveLength(0);

    await seller.agent.post(`/api/orders/${order.id}/shipped`).expect(200);
    await releaseDuePayouts(db, payments, later(30)); // shipped, not delivered
    expect(payouts()).toHaveLength(0);

    await request(app).post(`/api/simulate/orders/${order.id}/delivered`).expect(200);
    await releaseDuePayouts(db, payments, later(2.9)); // inside the 3-day window
    expect(payouts()).toHaveLength(0);

    expect(await releaseDuePayouts(db, payments, later(3))).toBe(1);
    expect(payouts()).toHaveLength(1);
    const after = await buyer.agent.get("/api/orders");
    expect(after.body.buying[0].status).toBe("completed");
  });

  it("keeps the payment held when the buyer reports a problem inside the window", async () => {
    const { seller, buyer, listingId } = await setup(validListing);
    const order = (await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" })).body;
    await seller.agent.post(`/api/orders/${order.id}/shipped`).expect(200);
    await request(app).post(`/api/simulate/orders/${order.id}/delivered`).expect(200);

    clock.now = later(1);
    const res = await buyer.agent.post(`/api/orders/${order.id}/problem`).send({ reason: "Tear in the train not shown in photos." });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("disputed");

    await releaseDuePayouts(db, payments, later(60));
    expect(payments.events.filter((e) => e.type === "payout")).toHaveLength(0);
  });

  it("charges the smallest rental tier that covers the booking", async () => {
    const { buyer, listingId } = await setup({ ...rentalListing, rentalPrice: 15000, rentalPrice14: 25000 });
    const five = await buyer.agent.get("/api/orders/quote").query(rent(listingId, "2027-06-01", "2027-06-05"));
    expect(five.body.itemPrice).toBe(15000);
    const ten = await buyer.agent.get("/api/orders/quote").query(rent(listingId, "2027-06-01", "2027-06-10"));
    expect(ten.body.itemPrice).toBe(25000);
  });

  it("refuses a 16-day rental when there is no 21-day price", async () => {
    const { buyer, listingId } = await setup({ ...rentalListing, rentalPrice14: 25000 });
    const res = await buyer.agent.post("/api/orders").send(rent(listingId, "2027-06-01", "2027-06-16"));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/14 days/);
    expect(await orderCount()).toBe(0);
  });

  it("charges $60 for a dress back 3 days late at $20 a day, and pays the seller $54", async () => {
    const { seller, buyer, listingId } = await setup({ ...rentalListing, lateFeePerDay: 2000 });
    const order = (await buyer.agent.post("/api/orders").send(rent(listingId, "2027-06-04", "2027-06-06"))).body;
    await seller.agent.post(`/api/orders/${order.id}/shipped`).expect(200);
    await request(app).post(`/api/simulate/orders/${order.id}/delivered`).expect(200);
    payments.events = [];

    clock.now = new Date("2027-06-10T12:00:00");
    const res = await seller.agent.post(`/api/orders/${order.id}/returned`).send({ returnedOn: "2027-06-09" });
    expect(res.status).toBe(200);
    expect(res.body.lateFee).toBe(6000);
    expect(payments.events).toEqual([
      expect.objectContaining({ type: "charge", amount: 6000 }),
      expect.objectContaining({ type: "payout", amount: 5400, sellerId: seller.id }),
    ]);
  });

  it("lets only one of two simultaneous bookings for the same dates succeed", async () => {
    const { listingId } = await setup();
    const a = await member();
    const b = await member();
    const results = await Promise.all([
      a.agent.post("/api/orders").send(rent(listingId, "2027-07-01", "2027-07-03")),
      b.agent.post("/api/orders").send(rent(listingId, "2027-07-02", "2027-07-04")),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await orderCount()).toBe(1);
  });
});

describe("checkout rules", () => {
  it("refuses buying your own dress", async () => {
    const { seller, listingId } = await setup(validListing);
    const res = await seller.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" });
    expect(res.status).toBe(403);
  });

  it("requires login", async () => {
    const { listingId } = await setup(validListing);
    const res = await request(app).post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" });
    expect(res.status).toBe(401);
  });

  it("marks a bought dress sold, hides it from browse, and refuses a second sale", async () => {
    const { buyer, listingId } = await setup({ ...validListing, rentalPrice: 15000, lateFeePerDay: 2000, availableFrom: "2027-05-01", availableTo: "2027-09-30" });
    await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" }).expect(201);

    const browse = await request(app).get("/api/listings");
    expect(browse.body.map((l: { id: number }) => l.id)).not.toContain(listingId);
    expect((await request(app).get(`/api/listings/${listingId}`)).body.sold).toBe(true);

    const other = await member();
    expect((await other.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" })).status).toBe(409);
    expect((await other.agent.post("/api/orders").send(rent(listingId, "2027-06-01", "2027-06-03"))).status).toBe(409);
  });

  it("refuses buying a dress with upcoming rentals", async () => {
    const { buyer, listingId } = await setup({ ...rentalListing, salePrice: 80000 });
    await buyer.agent.post("/api/orders").send(rent(listingId, "2027-06-01", "2027-06-03")).expect(201);
    const other = await member();
    const res = await other.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" });
    expect(res.status).toBe(409);
  });

  it("saves no order and leaves the dress for sale when the card charge fails", async () => {
    const { buyer, listingId } = await setup(validListing);
    const realCharge = payments.charge;
    payments.charge = async () => {
      throw new Error("card declined");
    };
    try {
      const res = await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" });
      expect(res.status).toBe(500);
    } finally {
      payments.charge = realCharge;
    }
    expect(await orderCount()).toBe(0);
    expect((await request(app).get(`/api/listings/${listingId}`)).body.sold).toBe(false);
  });

  it("refuses dates in the past, outside availability, or start after end", async () => {
    const { buyer, listingId } = await setup();
    const status = async (start: string, end: string) =>
      (await buyer.agent.post("/api/orders").send(rent(listingId, start, end))).status;
    expect(await status("2027-04-20", "2027-04-22")).toBe(400); // before today (May 1)
    expect(await status("2027-09-29", "2027-10-02")).toBe(400); // past availability
    expect(await status("2027-06-05", "2027-06-01")).toBe(400);
  });

  it("refuses a delivery option the seller doesn't offer", async () => {
    const { buyer, listingId } = await setup(validListing); // shipping only
    const res = await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "pickup" });
    expect(res.status).toBe(400);
  });

  it("charges shipping both ways for a shipped rental and nothing for pickup", async () => {
    const { buyer, listingId } = await setup();
    const shipped = await buyer.agent.get("/api/orders/quote").query(rent(listingId, "2027-06-01", "2027-06-03"));
    expect(shipped.body).toEqual({ itemPrice: 15000, shippingPrice: 5000, serviceFee: 1000, total: 21000 });
    const pickup = await buyer.agent.get("/api/orders/quote").query(rent(listingId, "2027-06-01", "2027-06-03", "pickup"));
    expect(pickup.body).toEqual({ itemPrice: 15000, shippingPrice: 0, serviceFee: 750, total: 15750 });
  });
});

describe("after checkout", () => {
  it("confirms local pickup with the buyer's code, which only the buyer can see", async () => {
    const { seller, buyer, listingId } = await setup({ ...validListing, pickup: true });
    const order = (await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "pickup" })).body;
    expect(order.pickupCode).toMatch(/^\d{6}$/);
    expect(order.shippingPrice).toBe(0);

    const sellerView = (await seller.agent.get("/api/orders")).body.selling[0];
    expect(sellerView.pickupCode).toBeNull();

    const wrong = order.pickupCode === "000000" ? "111111" : "000000";
    expect((await seller.agent.post(`/api/orders/${order.id}/pickup`).send({ code: wrong })).status).toBe(400);
    const ok = await seller.agent.post(`/api/orders/${order.id}/pickup`).send({ code: order.pickupCode });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("delivered");
  });

  it("lets only the seller mark an order shipped", async () => {
    const { buyer, listingId } = await setup(validListing);
    const order = (await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" })).body;
    expect((await buyer.agent.post(`/api/orders/${order.id}/shipped`)).status).toBe(403);
    const stranger = await member();
    expect((await stranger.agent.post(`/api/orders/${order.id}/shipped`)).status).toBe(403);
  });

  it("refuses a problem report after the inspection window", async () => {
    const { seller, buyer, listingId } = await setup(validListing);
    const order = (await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" })).body;
    await seller.agent.post(`/api/orders/${order.id}/shipped`).expect(200);
    await request(app).post(`/api/simulate/orders/${order.id}/delivered`).expect(200);
    clock.now = later(4);
    const res = await buyer.agent.post(`/api/orders/${order.id}/problem`).send({ reason: "Too late" });
    expect(res.status).toBe(409);
  });

  it("charges no late fee for an on-time return, and records a return only once", async () => {
    const { seller, buyer, listingId } = await setup();
    const order = (await buyer.agent.post("/api/orders").send(rent(listingId, "2027-06-04", "2027-06-06"))).body;
    await seller.agent.post(`/api/orders/${order.id}/shipped`).expect(200);
    await request(app).post(`/api/simulate/orders/${order.id}/delivered`).expect(200);
    clock.now = new Date("2027-06-10T12:00:00");
    payments.events = [];

    const res = await seller.agent.post(`/api/orders/${order.id}/returned`).send({ returnedOn: "2027-06-06" });
    expect(res.body.lateFee).toBe(0);
    expect(payments.events).toHaveLength(0);
    expect((await seller.agent.post(`/api/orders/${order.id}/returned`).send({ returnedOn: "2027-06-07" })).status).toBe(409);
  });

  it("lists orders on the dashboard for both sides", async () => {
    const { seller, buyer, listingId } = await setup(validListing);
    await buyer.agent.post("/api/orders").send({ listingId, kind: "buy", delivery: "shipping" }).expect(201);
    const b = (await buyer.agent.get("/api/orders")).body;
    const s = (await seller.agent.get("/api/orders")).body;
    expect(b.buying).toHaveLength(1);
    expect(b.selling).toHaveLength(0);
    expect(s.selling).toHaveLength(1);
    expect(s.selling[0].buyer.id).toBe(buyer.id);
  });
});

describe("listing rental tiers", () => {
  it("requires a late fee for rentals and a 7-day price before longer tiers", async () => {
    const { agent } = await member({ verified: true });
    expect((await agent.post("/api/listings").send({ ...rentalListing, lateFeePerDay: null })).status).toBe(400);
    expect((await agent.post("/api/listings").send({ ...validListing, rentalPrice14: 25000 })).status).toBe(400);
  });

  it("allows 0 to 14 extra cleaning days", async () => {
    const { agent } = await member({ verified: true });
    expect((await agent.post("/api/listings").send({ ...rentalListing, extraGapDays: 15 })).status).toBe(400);
    expect((await agent.post("/api/listings").send({ ...rentalListing, extraGapDays: -1 })).status).toBe(400);
    const ok = await agent.post("/api/listings").send({ ...rentalListing, extraGapDays: 14 });
    expect(ok.status).toBe(201);
    expect(ok.body.extraGapDays).toBe(14);
  });
});
