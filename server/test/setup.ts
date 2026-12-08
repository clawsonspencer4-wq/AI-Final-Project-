import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
try {
  process.loadEnvFile(path.join(root, ".env"));
} catch {
  // Fall back to variables already in the environment.
}

// The tests empty every table. Refuse to run them against the live database.
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  throw new Error("TEST_DATABASE_URL is missing. Put the Neon test branch's address in .env (see README).");
}

/** The database server's host, with Neon's "-pooler" removed so both addresses of one branch match. */
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace("-pooler.", ".");
  } catch {
    return url;
  }
};

let live: Record<string, string | undefined> = {};
try {
  live = parseEnv(readFileSync(path.join(root, ".env.local"), "utf8"));
} catch {
  // No .env.local: nothing to compare against.
}
for (const name of ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "POSTGRES_URL", "POSTGRES_URL_NON_POOLING"]) {
  for (const value of [live[name], process.env[name]]) {
    if (value && hostOf(value) === hostOf(testUrl)) {
      throw new Error(
        `TEST_DATABASE_URL points at the same database as ${name}. The tests would erase it. ` +
          "Use the Neon test branch's address instead.",
      );
    }
  }
}
