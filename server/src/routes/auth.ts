import { Router } from "express";
import type { Db } from "../db.js";
import { checkPassword, endSession, hashPassword, requireUser, startSession, toUser } from "../auth.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function authRoutes(db: Db): Router {
  const r = Router();

  r.post("/signup", async (req, res) => {
    const { email, password, displayName } = req.body ?? {};
    if (typeof email !== "string" || !EMAIL.test(email.trim())) {
      res.status(400).json({ error: "Please enter a valid email address." });
      return;
    }
    if (typeof displayName !== "string" || !displayName.trim()) {
      res.status(400).json({ error: "Please enter a display name." });
      return;
    }
    if (typeof password !== "string" || password.length < 8) {
      res.status(400).json({ error: "Password must be at least 8 characters." });
      return;
    }
    const hash = await hashPassword(password);
    const { rows } = await db.query(
      `INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, email, display_name, verified`,
      [email.trim().toLowerCase(), hash, displayName.trim()],
    );
    if (!rows[0]) {
      res.status(409).json({ error: "An account with this email already exists." });
      return;
    }
    await startSession(db, res, rows[0].id);
    res.status(201).json(toUser(rows[0]));
  });

  r.post("/login", async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== "string" || typeof password !== "string") {
      res.status(401).json({ error: "Wrong email or password." });
      return;
    }
    const { rows } = await db.query(
      "SELECT id, email, display_name, verified, password_hash FROM users WHERE email = $1",
      [email.trim().toLowerCase()],
    );
    if (!rows[0] || !(await checkPassword(password, rows[0].password_hash))) {
      res.status(401).json({ error: "Wrong email or password." });
      return;
    }
    await startSession(db, res, rows[0].id);
    res.status(200).json(toUser(rows[0]));
  });

  r.post("/logout", async (req, res) => {
    await endSession(db, req, res);
    res.status(204).end();
  });

  return r;
}

export function meRoute(): Router {
  const r = Router();
  r.get("/", requireUser, (req, res) => {
    res.json(req.user);
  });
  return r;
}
