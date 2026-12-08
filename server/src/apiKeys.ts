import { createHash } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import type { Db } from "./db.js";

// API keys let a program (the MCP server) act as one member. See API.md, "API keys".
// Only a SHA-256 hash of each key is stored; the key itself is never saved or logged.
// Keys are long and random, so a fast hash is enough (a slow password hash isn't needed).

export const MIN_KEY_LENGTH = 32;

export const hashKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

/** Gives a member a new API key, replacing any key they had. */
export async function setApiKey(db: Db, userId: number, key: string): Promise<void> {
  if (key.length < MIN_KEY_LENGTH) throw new Error(`An API key needs at least ${MIN_KEY_LENGTH} characters.`);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM api_keys WHERE user_id = $1", [userId]);
    await client.query("INSERT INTO api_keys (user_id, key_hash) VALUES ($1, $2)", [userId, hashKey(key)]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    if ((e as { code?: string }).code === "23505") throw new Error("That key already belongs to another member. Choose a different key.");
    throw e;
  } finally {
    client.release();
  }
}

/** The key in "Authorization: Bearer <key>", if any. */
export function bearerKey(req: Request): string | undefined {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? "");
  return match?.[1];
}

/** The routes a key may use: placing and viewing the member's own orders. */
const KEY_ROUTES = new Set(["GET /api/me", "GET /api/orders", "GET /api/orders/quote", "POST /api/orders"]);

/** After loadUser: a request signed in by API key may only use KEY_ROUTES. */
export function limitApiKeys(req: Request, res: Response, next: NextFunction) {
  const path = (req.baseUrl + req.path).replace(/\/+$/, "");
  if (req.viaApiKey && !KEY_ROUTES.has(`${req.method} ${path}`)) {
    res.status(403).json({ error: "An API key can only place and view this member's orders." });
    return;
  }
  next();
}
