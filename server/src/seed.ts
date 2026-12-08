// Fills the development database with made-up members and dresses.
// The seed accounts' password comes from SEED_PASSWORD in .env (never stored in code).
// Photos go to Vercel Blob when BLOB_READ_WRITE_TOKEN is set (.env.local), else to server/uploads.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, migrate, scriptDatabaseUrl } from "./db.js";
import { hashPassword } from "./auth.js";
import { photoStoreFromEnv } from "./photos.js";

/**
 * Made-up rental extras for the seed dresses: a late fee of about 15% of the
 * 7-day price, and 14- and 21-day options on some dresses.
 */
export const SEED_RENTAL_EXTRAS = `
  UPDATE listings l SET
    late_fee_per_day = GREATEST(500, round(l.rental_price * 0.15 / 500) * 500),
    rental_price_14  = CASE WHEN l.id % 2 = 0 THEN round(l.rental_price * 1.6 / 500) * 500 END,
    rental_price_21  = CASE WHEN l.id % 4 = 0 THEN round(l.rental_price * 2.1 / 500) * 500 END
  FROM users u
  WHERE u.id = l.seller_id AND u.email LIKE '%@example.test'
    AND l.rental_price IS NOT NULL AND l.late_fee_per_day IS NULL`;

const password = process.env.SEED_PASSWORD;
if (!password || password.length < 8) {
  console.error("Set SEED_PASSWORD (8+ characters) in .env first.");
  process.exit(1);
}

const uploadDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../uploads");
const photos = photoStoreFromEnv(uploadDir);
const db = createDb(scriptDatabaseUrl());
await migrate(db);

const existing = await db.query("SELECT 1 FROM users WHERE email LIKE '%@example.test' LIMIT 1");
if (existing.rowCount) {
  console.log("Seed data is already there. Nothing changed.");
  await db.end();
  process.exit(0);
}

const members = [
  { email: "amelie@example.test", name: "Amélie R.", verified: true },
  { email: "priya@example.test", name: "Priya S.", verified: true },
  { email: "jordan@example.test", name: "Jordan K.", verified: true },
  { email: "casey@example.test", name: "Casey M.", verified: false },
];

const hash = await hashPassword(password);
const ids: Record<string, number> = {};
for (const m of members) {
  const { rows } = await db.query(
    "INSERT INTO users (email, password_hash, display_name, verified) VALUES ($1, $2, $3, $4) RETURNING id",
    [m.email, hash, m.name, m.verified],
  );
  ids[m.email] = rows[0].id;
}

// Placeholder photos: soft dress silhouettes in different tones (made up, no real photos).
function dressSvg(bg: string, gown: string, accent: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 800">
  <rect width="600" height="800" fill="${bg}"/>
  <circle cx="300" cy="120" r="38" fill="${accent}" opacity="0.5"/>
  <path d="M255 175 Q300 160 345 175 L360 330 Q300 345 240 330 Z" fill="${gown}"/>
  <path d="M240 330 Q300 345 360 330 L470 720 Q300 760 130 720 Z" fill="${gown}"/>
  <path d="M240 330 Q300 345 360 330" stroke="${accent}" stroke-width="6" fill="none"/>
  <path d="M300 360 L300 730" stroke="${accent}" stroke-width="2" opacity="0.35"/>
</svg>`;
}
const palettes = [
  ["#f4ece0", "#fffdf9", "#e6b8b3"],
  ["#f3d9d6", "#fbf6ee", "#7b6255"],
  ["#efe4d6", "#fff8f0", "#c9a49a"],
  ["#f6e8e4", "#fffaf5", "#b98f86"],
];
const photoUrls: string[] = [];
for (let i = 0; i < palettes.length; i++) {
  const [bg, gown, accent] = palettes[i];
  const name = `seed-dress-${i + 1}.svg`;
  photoUrls.push(await photos.save(Buffer.from(dressSvg(bg, gown, accent)), name, "image/svg+xml"));
}

const listings = [
  { seller: "amelie@example.test", brand: "Maison Ivoire", size: 8, sale: 90000, rent: null, from: null, to: null, ship: true, pick: false,
    desc: "A-line gown with long lace sleeves and a chapel train. Worn once, professionally cleaned. Hem taken up 2 inches." },
  { seller: "amelie@example.test", brand: "Rosa Blanca", size: 6, sale: null, rent: 15000, from: "2027-03-01", to: "2027-10-31", ship: true, pick: true,
    desc: "Bias-cut silk slip dress with a low back. Perfect for a city hall or garden wedding." },
  { seller: "priya@example.test", brand: "Atelier Lune", size: 12, sale: 140000, rent: 22000, from: "2027-04-01", to: "2027-09-30", ship: true, pick: true,
    desc: "Ball gown with a structured bodice and tulle skirt scattered with hand-sewn pearls. Includes a matching veil." },
  { seller: "priya@example.test", brand: "Willow & Thread", size: 10, sale: 52000, rent: null, from: null, to: null, ship: false, pick: true,
    desc: "Boho lace dress with flutter sleeves. Light and easy to move in. Local pickup only." },
  { seller: "jordan@example.test", brand: "Maison Ivoire", size: 4, sale: 75000, rent: 12000, from: "2027-02-15", to: "2027-12-15", ship: true, pick: false,
    desc: "Crepe sheath with a cowl neckline and covered buttons down the back. Minimal and elegant." },
  { seller: "jordan@example.test", brand: "Celeste Bridal", size: 16, sale: 98000, rent: null, from: null, to: null, ship: true, pick: true,
    desc: "Mermaid gown in beaded lace with a sweetheart neckline and detachable straps. Bustle added." },
  { seller: "amelie@example.test", brand: "Atelier Lune", size: 2, sale: null, rent: 18000, from: "2027-05-01", to: "2027-08-31", ship: true, pick: false,
    desc: "Off-the-shoulder satin gown with pockets. Rental includes a garment bag." },
  { seller: "priya@example.test", brand: "Celeste Bridal", size: 20, sale: 61000, rent: 9500, from: "2027-01-10", to: "2027-11-30", ship: true, pick: true,
    desc: "Empire-waist chiffon gown with a beaded belt. Flowing and comfortable for an outdoor ceremony." },
];

for (let i = 0; i < listings.length; i++) {
  const l = listings[i];
  const { rows } = await db.query(
    `INSERT INTO listings (seller_id, brand, size, description, sale_price, rental_price, available_from, available_to, shipping, pickup)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [ids[l.seller], l.brand, l.size, l.desc, l.sale, l.rent, l.from, l.to, l.ship, l.pick],
  );
  for (let p = 0; p < 3; p++) {
    await db.query("INSERT INTO listing_photos (listing_id, url, position) VALUES ($1, $2, $3)", [
      rows[0].id,
      photoUrls[(i + p) % photoUrls.length],
      p,
    ]);
  }
}

await db.query(SEED_RENTAL_EXTRAS);

await db.end();
console.log(`Seeded ${members.length} made-up members and ${listings.length} listings.`);
console.log("Seed accounts: amelie@, priya@, jordan@ (verified) and casey@ (not verified), all @example.test.");
console.log("They log in with SEED_PASSWORD from .env.");
