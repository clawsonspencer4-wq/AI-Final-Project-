import { existsSync, readFileSync } from "node:fs";

// Lists the settings in .env.local by NAME only. Values are never printed,
// so this output is safe to paste anywhere. Use it instead of opening or
// pasting .env.local, which holds the database password.

const FILE = ".env.local";
if (!existsSync(FILE)) {
  console.log(`No ${FILE} here yet. \`npx vercel env pull ${FILE}\` makes it.`);
  process.exit(0);
}

const names = readFileSync(FILE, "utf8")
  .split(/\r?\n/)
  .map((l) => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l)?.[1])
  .filter((n): n is string => !!n);

// Front-end build tools copy settings with these prefixes into the page,
// where anyone can read them.
const BROWSER = /^(VITE_|NEXT_PUBLIC_|REACT_APP_|PUBLIC_|NUXT_PUBLIC_|EXPO_PUBLIC_)/;

console.log(`${FILE} · ${names.length} settings (names only, values hidden)`);
for (const n of names) console.log(`  ${n}${BROWSER.test(n) ? "   ← a front-end tool would copy this into the browser" : ""}`);
