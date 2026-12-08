import { Router, type Request, type Response } from "express";
import { randomInt } from "node:crypto";
import type { Db } from "../db.js";
import type { Payments } from "../payments.js";
import { requireUser } from "../auth.js";
import { findListing, isRealDate } from "../listings.js";
import {
  INSPECTION_DAYS,
  ORDER_SELECT,
  OVERLAP_MESSAGE,
  blockedRange,
  Refusal,
  commissionOn,
  daysBetween,
  parseOrderRequest,
  quoteOrder,
  toOrder,
  today,
} from "../orders.js";

function send(res: Response, e: unknown) {
  if (e instanceof Refusal) {
    res.status(e.status).json({ error: e.message });
    return true;
  }
  return false;
}

async function loadOrder(db: Db, id: unknown) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return undefined;
  const { rows } = await db.query(`${ORDER_SELECT} WHERE o.id = $1`, [n]);
  return rows[0];
}

export function orderRoutes(db: Db, payments: Payments, now: () => Date = () => new Date()): Router {
  const r = Router();

  r.get("/quote", requireUser, async (req, res) => {
    try {
      const order = parseOrderRequest(req.query);
      const listing = await findListing(db, order.listingId);
      res.json(await quoteOrder(db, listing, order, req.user!.id, now()));
    } catch (e) {
      if (!send(res, e)) throw e;
    }
  });

  r.post("/", requireUser, async (req, res) => {
    let order;
    try {
      order = parseOrderRequest(req.body);
    } catch (e) {
      if (send(res, e)) return;
      throw e;
    }
    const buyerId = req.user!.id;
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      // Lock the dress so two checkouts for it run one after the other.
      await client.query("SELECT id FROM listings WHERE id = $1 FOR UPDATE", [order.listingId]);
      const listing = await findListing(client, order.listingId);
      const quote = await quoteOrder(client, listing, order, buyerId, now());

      const commission = commissionOn(quote.itemPrice);
      const blocked = order.kind === "rent" ? blockedRange(listing!, order.delivery, order.start!, order.end!) : null;
      const pickupCode = order.delivery === "pickup" ? String(randomInt(0, 1_000_000)).padStart(6, "0") : null;

      // Write everything first, so a database problem never leaves a charged buyer without an order.
      const { rows } = await client.query(
        `INSERT INTO orders (kind, listing_id, buyer_id, seller_id, start_date, end_date, block_start, block_end, delivery,
                             item_price, shipping_price, service_fee, total, commission, seller_payout,
                             status, pickup_code, late_fee_per_day)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'paid', $16, $17) RETURNING id`,
        [
          order.kind, listing!.id, buyerId, listing!.sellerId,
          order.kind === "rent" ? order.start : null, order.kind === "rent" ? order.end : null,
          blocked?.blockStart ?? null, blocked?.blockEnd ?? null,
          order.delivery, quote.itemPrice, quote.shippingPrice, quote.serviceFee, quote.total, commission, quote.itemPrice - commission,
          pickupCode, order.kind === "rent" ? listing!.lateFeePerDay : null,
        ],
      );
      if (order.kind === "buy") await client.query("UPDATE listings SET sold = TRUE WHERE id = $1", [listing!.id]);

      // Last step: take the money. The site holds it until delivery + inspection.
      // If the charge fails, the rollback below removes the order.
      const chargeRef = await payments.charge(quote.total, `${order.kind === "buy" ? "Purchase" : "Rental"} of listing ${listing!.id}`);
      await client.query("UPDATE orders SET charge_ref = $2 WHERE id = $1", [rows[0].id, chargeRef]);
      await client.query("COMMIT");

      const created = await loadOrder(db, rows[0].id);
      res.status(201).json(toOrder(created, buyerId));
    } catch (e) {
      await client.query("ROLLBACK");
      // 23P01: the database's no-overlap rule caught a booking made at the same moment.
      // 23505: the one-sale-per-dress rule did the same for purchases.
      const code = (e as { code?: string }).code;
      if (code === "23P01") res.status(409).json({ error: OVERLAP_MESSAGE });
      else if (code === "23505") res.status(409).json({ error: "This dress has already been sold." });
      else if (!send(res, e)) throw e;
    } finally {
      client.release();
    }
  });

  r.get("/", requireUser, async (req, res) => {
    const id = req.user!.id;
    const buying = await db.query(`${ORDER_SELECT} WHERE o.buyer_id = $1 ORDER BY o.created_at DESC, o.id DESC`, [id]);
    const selling = await db.query(`${ORDER_SELECT} WHERE o.seller_id = $1 ORDER BY o.created_at DESC, o.id DESC`, [id]);
    res.json({ buying: buying.rows.map((o) => toOrder(o, id)), selling: selling.rows.map((o) => toOrder(o, id)) });
  });

  /** Runs an action on one order after checking who may do it. */
  function action(
    role: "buyer" | "seller",
    handler: (o: Record<string, any>, req: Request) => Promise<void>, // eslint-disable-line @typescript-eslint/no-explicit-any
  ) {
    return async (req: Request, res: Response) => {
      const o = await loadOrder(db, req.params.id);
      if (!o) {
        res.status(404).json({ error: "Order not found." });
        return;
      }
      const ownerId = role === "buyer" ? o.buyer_id : o.seller_id;
      if (ownerId !== req.user!.id) {
        res.status(403).json({ error: `Only the ${role} can do this.` });
        return;
      }
      try {
        await handler(o, req);
      } catch (e) {
        if (send(res, e)) return;
        throw e;
      }
      res.json(toOrder(await loadOrder(db, o.id), req.user!.id));
    };
  }

  /** Moves the order from one status to another, refusing if it changed meanwhile. */
  async function move(id: number, from: string, set: string, params: unknown[] = []) {
    const { rowCount } = await db.query(`UPDATE orders SET ${set} WHERE id = $1 AND status = '${from}'`, [id, ...params]);
    if (!rowCount) throw new Refusal(409, "This order has moved on; refresh to see its status.");
  }

  const deliveredSet = (at: Date) =>
    `status = 'delivered', delivered_at = '${at.toISOString()}', release_at = '${new Date(at.getTime() + INSPECTION_DAYS * 86_400_000).toISOString()}'`;

  r.post(
    "/:id/shipped",
    requireUser,
    action("seller", async (o) => {
      if (o.delivery !== "shipping") throw new Refusal(409, "This is a local pickup order.");
      if (o.status !== "paid") throw new Refusal(409, "This order has already been shipped.");
      await move(o.id, "paid", "status = 'shipped'");
    }),
  );

  r.post(
    "/:id/pickup",
    requireUser,
    action("seller", async (o, req) => {
      if (o.delivery !== "pickup") throw new Refusal(409, "This order is being shipped, not picked up.");
      if (o.status !== "paid") throw new Refusal(409, "This pickup has already been confirmed.");
      const code = String(req.body?.code ?? "").trim();
      if (code !== o.pickup_code) throw new Refusal(400, "That pickup code doesn't match.");
      await move(o.id, "paid", deliveredSet(now()));
    }),
  );

  r.post(
    "/:id/problem",
    requireUser,
    action("buyer", async (o, req) => {
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
      if (!reason) throw new Refusal(400, "Please describe the problem.");
      if (reason.length > 2000) throw new Refusal(400, "Please keep it under 2,000 characters.");
      if (o.status !== "delivered") throw new Refusal(409, "Problems can be reported after delivery, during the inspection window.");
      if (new Date(o.release_at) <= now()) throw new Refusal(409, "The inspection window for this order has ended.");
      await move(o.id, "delivered", "status = 'disputed', problem = $2", [reason]);
    }),
  );

  r.post(
    "/:id/returned",
    requireUser,
    action("seller", async (o, req) => {
      if (o.kind !== "rent") throw new Refusal(409, "Only rentals are returned.");
      if (!["delivered", "disputed", "completed"].includes(o.status)) {
        throw new Refusal(409, "The dress hasn't been delivered to the renter yet.");
      }
      if (o.returned_on) throw new Refusal(409, "This return has already been recorded.");
      const returnedOn = req.body?.returnedOn;
      if (!isRealDate(returnedOn)) throw new Refusal(400, "Enter the date the dress came back (YYYY-MM-DD).");
      if (returnedOn < o.start_date) throw new Refusal(400, "The return can't be before the rental started.");
      if (returnedOn > today(now())) throw new Refusal(400, "The return date can't be in the future.");

      const lateDays = Math.max(0, daysBetween(o.end_date, returnedOn));
      const lateFee = lateDays * (o.late_fee_per_day ?? 0);
      const { rowCount } = await db.query(
        "UPDATE orders SET returned_on = $2, late_fee = $3 WHERE id = $1 AND returned_on IS NULL",
        [o.id, returnedOn, lateFee],
      );
      if (!rowCount) throw new Refusal(409, "This return has already been recorded.");
      if (lateFee > 0) {
        // Charged to the renter's saved card; the seller gets it minus commission.
        const ref = await payments.charge(lateFee, `Late fee, ${lateDays} day(s), order ${o.id}`);
        await payments.payout(o.seller_id, lateFee - commissionOn(lateFee), `Late fee, order ${o.id}`);
        await db.query("UPDATE orders SET late_fee_ref = $2 WHERE id = $1", [o.id, ref]);
      }
    }),
  );

  return r;
}

/** Stand-ins for Shippo tracking. Never mounted in production. */
export function simulateRoutes(db: Db, now: () => Date = () => new Date()): Router {
  const r = Router();
  r.post("/orders/:id/delivered", async (req, res) => {
    const o = await loadOrder(db, req.params.id);
    if (!o) {
      res.status(404).json({ error: "Order not found." });
      return;
    }
    const { rowCount } = await db.query(
      `UPDATE orders SET status = 'delivered', delivered_at = $2, release_at = $3
        WHERE id = $1 AND status = 'shipped'`,
      [o.id, now(), new Date(now().getTime() + INSPECTION_DAYS * 86_400_000)],
    );
    if (!rowCount) {
      res.status(409).json({ error: "Only shipped orders can be delivered." });
      return;
    }
    res.json(toOrder(await loadOrder(db, o.id), o.buyer_id));
  });
  return r;
}
