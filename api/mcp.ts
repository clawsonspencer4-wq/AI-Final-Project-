// Second Vows MCP server: one stateless Vercel function at /api/mcp.
// It calls the Second Vows API over HTTP, so it follows exactly the website's rules.
// Settings come only from environment variables:
//   MCP_SERVER_TOKEN     - password callers must send as "Authorization: Bearer <password>"
//   SECOND_VOWS_API_KEY  - the API key of the one member this server acts as
//   SECOND_VOWS_API_URL  - optional; the API's address. On Vercel it defaults to
//                          this project's production address (VERCEL_PROJECT_PRODUCTION_URL).
// Neither secret is ever logged or returned.

import { createHash, timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

const TIME_ZONE = "America/Denver";
const API_TIMEOUT_MS = 10_000;
const MAX_RESULTS = 10;

// ---------- Lock 1: the server's password ----------

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest();

// Hashing both sides first gives equal-length buffers, so the comparison
// takes the same time whatever the caller sends.
function isAuthorized(request: Request): boolean {
  const expected = process.env.MCP_SERVER_TOKEN;
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  const supplied = /^Bearer\s+(.+)$/i.exec(header.trim())?.[1] ?? "";
  const same = timingSafeEqual(sha256(supplied), sha256(expected));
  return same && supplied.length > 0;
}

function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "Unauthorized: send Authorization: Bearer <password>." }), {
    status: 401,
    headers: { "content-type": "application/json", "www-authenticate": "Bearer" },
  });
}

// ---------- Talking to the Second Vows API ----------

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function apiUrl(route: string): string {
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const base = process.env.SECOND_VOWS_API_URL || (production ? `https://${production}` : "");
  if (!base) throw new ApiError(0, "The server doesn't know the Second Vows address. Tell the user the server is misconfigured.");
  return base.replace(/\/+$/, "") + route;
}

/** Lock 2: requests that act as the member carry the member's API key. */
async function api(method: "GET" | "POST", route: string, opts: { body?: unknown; asMember?: boolean } = {}) {
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.asMember) {
    const key = process.env.SECOND_VOWS_API_KEY;
    if (!key) throw new ApiError(0, "The server is missing its member key, so it can't book. Tell the user the server is misconfigured.");
    headers.authorization = `Bearer ${key}`;
  }
  if (opts.body !== undefined) headers["content-type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(apiUrl(route), {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const why = (err as Error)?.name === "TimeoutError" ? "did not answer in time" : "could not be reached";
    throw new ApiError(0, `Second Vows ${why}. Try again shortly; if it keeps failing, tell the user the site is unavailable.`);
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(response.status, typeof data?.error === "string" ? data.error : `HTTP ${response.status}`);
  }
  if (data === null) throw new ApiError(response.status, "Second Vows sent a reply that was not JSON.");
  return data;
}

// ---------- Dates and money ----------

const isRealDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

const dateField = (what: string) =>
  z
    .string({ error: `${what} is required, written as YYYY-MM-DD.` })
    .trim()
    .refine(isRealDate, { message: `${what} must be a real calendar date written as YYYY-MM-DD, e.g. 2027-06-04.` });

/** Today's date in Second Vows' time zone, as YYYY-MM-DD (en-CA formats that way). */
const todayHere = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** 15000 -> "$150", 15050 -> "$150.50" */
const dollars = (cents: number) => `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`;

/** The days from `from` to `to` that no booking blocks, as YYYY-MM-DD ranges. */
function openRanges(from: string, to: string, blocked: { start: string; end: string }[]) {
  const open: string[] = [];
  let cursor = from;
  for (const b of [...blocked].sort((x, y) => x.start.localeCompare(y.start))) {
    if (b.end < cursor) continue;
    if (b.start > to) break;
    if (b.start > cursor) open.push(`${cursor} to ${addDays(b.start, -1)}`);
    cursor = addDays(b.end, 1);
  }
  if (cursor <= to) open.push(`${cursor} to ${to}`);
  return open;
}

// ---------- Results ----------

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): ToolResult => ({ isError: true, content: [{ type: "text", text }] });

