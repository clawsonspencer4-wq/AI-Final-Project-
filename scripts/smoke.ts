// The smoke test: checks the live site from outside, right after every deploy.
//   npm run smoke -- https://second-vows.vercel.app
// It only uses fetch, needs no settings or secrets, and writes nothing.

const address = process.argv[2]?.replace(/\/+$/, "");
if (!address || !/^https?:\/\//.test(address)) {
  console.error("Usage: npm run smoke -- <address>, for example https://second-vows.vercel.app");
  process.exit(1);
}

type Check = [name: string, run: () => Promise<string | true>];
const get = (path: string, init?: RequestInit) => fetch(`${address}${path}`, { redirect: "manual", ...init });
const isPage = async (res: Response) =>
  res.status === 200 && (res.headers.get("content-type") ?? "").includes("text/html") && (await res.text()).includes('id="root"');

let photoUrl: string | undefined;

const checks: Check[] = [
  ["health: /api/health says ok, database ok", async () => {
    const res = await get("/api/health");
    const body = await res.json().catch(() => ({}));
    return (res.status === 200 && body.status === "ok" && body.database === "ok") || `got ${res.status} ${JSON.stringify(body)}`;
  }],
  ["page: / returns the website", async () => (await isPage(await get("/"))) || "no page"],
  ["deep link: /listings/1 returns the website", async () => (await isPage(await get("/listings/1"))) || "no page"],
  ["listings: the list loads and includes Maison Ivoire", async () => {
    const res = await get("/api/listings");
    const list = await res.json().catch(() => null);
    if (res.status !== 200 || !Array.isArray(list)) return `got ${res.status}`;
    const dress = list.find((l: { brand: string; photos: string[] }) => l.brand === "Maison Ivoire" && l.photos.length);
    if (!dress) return `${list.length} listings, none from Maison Ivoire with a photo`;
    photoUrl = new URL(dress.photos[0], address).toString();
    return true;
  }],
  ["photo: the listing's first photo loads", async () => {
    if (!photoUrl) return "no photo address (check 4 failed)";
    const res = await fetch(photoUrl);
    const type = res.headers.get("content-type") ?? "";
    return (res.status === 200 && type.startsWith("image/")) || `got ${res.status} ${type}`;
  }],
  ["simulate: test-only route is off (404)", async () => {
    const res = await get("/api/simulate/orders/1/delivered", { method: "POST" });
    return res.status === 404 || `got ${res.status}`;
  }],
  ["cron: release route refuses a request without the secret (401)", async () => {
    const res = await get("/api/cron/release-payouts");
    return res.status === 401 || `got ${res.status}`;
  }],
  ["logged out: /api/me answers 401", async () => {
    const res = await get("/api/me");
    return res.status === 401 || `got ${res.status}`;
  }],
  ["logged out: creating a listing answers 401", async () => {
    const res = await get("/api/listings", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    return res.status === 401 || `got ${res.status}`;
  }],
  ["mcp: /api/mcp refuses a request without the password (401)", async () => {
    const res = await get("/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    return res.status === 401 || `got ${res.status}`;
  }],
];

console.log(`Smoke test: ${address}`);
let failed = 0;
for (const [i, [name, run]] of checks.entries()) {
  let result: string | true;
  try {
    result = await run();
  } catch (e) {
    result = (e as Error).message;
  }
  if (result === true) console.log(`PASS  ${i + 1}. ${name}`);
  else {
    failed += 1;
    console.log(`FAIL  ${i + 1}. ${name} (${result})`);
  }
}
console.log(failed ? `${failed} CHECK(S) FAILED` : "ALL SMOKE CHECKS PASSED");
process.exit(failed ? 1 : 0);
