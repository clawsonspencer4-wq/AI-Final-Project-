import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import type { Request, Response, NextFunction } from "express";
import type { Db } from "./db.js";
import { bearerKey, hashKey } from "./apiKeys.js";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const COOKIE = "sv_session";
const SESSION_DAYS = 30;

export interface User {
  id: number;
  email: string;
  displayName: string;
  verified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: User;
      /** True when the member was found from an API key rather than a session cookie. */
      viaApiKey?: boolean;
    }
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [, saltHex, hashHex] = stored.split("$");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scryptAsync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function startSession(db: Db, res: Response, userId: number): Promise<void> {
  const token = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [
    sha256(token),
    userId,
    expires,
  ]);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    expires,
    path: "/",
  });
}

function readToken(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export async function endSession(db: Db, req: Request, res: Response): Promise<void> {
  const token = readToken(req);
  if (token) await db.query("DELETE FROM sessions WHERE token_hash = $1", [sha256(token)]);
  res.clearCookie(COOKIE, { path: "/" });
}

/**
 * Attaches req.user from a valid session cookie or, failing that, from an API key
 * ("Authorization: Bearer <key>", see API.md). An unknown API key gets 401;
 * otherwise it never rejects.
 */
export function loadUser(db: Db) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = readToken(req);
    if (token) {
      const { rows } = await db.query(
        `SELECT u.id, u.email, u.display_name, u.verified
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [sha256(token)],
      );
      if (rows[0]) req.user = toUser(rows[0]);
    }
    const key = req.user ? undefined : bearerKey(req);
    if (key) {
      const { rows } = await db.query(
        `SELECT u.id, u.email, u.display_name, u.verified
           FROM api_keys k JOIN users u ON u.id = k.user_id
          WHERE k.key_hash = $1`,
        [hashKey(key)],
      );
      if (!rows[0]) {
        res.status(401).json({ error: "That API key isn't valid." });
        return;
      }
      req.user = toUser(rows[0]);
      req.viaApiKey = true;
    }
    next();
  };
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: "Please log in first." });
    return;
  }
  next();
}

export function toUser(row: { id: number; email: string; display_name: string; verified: boolean }): User {
  return { id: row.id, email: row.email, displayName: row.display_name, verified: row.verified };
}