function apiFailure(err: unknown, action: string): ToolResult {
  if (!(err instanceof ApiError)) {
    console.error(`Unexpected error while trying to ${action}:`, (err as Error)?.name ?? "Error");
    return fail(`Something went wrong while trying to ${action}. Try again; if it keeps failing, tell the user.`);
  }
  switch (err.status) {
    case 400:
      return fail(`Refused (HTTP 400): ${err.message} Fix the input (check the dress with search_dresses) and try again, or ask the user.`);
    case 401:
      return fail(`Refused (HTTP 401): Second Vows didn't accept the server's member key. This is a setup problem, not something to retry: tell the user.`);
    case 403:
      return fail(`Refused (HTTP 403): ${err.message} The member this server acts as isn't allowed to do this. Don't retry; tell the user.`);
    case 404:
      return fail(`Refused (HTTP 404): ${err.message} Find the dress's id with search_dresses.`);
    case 409:
      return fail(`Not booked (HTTP 409): ${err.message} Use search_dresses to see the dress's open dates, then ask the user for other dates.`);
    default:
      return fail(err.status ? `Second Vows answered HTTP ${err.status}: ${err.message}` : err.message);
  }
}

// ---------- Tools ----------

interface Listing {
  id: number;
  brand: string;
  size: number;
  description: string;
  salePrice: number | null;
  rentalPrice: number | null;
  rentalPrice14: number | null;
  rentalPrice21: number | null;
  lateFeePerDay: number | null;
  availableFrom: string | null;
  availableTo: string | null;
  shipping: boolean;
  pickup: boolean;
}

/** Only public facts about a dress: never anything about the person selling it. */
function describeDress(l: Listing, booked: { start: string; end: string }[]): string {
  const lines = [`Dress #${l.id}: ${l.brand}, US size ${l.size}`];
  lines.push(`  To buy: ${l.salePrice === null ? "not for sale" : dollars(l.salePrice)}`);
  if (l.rentalPrice === null) {
    lines.push("  To rent: not for rent");
  } else {
    const tiers = [`${dollars(l.rentalPrice)} up to 7 days`];
    if (l.rentalPrice14 !== null) tiers.push(`${dollars(l.rentalPrice14)} up to 14 days`);
    if (l.rentalPrice21 !== null) tiers.push(`${dollars(l.rentalPrice21)} up to 21 days`);
    lines.push(`  To rent: ${tiers.join(", ")}; late fee ${dollars(l.lateFeePerDay ?? 0)} a day`);
    const from = l.availableFrom! > todayHere() ? l.availableFrom! : todayHere();
    const open = from <= l.availableTo! ? openRanges(from, l.availableTo!, booked) : [];
    lines.push(`  Open rental dates: ${open.length ? open.join("; ") : "none left"}`);
  }
  lines.push(`  Delivery: ${[l.shipping && "shipping", l.pickup && "local pickup"].filter(Boolean).join(" or ")}`);
  lines.push(`  About: ${l.description.slice(0, 200)}`);
  return lines.join("\n");
}

