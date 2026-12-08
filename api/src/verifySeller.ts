// Stage 1 stand-in for Stripe identity checks (see DECISIONS.md).
// Usage: npm run verify-seller -w api -- someone@example.com
import { createDb } from "./db.js";

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error("Usage: npm run verify-seller -w api -- <email>");
  process.exit(1);
}
const db = createDb(process.env.DATABASE_URL);
const { rowCount } = await db.query("UPDATE users SET verified = TRUE WHERE email = $1", [email]);
await db.end();
console.log(rowCount ? `${email} is now a verified seller.` : `No account found for ${email}.`);
