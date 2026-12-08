import type { Db } from "./db.js";

export interface Listing {
  id: number;
  sellerId: number;
  brand: string;
  size: number;
  description: string;
  salePrice: number | null;
  rentalPrice: number | null;
  rentalPrice14: number | null;
  rentalPrice21: number | null;
  lateFeePerDay: number | null;
  extraGapDays: number;
  availableFrom: string | null;
  availableTo: string | null;
  shipping: boolean;
  pickup: boolean;
  sold: boolean;
  photos: string[];
  createdAt: string;
}

export type ListingInput = Omit<Listing, "id" | "sellerId" | "photos" | "createdAt" | "sold">;

export const EDITABLE = [
  "brand",
  "size",
  "description",
  "salePrice",
  "rentalPrice",
  "rentalPrice14",
  "rentalPrice21",
  "lateFeePerDay",
  "extraGapDays",
  "availableFrom",
  "availableTo",
  "shipping",
  "pickup",
] as const;

export const MAX_PHOTOS = 10;

// Columns plus photos (in upload order) as one array.
export const LISTING_SELECT = `
  SELECT l.*,
         COALESCE(
           (SELECT array_agg(p.url ORDER BY p.position) FROM listing_photos p WHERE p.listing_id = l.id),
           '{}'
         ) AS photos
    FROM listings l`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toListing(row: any): Listing {
  return {
    id: row.id,
    sellerId: row.seller_id,
    brand: row.brand,
    size: row.size,
    description: row.description,
    salePrice: row.sale_price,
    rentalPrice: row.rental_price,
    rentalPrice14: row.rental_price_14,
    rentalPrice21: row.rental_price_21,
    lateFeePerDay: row.late_fee_per_day,
    extraGapDays: row.extra_gap_days,
    availableFrom: row.available_from,
    availableTo: row.available_to,
    shipping: row.shipping,
    pickup: row.pickup,
    sold: row.sold,
    photos: row.photos,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function findListing(db: Pick<Db, "query">, id: number): Promise<Listing | undefined> {
  const { rows } = await db.query(`${LISTING_SELECT} WHERE l.id = $1`, [id]);
  return rows[0] ? toListing(rows[0]) : undefined;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isRealDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const isPrice = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

/**
 * Checks a full set of listing fields. Returns the cleaned input, or an error
 * message for a 400. Used by both create and edit (edit merges first).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function validateListing(body: any): { ok: ListingInput } | { error: string } {
  const brand = typeof body.brand === "string" ? body.brand.trim() : "";
  if (!brand) return { error: "Please enter the brand." };
  if (brand.length > 100) return { error: "Brand must be 100 characters or fewer." };

  if (!Number.isInteger(body.size) || body.size < 0 || body.size > 30) {
    return { error: "Size must be a US dress size from 0 to 30." };
  }

  const description = typeof body.description === "string" ? body.description.trim() : "";
  if (!description) return { error: "Please write a description." };
  if (description.length > 5000) return { error: "Description must be 5,000 characters or fewer." };

  const salePrice = body.salePrice ?? null;
  const rentalPrice = body.rentalPrice ?? null;
  if (salePrice !== null && !isPrice(salePrice)) return { error: "Sale price must be a whole number of cents above 0." };
  if (rentalPrice !== null && !isPrice(rentalPrice)) {
    return { error: "Rental price must be a whole number of cents above 0." };
  }
  if (salePrice === null && rentalPrice === null) {
    return { error: "Set a sale price, a rental price, or both." };
  }

  const rentalPrice14 = body.rentalPrice14 ?? null;
  const rentalPrice21 = body.rentalPrice21 ?? null;
  const lateFeePerDay = body.lateFeePerDay ?? null;
  if (rentalPrice === null && (rentalPrice14 !== null || rentalPrice21 !== null)) {
    return { error: "Set the 7-day rental price before offering 14- or 21-day rentals." };
  }
  if (rentalPrice14 !== null && !isPrice(rentalPrice14)) {
    return { error: "14-day price must be a whole number of cents above 0." };
  }
  if (rentalPrice21 !== null && !isPrice(rentalPrice21)) {
    return { error: "21-day price must be a whole number of cents above 0." };
  }
  if (rentalPrice !== null && !isPrice(lateFeePerDay)) {
    return { error: "A rental needs a late fee per day (a whole number of cents above 0)." };
  }

  let availableFrom: string | null = null;
  let availableTo: string | null = null;
  if (rentalPrice !== null) {
    if (!isRealDate(body.availableFrom) || !isRealDate(body.availableTo)) {
      return { error: "A rental needs availability dates (YYYY-MM-DD)." };
    }
    if (body.availableFrom > body.availableTo) {
      return { error: "Availability start date must be on or before the end date." };
    }
    availableFrom = body.availableFrom;
    availableTo = body.availableTo;
  }

  const extraGapDays = body.extraGapDays ?? 0;
  if (!Number.isInteger(extraGapDays) || extraGapDays < 0 || extraGapDays > 14) {
    return { error: "Extra cleaning days must be a whole number from 0 to 14." };
  }

  if (typeof body.shipping !== "boolean" || typeof body.pickup !== "boolean") {
    return { error: "Choose the delivery options: shipping, local pickup, or both." };
  }
  if (!body.shipping && !body.pickup) {
    return { error: "Offer shipping, local pickup, or both." };
  }

  return {
    ok: {
      brand,
      size: body.size,
      description,
      salePrice,
      rentalPrice,
      rentalPrice14: rentalPrice === null ? null : rentalPrice14,
      rentalPrice21: rentalPrice === null ? null : rentalPrice21,
      lateFeePerDay: rentalPrice === null ? null : lateFeePerDay,
      extraGapDays: rentalPrice === null ? 0 : extraGapDays,
      availableFrom,
      availableTo,
      shipping: body.shipping,
      pickup: body.pickup,
    },
  };
}