function createServer(): McpServer {
  const server = new McpServer({ name: "second-vows", version: "1.0.0" });

  server.registerTool(
    "search_dresses",
    {
      title: "Search wedding dresses",
      description:
        "Searches the Second Vows marketplace for pre-loved wedding dresses to buy or rent. Every input is optional; with none it lists the newest dresses. " +
        `Returns up to ${MAX_RESULTS} dresses, each with its id (needed for book_rental), brand, US size, sale price, rental prices ` +
        "(the renter pays the smallest tier that covers the booking: up to 7, 14 or 21 days), late fee, delivery options, " +
        "and its open rental dates. Open dates are days no booking blocks; a new shipped rental also needs 4 free days before it " +
        "and 4 after (a pickup rental needs 1 after), so pick dates inside an open range with room to spare. " +
        "Use it first when someone asks what dresses there are, and before booking. Read only: it never changes anything.",
      inputSchema: {
        query: z.string().trim().max(100).optional().describe("Words to look for in the brand or description, e.g. \"lace\" or \"silk\"."),
        brand: z.string().trim().max(100).optional().describe("Exact brand name, e.g. \"Maison Ivoire\" (any capitalisation)."),
        size: z.number().int().min(0).max(30).optional().describe("US dress size, an even number from 0 to 30."),
        mode: z.enum(["buy", "rent"]).optional().describe("\"buy\" for dresses for sale, \"rent\" for dresses for rent. Leave out for both."),
        min_price_dollars: z.number().min(0).optional().describe("Lowest price in US dollars. Compares the sale price for buy, the 7-day rental price for rent."),
        max_price_dollars: z.number().min(0).optional().describe("Highest price in US dollars. Compares the sale price for buy, the 7-day rental price for rent."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ query, brand, size, mode, min_price_dollars, max_price_dollars }) => {
      const params = new URLSearchParams();
      if (query) params.set("q", query);
      if (brand) params.set("brand", brand);
      if (size !== undefined) params.set("size", String(size));
      if (mode) params.set("mode", mode);
      if (min_price_dollars !== undefined) params.set("minPrice", String(Math.round(min_price_dollars * 100)));
      if (max_price_dollars !== undefined) params.set("maxPrice", String(Math.round(max_price_dollars * 100)));
      try {
        const list: Listing[] = await api("GET", `/api/listings?${params}`);
        if (list.length === 0) return ok("No dresses match. Try fewer filters or a wider price range.");
        const shown = list.slice(0, MAX_RESULTS);
        const details = await Promise.all(
          shown.map((l) => api("GET", `/api/listings/${l.id}`) as Promise<{ booked: { start: string; end: string }[] }>),
        );
        const text = shown.map((l, i) => describeDress(l, details[i].booked ?? [])).join("\n\n");
        const more = list.length > shown.length ? `\n\n${list.length - shown.length} more match; add filters to narrow the search.` : "";
        return ok(`${list.length} dress(es) match. Prices are in US dollars; dates are YYYY-MM-DD, both ends included.\n\n${text}${more}`);
      } catch (err) {
        return apiFailure(err, "search dresses");
      }
    },
  );

  server.registerTool(
    "book_rental",
    {
      title: "Book a dress rental",
      description:
        "Rents one dress for the member this server acts as, from start_date through end_date (both days included), " +
        "with shipping or local pickup. It places a real order on Second Vows and takes a (simulated) payment, so " +
        "use it only after the user has clearly asked to book these exact dates. Find the dress id and open dates with search_dresses first. " +
        "Returns the order id, the total charged and, for pickup, the code the renter shows at pickup. " +
        `Refuses: a start date in the past (judged in ${TIME_ZONE} time); an end date before the start date; dates outside ` +
        "the dress's availability or longer than its longest rental tier; a delivery option the dress doesn't offer (400); " +
        "dates too close to another booking, including shipping and cleaning days (409); and anything the member isn't allowed " +
        "to do, such as renting their own dress (403). Changes data: it creates an order.",
      inputSchema: {
        listing_id: z
          .number({ error: "listing_id is required: the dress id from search_dresses." })
          .int()
          .positive()
          .describe("The dress's id, exactly as search_dresses shows it (\"Dress #2\" means 2)."),
        start_date: dateField("start_date").describe(`First day the renter has the dress, YYYY-MM-DD; today or later (${TIME_ZONE}). This day is booked.`),
        end_date: dateField("end_date").describe("Last day the renter has the dress, YYYY-MM-DD, same as or after start_date. This day is booked."),
        delivery: z
          .enum(["shipping", "pickup"], { error: "delivery must be \"shipping\" or \"pickup\"." })
          .describe("\"shipping\" (shipped both ways, adds shipping costs and 4 days either side) or \"pickup\" (collected locally, no shipping). Must be an option the dress offers."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ listing_id, start_date, end_date, delivery }) => {
      const today = todayHere();
      if (start_date < today) {
        return fail(`Not booked: start_date (${start_date}) is in the past; today is ${today} (${TIME_ZONE}). Ask the user for dates from today on.`);
      }
      if (end_date < start_date) {
        return fail(`Not booked: end_date (${end_date}) is before start_date (${start_date}). Use an end date on or after the start date.`);
      }
      try {
        const order = await api("POST", "/api/orders", {
          asMember: true,
          body: { listingId: listing_id, kind: "rent", delivery, start: start_date, end: end_date },
        });
        const lines = [
          `Booked: order #${order.id}, dress #${listing_id} (${order.listing.brand}, US size ${order.listing.size}), ` +
            `${order.start} through ${order.end}, ${delivery === "pickup" ? "local pickup" : "shipping"}.`,
          `Total charged: ${dollars(order.total)} (rental ${dollars(order.itemPrice)}, shipping ${dollars(order.shippingPrice)}, ` +
            `service fee ${dollars(order.serviceFee)}). Payments are simulated: no real card is charged.`,
        ];
        if (order.pickupCode) lines.push(`Pickup code (the renter shows it when collecting the dress): ${order.pickupCode}.`);
        return ok(lines.join("\n"));
      } catch (err) {
        return apiFailure(err, "book the rental");
      }
    },
  );

  return server;
}

// ---------- HTTP entry points ----------

async function handle(request: Request): Promise<Response> {
  if (!isAuthorized(request)) return unauthorized();

  // Stateless: a fresh server and transport for every request.
  const server = createServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (err) {
    console.error("MCP request failed:", (err as Error)?.name ?? "Error");
    return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  } finally {
    await server.close().catch(() => {});
  }
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
