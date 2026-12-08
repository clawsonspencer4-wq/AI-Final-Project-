import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { randomBytes } from "node:crypto";
import type { Db } from "../db.js";
import type { PhotoStore } from "../photos.js";
import { requireUser } from "../auth.js";
import { EDITABLE, LISTING_SELECT, MAX_PHOTOS, findListing, toListing, validateListing, type Listing } from "../listings.js";

const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

function parseId(raw: unknown): number | undefined {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

function parseCents(raw: unknown): number | undefined {
  if (typeof raw !== "string" || raw === "") return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

// The host (Vercel) refuses request bodies over 4.5 MB, so each photo must be smaller.
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

export function listingRoutes(db: Db, photos: PhotoStore): Router {
  const r = Router();

  // Photos are held in memory, checked, then saved to the photo store.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PHOTOS },
    fileFilter: (_req, file, cb) => {
      if (IMAGE_TYPES[file.mimetype]) cb(null, true);
      else cb(new multer.MulterError("LIMIT_UNEXPECTED_FILE", "photos"));
    },
  });

  // Loads the listing into res.locals and checks the logged-in user owns it.
  async function ownListing(req: Request, res: Response, next: NextFunction) {
    const id = parseId(req.params.id);
    const listing = id ? await findListing(db, id) : undefined;
    if (!listing) {
      res.status(404).json({ error: "Listing not found." });
      return;
    }
    if (listing.sellerId !== req.user!.id) {
      res.status(403).json({ error: "You can only change your own listings." });
      return;
    }
    res.locals.listing = listing;
    next();
  }

  r.post("/", requireUser, async (req, res) => {
    if (!req.user!.verified) {
      res.status(403).json({ error: "Please verify your identity before listing a dress." });
      return;
    }
    const result = validateListing(req.body ?? {});
    if ("error" in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    const l = result.ok;
    const { rows } = await db.query(
      `INSERT INTO listings (seller_id, brand, size, description, sale_price, rental_price,
                             available_from, available_to, shipping, pickup,
                             rental_price_14, rental_price_21, late_fee_per_day, extra_gap_days)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
      [
        req.user!.id, l.brand, l.size, l.description, l.salePrice, l.rentalPrice, l.availableFrom, l.availableTo,
        l.shipping, l.pickup, l.rentalPrice14, l.rentalPrice21, l.lateFeePerDay, l.extraGapDays,
      ],
    );
    res.status(201).json(await findListing(db, rows[0].id));
  });

  r.patch("/:id", requireUser, ownListing, async (req, res) => {
    const current: Listing = res.locals.listing;
    const body = req.body ?? {};
    const merged: Record<string, unknown> = {};
    for (const key of EDITABLE) merged[key] = key in body ? body[key] : current[key];
    const result = validateListing(merged);
    if ("error" in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    const l = result.ok;
    await db.query(
      `UPDATE listings SET brand = $2, size = $3, description = $4, sale_price = $5, rental_price = $6,
              available_from = $7, available_to = $8, shipping = $9, pickup = $10,
              rental_price_14 = $11, rental_price_21 = $12, late_fee_per_day = $13,
              extra_gap_days = $14
        WHERE id = $1`,
      [
        current.id, l.brand, l.size, l.description, l.salePrice, l.rentalPrice, l.availableFrom, l.availableTo,
        l.shipping, l.pickup, l.rentalPrice14, l.rentalPrice21, l.lateFeePerDay, l.extraGapDays,
      ],
    );
    res.status(200).json(await findListing(db, current.id));
  });

  r.post("/:id/photos", requireUser, ownListing, (req, res, next) => {
    upload.array("photos", MAX_PHOTOS)(req, res, async (err: unknown) => {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      try {
        if (err) {
          const message =
            err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
              ? "Each photo must be 4 MB or smaller."
              : err instanceof multer.MulterError
                ? "Photos must be JPEG, PNG or WebP images, up to 10 at a time."
                : "Could not read the upload.";
          res.status(400).json({ error: message });
          return;
        }
        const listing: Listing = res.locals.listing;
        if (files.length === 0) {
          res.status(400).json({ error: "Choose at least one photo." });
          return;
        }
        if (listing.photos.length + files.length > MAX_PHOTOS) {
          res.status(400).json({ error: `A listing can have up to ${MAX_PHOTOS} photos.` });
          return;
        }
        let position = listing.photos.length;
        for (const f of files) {
          const name = randomBytes(16).toString("hex") + IMAGE_TYPES[f.mimetype];
          const url = await photos.save(f.buffer, name, f.mimetype);
          await db.query("INSERT INTO listing_photos (listing_id, url, position) VALUES ($1, $2, $3)", [
            listing.id,
            url,
            position++,
          ]);
        }
        res.status(201).json(await findListing(db, listing.id));
      } catch (e) {
        next(e);
      }
    });
  });

  r.get("/", async (req, res) => {
    const where: string[] = ["NOT l.sold"];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replaceAll("?", `$${params.length}`));
    };

    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (q) add("(l.brand ILIKE ? OR l.description ILIKE ?)", `%${q.replace(/[\\%_]/g, "\\$&")}%`);

    const brand = typeof req.query.brand === "string" ? req.query.brand.trim() : "";
    if (brand) add("lower(l.brand) = lower(?)", brand);

    const size = parseCents(req.query.size);
    if (size !== undefined) add("l.size = ?", size);

    const mode = req.query.mode === "buy" || req.query.mode === "rent" ? req.query.mode : undefined;
    if (mode === "buy") where.push("l.sale_price IS NOT NULL");
    if (mode === "rent") where.push("l.rental_price IS NOT NULL");

    const min = parseCents(req.query.minPrice);
    const max = parseCents(req.query.maxPrice);
    if (min !== undefined || max !== undefined) {
      const inRange = (col: string) => {
        const parts = [`${col} IS NOT NULL`];
        if (min !== undefined) parts.push(`${col} >= ${min}`);
        if (max !== undefined) parts.push(`${col} <= ${max}`);
        return `(${parts.join(" AND ")})`;
      };
      if (mode === "buy") where.push(inRange("l.sale_price"));
      else if (mode === "rent") where.push(inRange("l.rental_price"));
      else where.push(`(${inRange("l.sale_price")} OR ${inRange("l.rental_price")})`);
    }

    const sql = `${LISTING_SELECT} WHERE ${where.join(" AND ")} ORDER BY l.created_at DESC, l.id DESC`;
    const { rows } = await db.query(sql, params);
    res.json(rows.map(toListing));
  });

  r.get("/:id", async (req, res) => {
    const id = parseId(req.params.id);
    const listing = id ? await findListing(db, id) : undefined;
    if (!listing) {
      res.status(404).json({ error: "Listing not found." });
      return;
    }
    const { rows } = await db.query("SELECT id, display_name, verified FROM users WHERE id = $1", [listing.sellerId]);
    const seller = { id: rows[0].id, displayName: rows[0].display_name, verified: rows[0].verified };
    const bookings = await db.query(
      `SELECT block_start AS start, block_end AS "end" FROM orders
        WHERE listing_id = $1 AND kind = 'rent' AND block_end >= CURRENT_DATE
        ORDER BY block_start`,
      [listing.id],
    );
    res.json({ ...listing, seller, booked: bookings.rows });
  });

  return r;
}

export function userRoutes(db: Db): Router {
  const r = Router();
  r.get("/:id", async (req, res) => {
    const id = parseId(req.params.id);
    const { rows } = id
      ? await db.query("SELECT id, display_name, verified FROM users WHERE id = $1", [id])
      : { rows: [] };
    if (!rows[0]) {
      res.status(404).json({ error: "Member not found." });
      return;
    }
    const listings = await db.query(`${LISTING_SELECT} WHERE l.seller_id = $1 ORDER BY l.created_at DESC, l.id DESC`, [id]);
    res.json({
      id: rows[0].id,
      displayName: rows[0].display_name,
      verified: rows[0].verified,
      listings: listings.rows.map(toListing),
      // Reviews arrive in Stage 2.
      reviews: [],
    });
  });
  return r;
}
