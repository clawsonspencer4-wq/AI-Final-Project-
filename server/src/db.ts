import pg from "pg";

// Return DATE columns as "YYYY-MM-DD" strings, not JS Dates (avoids time-zone shifts).
pg.types.setTypeParser(1082, (value: string) => value);

export type Db = pg.Pool;

export function createDb(url: string | undefined): Db {
  if (!url) {
    throw new Error(
      "Database URL is missing. On Vercel, set DATABASE_URL in the project's Environment Variables; " +
        "on the laptop run `npx vercel env pull .env.local`. See .env.example for the names.",
    );
  }
  const pool = new pg.Pool({
    connectionString: url,
    // Fail fast (health check answers 503) instead of hanging when Neon can't be reached.
    connectionTimeoutMillis: 5000,
    // Neon closes idle connections; let them go first.
    idleTimeoutMillis: 30_000,
  });
  // A dropped idle connection must not crash the process.
  pool.on("error", (e) => console.error("Database connection dropped:", e.message));
  return pool;
}

/**
 * The database for laptop scripts (migrate, seed, verify-seller). Uses Neon's
 * direct connection when it is set, as Neon recommends for schema changes.
 */
export function scriptDatabaseUrl(): string | undefined {
  return process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
}

export const schema = `
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  verified      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS listings (
  id             SERIAL PRIMARY KEY,
  seller_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  brand          TEXT NOT NULL,
  size           INTEGER NOT NULL CHECK (size BETWEEN 0 AND 30),
  description    TEXT NOT NULL,
  sale_price     INTEGER CHECK (sale_price > 0),
  rental_price   INTEGER CHECK (rental_price > 0),
  available_from DATE,
  available_to   DATE,
  shipping       BOOLEAN NOT NULL,
  pickup         BOOLEAN NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (sale_price IS NOT NULL OR rental_price IS NOT NULL),
  CHECK (rental_price IS NULL OR (available_from IS NOT NULL AND available_to IS NOT NULL)),
  CHECK (available_from IS NULL OR available_to IS NULL OR available_from <= available_to),
  CHECK (shipping OR pickup)
);

CREATE TABLE IF NOT EXISTS listing_photos (
  id         SERIAL PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  url        TEXT NOT NULL,
  position   INTEGER NOT NULL
);

-- Stage 2: rental tiers, late fee, sold flag.
ALTER TABLE listings ADD COLUMN IF NOT EXISTS rental_price_14  INTEGER CHECK (rental_price_14 > 0);
ALTER TABLE listings ADD COLUMN IF NOT EXISTS rental_price_21  INTEGER CHECK (rental_price_21 > 0);
ALTER TABLE listings ADD COLUMN IF NOT EXISTS late_fee_per_day INTEGER CHECK (late_fee_per_day > 0);
ALTER TABLE listings ADD COLUMN IF NOT EXISTS sold BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS extra_gap_days INTEGER NOT NULL DEFAULT 0
  CHECK (extra_gap_days BETWEEN 0 AND 14);

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS orders (
  id             SERIAL PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('buy', 'rent')),
  listing_id     INTEGER NOT NULL REFERENCES listings(id),
  buyer_id       INTEGER NOT NULL REFERENCES users(id),
  seller_id      INTEGER NOT NULL REFERENCES users(id),
  start_date     DATE,
  end_date       DATE,
  block_start    DATE,
  block_end      DATE,
  delivery       TEXT NOT NULL CHECK (delivery IN ('shipping', 'pickup')),
  item_price     INTEGER NOT NULL CHECK (item_price > 0),
  shipping_price INTEGER NOT NULL CHECK (shipping_price >= 0),
  service_fee    INTEGER NOT NULL DEFAULT 0 CHECK (service_fee >= 0),
  total          INTEGER NOT NULL,
  commission     INTEGER NOT NULL,
  seller_payout  INTEGER NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('paid', 'shipped', 'delivered', 'disputed', 'completed')),
  pickup_code    TEXT,
  problem        TEXT,
  charge_ref     TEXT NOT NULL,
  payout_ref     TEXT,
  late_fee_per_day INTEGER,
  returned_on    DATE,
  late_fee       INTEGER NOT NULL DEFAULT 0,
  late_fee_ref   TEXT,
  delivered_at   TIMESTAMPTZ,
  release_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT orders_total_check CHECK (total = item_price + shipping_price + service_fee),
  CHECK (commission + seller_payout = item_price),
  CHECK (kind = 'buy' OR (start_date IS NOT NULL AND end_date IS NOT NULL AND start_date <= end_date))
);

-- Columns added after the orders table first existed.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS late_fee_per_day INTEGER;
-- The order row is written before the card is charged, then the charge reference is filled in.
ALTER TABLE orders ALTER COLUMN charge_ref DROP NOT NULL;
-- The buyer's service fee. Older databases had a total check without it: swap that check.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS service_fee INTEGER NOT NULL DEFAULT 0 CHECK (service_fee >= 0);
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'orders'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%total = (item_price + shipping_price))%'
  LOOP
    EXECUTE format('ALTER TABLE orders DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_total_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_total_check CHECK (total = item_price + shipping_price + service_fee);
  END IF;
END $$;

-- Gap days: each rental blocks its own dates plus shipping and cleaning days around them.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS block_start DATE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS block_end DATE;
-- Rentals made before gap days existed: give them the standard gaps.
UPDATE orders SET
  block_start = start_date - CASE WHEN delivery = 'shipping' THEN 4 ELSE 0 END,
  block_end   = end_date   + CASE WHEN delivery = 'shipping' THEN 4 ELSE 1 END
 WHERE kind = 'rent' AND block_start IS NULL;

-- Two rentals of the same dress can never share a blocked day. '[]' = both ends included.
-- This replaces the older rule on the rental dates alone.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_no_overlap') THEN
    ALTER TABLE orders DROP CONSTRAINT orders_no_overlap;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_blocked_no_overlap') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_blocked_no_overlap
      EXCLUDE USING gist (listing_id WITH =, daterange(block_start, block_end, '[]') WITH &&)
      WHERE (kind = 'rent');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_block_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_block_check CHECK (
      kind = 'buy' OR (block_start <= start_date AND block_end >= end_date));
  END IF;
END $$;

-- At most one sale per dress.
CREATE UNIQUE INDEX IF NOT EXISTS orders_one_sale ON orders (listing_id) WHERE kind = 'buy';

-- Messages: one conversation per (listing, buyer); the seller is the listing's seller.
CREATE TABLE IF NOT EXISTS conversations (
  id               SERIAL PRIMARY KEY,
  listing_id       INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  buyer_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  buyer_last_read  TIMESTAMPTZ NOT NULL DEFAULT now(),
  seller_last_read TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (listing_id, buyer_id),
  CHECK (buyer_id <> seller_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id              SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body            TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation_id, created_at);

-- API keys: a program (the MCP server) acts as one member. Only the key's SHA-256 hash is stored.
CREATE TABLE IF NOT EXISTS api_keys (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_hash   TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export async function migrate(db: Db): Promise<void> {
  await db.query(schema);
}
