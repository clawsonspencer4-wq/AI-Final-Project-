// Gives a member an API key, for the MCP server to act as them (see API.md, "API keys").
// Usage: npm run api-key -w api -- casey@example.test
// It asks for the key without showing it as you type, and stores only its hash.
// Use the same key you typed into `npx vercel env add SECOND_VOWS_API_KEY production`.
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { createDb, scriptDatabaseUrl } from "./db.js";
import { MIN_KEY_LENGTH, setApiKey } from "./apiKeys.js";

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error("Usage: npm run api-key -w api -- <email>");
  process.exit(1);
}

/** Reads one line without echoing it (when run in a terminal). */
async function askHidden(question: string): Promise<string> {
  process.stdout.write(question);
  const silent = new Writable({ write: (_chunk, _enc, done) => done() });
  const rl = createInterface({ input: process.stdin, output: silent, terminal: Boolean(process.stdin.isTTY) });
  const answer = await new Promise<string>((done) => rl.question("", done));
  rl.close();
  process.stdout.write("\n");
  return answer.trim();
}

const db = createDb(scriptDatabaseUrl());
try {
  const { rows } = await db.query("SELECT id, display_name FROM users WHERE email = $1", [email]);
  if (!rows[0]) throw new Error(`No account found for ${email}.`);

  const key = await askHidden(`Type the API key for ${email} (hidden, ${MIN_KEY_LENGTH}+ characters): `);
  const again = await askHidden("Type it again: ");
  if (key !== again) throw new Error("The two keys don't match. Nothing changed.");

  await setApiKey(db, rows[0].id, key);
  console.log(`Saved a new API key for ${rows[0].display_name} (${email}). Only its hash is stored; any older key stops working.`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await db.end();
}
