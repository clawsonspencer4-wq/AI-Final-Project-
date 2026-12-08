// Drives the real MCP function (api/mcp.ts) with real MCP requests. It calls the
// real API, served here on a local port against the test database.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { app, db, member, rentalListing, resetDb } from "./helpers.js";
import { setApiKey } from "../src/apiKeys.js";
import { OVERLAP_MESSAGE } from "../src/orders.js";
import { POST } from "../../api/mcp.js";

// Made-up values for this test run only.
const TOKEN = `test_${randomBytes(24).toString("hex")}`;
const KEY = `test_${randomBytes(24).toString("hex")}`;

let server: Server;
beforeAll(async () => {
  server = app.listen(0);
  await new Promise((done) => server.once("listening", done));
  process.env.SECOND_VOWS_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.MCP_SERVER_TOKEN = TOKEN;
  process.env.SECOND_VOWS_API_KEY = KEY;
});
afterAll(async () => {
  await new Promise((done) => server.close(done));
  await db.end();
});
beforeEach(resetDb);

async function rpc(method: string, params: object, token: string | null = TOKEN) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  const res = await POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await res.text();
  let body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

/** Calls a tool; returns its text and whether it was refused. */
async function tool(name: string, args: object) {
  const { status, body } = await rpc("tools/call", { name, arguments: args });
  expect(status).toBe(200);
  const result = body.result;
  return { refused: result.isError === true, text: result.content.map((c: { text: string }) => c.text).join("\n") };
}

async function orderCount(): Promise<number> {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM orders");
  return rows[0].n;
}

/** A verified seller with a rental dress, and a buyer whose key the MCP server uses. */
async function setup() {
  const seller = await member({ verified: true });
  const created = await seller.agent.post("/api/listings").send(rentalListing);
  expect(created.status).toBe(201);
  const buyer = await member();
  await setApiKey(db, buyer.id, KEY);
  return { seller, buyer, listingId: created.body.id as number };
}

describe("MCP server password", () => {
  it("refuses a request with no password (401)", async () => {
    expect((await rpc("tools/list", {}, null)).status).toBe(401);
  });

  it("refuses a wrong password (401)", async () => {
    expect((await rpc("tools/list", {}, `wrong_${randomBytes(24).toString("hex")}`)).status).toBe(401);
  });

  it("refuses everything when MCP_SERVER_TOKEN is not set (401)", async () => {
    delete process.env.MCP_SERVER_TOKEN;
    try {
      expect((await rpc("tools/list", {})).status).toBe(401);
    } finally {
      process.env.MCP_SERVER_TOKEN = TOKEN;
    }
  });
});

describe("tools", () => {
  it("lists search_dresses as read-only and book_rental as destructive", async () => {
    const { status, body } = await rpc("tools/list", {});
    expect(status).toBe(200);
    const byName = Object.fromEntries(body.result.tools.map((t: { name: string }) => [t.name, t]));
    expect(byName.search_dresses.annotations.readOnlyHint).toBe(true);
    expect(byName.book_rental.annotations.destructiveHint).toBe(true);
    expect(byName.book_rental.annotations.readOnlyHint).toBe(false);
  });

  it("search_dresses finds dresses without any seller details", async () => {
    const { seller } = await setup();
    const { refused, text } = await tool("search_dresses", { mode: "rent" });
    expect(refused).toBe(false);
    expect(text).toContain("Rosa Blanca");
    expect(text).not.toContain(seller.email);
    expect(text).not.toContain("@example.test");
    expect(text).not.toMatch(/seller/i);
  });
});

describe("book_rental", () => {
  it("books a rental as the key's member", async () => {
    const { buyer, listingId } = await setup();
    const { refused, text } = await tool("book_rental", {
      listing_id: listingId, start_date: "2027-06-04", end_date: "2027-06-06", delivery: "pickup",
    });
    expect(refused).toBe(false);
    expect(text).toMatch(/order/i);
    const { rows } = await db.query("SELECT buyer_id FROM orders");
    expect(rows).toEqual([{ buyer_id: buyer.id }]);
  });

  it("refuses a start date in the past, and saves nothing", async () => {
    const { listingId } = await setup();
    const { refused, text } = await tool("book_rental", {
      listing_id: listingId, start_date: "2020-01-01", end_date: "2020-01-03", delivery: "pickup",
    });
    expect(refused).toBe(true);
    expect(text).toMatch(/past/i);
    expect(await orderCount()).toBe(0);
  });

  it("passes back the overlap refusal (409), and saves nothing", async () => {
    const { listingId } = await setup();
    const first = await tool("book_rental", {
      listing_id: listingId, start_date: "2027-06-04", end_date: "2027-06-06", delivery: "pickup",
    });
    expect(first.refused).toBe(false);

    const second = await tool("book_rental", {
      listing_id: listingId, start_date: "2027-06-06", end_date: "2027-06-08", delivery: "pickup",
    });
    expect(second.refused).toBe(true);
    expect(second.text).toContain(OVERLAP_MESSAGE);
    expect(second.text).toContain("409");
    expect(await orderCount()).toBe(1);
  });

  it("passes back 403 when the key's member isn't allowed (the dress's own seller), and saves nothing", async () => {
    const { seller, listingId } = await setup();
    // Move the server's key from the buyer to the dress's own seller (one key belongs to one member).
    await db.query("DELETE FROM api_keys");
    await setApiKey(db, seller.id, KEY);
    const { refused, text } = await tool("book_rental", {
      listing_id: listingId, start_date: "2027-06-04", end_date: "2027-06-06", delivery: "pickup",
    });
    expect(refused).toBe(true);
    expect(text).toContain("403");
    expect(await orderCount()).toBe(0);
  });
});
