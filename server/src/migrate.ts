// Brings the database's tables up to date. Safe to run again.
// Run it as its own step, from your laptop, before a release that needs it.
// Never at start-up: on Vercel many copies of the app can start at once.
import { createDb, migrate, scriptDatabaseUrl } from "./db.js";

const db = createDb(scriptDatabaseUrl());
await migrate(db);
await db.end();
console.log("Database is up to date.");
