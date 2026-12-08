import type { Db } from "./db.js";
import type { Payments } from "./payments.js";
import { isRealDate, type Listing } from "./listings.js";

export const COMMISSION_RATE = 0.1;
export const INSPECTION_DAYS = 3;
/** Paid by the buyer on top of the price and shipping; covers card fees. */
export const SERVICE_FEE_RATE = 0.05;
/** Stand-in shipping price per direction until Shippo rates are connected. */
export const FLAT_SHIPPING = 2500;
/** Days blocked before and after a rental for shipping and cleaning (plus the seller's extra days after). */
export const GAP_DAYS = {
  shipping: { before: 4, after: 4 },
  pickup: { before: 0, after: 1 },
} as const;

export type Kind = "buy" | "rent";
export type Delivery = "shipping" | "pickup";

export interface OrderRequest {
  listingId: number;
  kind: Kind;
  delivery: Delivery;
  start: string | null;
  end: string | null;
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The first and last day a rental makes the dress unavailable, gap days included. */
export function blockedRange(listing: Pick<Listing, "extraGapDays">, delivery: Delivery, start: string, end: string) {
  const gap = GAP_DAYS[delivery];
  return { blockStart: addDays(start, -gap.before), blockEnd: addDays(end, gap.after + listing.extraGapDays) };
}

export interface Quote {
  itemPrice: number;
  shippingPrice: number;
  serviceFee: number;
  total: number;
}

/** A refusal with the HTTP status to answer with. */
export class Refusal extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

export const OVERLAP_MESSAGE =
  "Those dates are too close to another booking. The dress needs time for shipping and cleaning between rentals.";

export const commissionOn = (cents: number) => Math.round(cents * COMMISSION_RATE);
export const serviceFeeOn = (cents: number) => Math.round(cents * SERVICE_FEE_RATE);

/** Today's date as YYYY-MM-DD in the server's time zone. */
export function today(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Days from a to b, both YYYY-MM-DD (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** The smallest offered tier that covers `days`, or undefined if none does. */
export function rentalPriceFor(listing: Listing, days: number): number | undefined {
  const tiers: [number, number | null][] = [
    [7, listing.rentalPrice],
    [14, listing.rentalPrice14],
    [21, listing.rentalPrice21],
  ];
  for (const [maxDays, price] of tiers) if (price !== null && days <= maxDays) return price;
  return undefined;
}

export function longestRental(listing: Listing): number {
  if (listing.rentalPrice21 !== null) return 21;
  if (listing.rentalPrice14 !== null) return 14;
  return 7;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseOrderRequest(input: any): OrderRequest {
  const listingId = Number(input?.listingId);
  if (!Number.isInteger(listingId) || listingId <= 0) throw new Refusal(400, "Choose a listing.");
  const kind = input?.kind;
  if (kind !== "buy" && kind !== "rent") throw new Refusal(400, 'Choose "buy" or "rent".');
  const delivery = input?.delivery;
  if (delivery !== "shipping" && delivery !== "pickup") throw new Refusal(400, "Choose shipping or local pickup.");
  const start = input?.start || null;
  const end = input?.end || null;
  return { listingId, kind, delivery, start, end };
}

/**
 * Checks every rule for buying or renting and works out the price.
 * Call inside a transaction that has locked the listing row when creating an order.
 */
export async function quoteOrder(db: Pick<Db, "query">, listing: Listing | undefined, req: OrderRequest, buyerId: number | undefined, now = new Date()): Promise<Quote> {
  if (!listing) throw new Refusal(404, "Listing not found.");
  if (buyerId !== undefined && listing.sellerId === buyerId) {
    throw new Refusal(403, "You can't buy or rent your own dress.");
  }
  if (listing.sold) throw new Refusal(409, "This dress has already been sold.");
  if (req.delivery === "shipping" && !listing.shipping) throw new Refusal(400, "This seller doesn't offer shipping.");
  if (req.delivery === "pickup" && !listing.pickup) throw new Refusal(400, "This seller doesn't offer local pickup.");

  let itemPrice: number;
  if (req.kind === "buy") {
    if (listing.salePrice === null) throw new Refusal(400, "This dress is for rent only.");
    const upcoming = await db.query(
      "SELECT 1 FROM orders WHERE listing_id = $1 AND kind = 'rent' AND end_date >= $2 LIMIT 1",
      [listing.id, today(now)],
    );
    if (upcoming.rowCount) throw new Refusal(409, "This dress has upcoming rentals, so it can't be bought right now.");
    itemPrice = listing.salePrice;
  } else {
    if (listing.rentalPrice === null) throw new Refusal(400, "This dress is for sale only.");
    const { start, end } = req;
    if (!isRealDate(start) || !isRealDate(end)) throw new Refusal(400, "Choose rental dates (YYYY-MM-DD).");
    if (start > end) throw new Refusal(400, "The rental must start on or before its end date.");
    if (start < today(now)) throw new Refusal(400, "The rental can't start in the past.");
    if (start < listing.availableFrom! || end > listing.availableTo!) {
      throw new Refusal(400, `This dress is available from ${listing.availableFrom} to ${listing.availableTo}.`);
    }
    const days = daysBetween(start, end) + 1;
    const price = rentalPriceFor(listing, days);
    if (price === undefined) {
      throw new Refusal(400, `The longest rental this seller offers is ${longestRental(listing)} days.`);
    }
    // Compare blocked days (rental plus shipping and cleaning gaps), both ends included.
    const { blockStart, blockEnd } = blockedRange(listing, req.delivery, start, end);
    const overlap = await db.query(
      `SELECT 1 FROM orders WHERE listing_id = $1 AND kind = 'rent'
          AND daterange(block_start, block_end, '[]') && daterange($2::date, $3::date, '[]') LIMIT 1`,
      [listing.id, blockStart, blockEnd],
    );
    if (overlap.rowCount) throw new Refusal(409, OVERLAP_MESSAGE);
    itemPrice = price;
  }

  const legs = req.delivery === "pickup" ? 0 : req.kind === "rent" ? 2 : 1;
  const shippingPrice = legs * FLAT_SHIPPING;
  const serviceFee = serviceFeeOn(itemPrice + shippingPrice);
  return { itemPrice, shippingPrice, serviceFee, total: itemPrice + shippingPrice + serviceFee };
}

export const ORDER_SELECT = `
  SELECT o.*, l.brand, l.size,
         (SELECT p.url FROM listing_photos p WHERE p.listing_id = l.id ORDER BY p.position LIMIT 1) AS photo,
         b.display_name AS buyer_name, s.display_name AS seller_name
    FROM orders o
    JOIN listings l ON l.id = o.listing_id
    JOIN users b ON b.id = o.buyer_id
    JOIN users s ON s.id = o.seller_id`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toOrder(row: any, viewerId: number) {
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  return {
    id: row.id,
    kind: row.kind,
    listingId: row.listing_id,
    listing: { brand: row.brand, size: row.size, photo: row.photo },
    buyer: { id: row.buyer_id, displayName: row.buyer_name },
    seller: { id: row.seller_id, displayName: row.seller_name },
    start: row.start_date,
    end: row.end_date,
    delivery: row.delivery,
    itemPrice: row.item_price,
    shippingPrice: row.shipping_price,
    serviceFee: row.service_fee,
    total: row.total,
    commission: row.commission,
    sellerPayout: row.seller_payout,
    status: row.status,
    deliveredAt: iso(row.delivered_at),
    releaseAt: iso(row.release_at),
    returnedOn: row.returned_on,
    lateFee: row.late_fee,
    problem: row.problem,
    pickupCode: viewerId === row.buyer_id ? row.pickup_code : null,
    createdAt: iso(row.created_at),
  };
}

/**
 * Pays sellers for delivered orders whose inspection window has ended with no
 * problem reported. Safe to run often and from more than one process.
 */
export async function releaseDuePayouts(db: Db, payments: Payments, now = new Date()): Promise<number> {
  let released = 0;
  for (;;) {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT id, seller_id, seller_payout FROM orders
          WHERE status = 'delivered' AND release_at <= $1
          ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [now],
      );
      if (!rows[0]) {
        await client.query("COMMIT");
        return released;
      }
      const o = rows[0];
      const ref = await payments.payout(o.seller_id, o.seller_payout, `Order ${o.id}`);
      await client.query("UPDATE orders SET status = 'completed', payout_ref = $2 WHERE id = $1", [o.id, ref]);
      await client.query("COMMIT");
      released += 1;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }
}
