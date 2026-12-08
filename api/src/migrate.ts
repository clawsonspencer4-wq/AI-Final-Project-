import { createDb, migrate } from "./db.js";

const db = createDb(process.env.DATABASE_URL);
await migrate(db);
await db.end();
console.log("Database is up to date.");
