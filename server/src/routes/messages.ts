import { Router, type Request, type Response } from "express";
import type { Db } from "../db.js";
import { requireUser } from "../auth.js";

const MAX_LENGTH = 2000;

/** Conversations with the viewer's side worked out: who "other" is and what's unread. */
const CONVERSATION_SELECT = `
  SELECT c.id, c.listing_id, c.buyer_id, c.seller_id, c.updated_at,
         l.brand,
         (SELECT p.url FROM listing_photos p WHERE p.listing_id = l.id ORDER BY p.position LIMIT 1) AS photo,
         CASE WHEN c.buyer_id = $1 THEN c.seller_id ELSE c.buyer_id END AS other_id,
         ou.display_name AS other_name,
         last.body AS last_body, last.sender_id AS last_sender, last.created_at AS last_at,
         (SELECT count(*)::int FROM messages m
           WHERE m.conversation_id = c.id AND m.sender_id <> $1
             AND m.created_at > CASE WHEN c.buyer_id = $1 THEN c.buyer_last_read ELSE c.seller_last_read END
         ) AS unread
    FROM conversations c
    JOIN listings l ON l.id = c.listing_id
    JOIN users ou ON ou.id = CASE WHEN c.buyer_id = $1 THEN c.seller_id ELSE c.buyer_id END
    LEFT JOIN LATERAL (
      SELECT body, sender_id, created_at FROM messages m
       WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    ) last ON TRUE
   WHERE (c.buyer_id = $1 OR c.seller_id = $1)`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toConversation(row: any) {
  return {
    id: row.id,
    listing: { id: row.listing_id, brand: row.brand, photo: row.photo },
    other: { id: row.other_id, displayName: row.other_name },
    lastMessage: row.last_body === null ? null : { body: row.last_body, senderId: row.last_sender, createdAt: new Date(row.last_at).toISOString() },
    unread: row.unread,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toMessage(row: any) {
  return { id: row.id, conversationId: row.conversation_id, senderId: row.sender_id, body: row.body, createdAt: new Date(row.created_at).toISOString() };
}

export function messageRoutes(db: Db): Router {
  const r = Router();

  async function findConversation(viewerId: number, id: number) {
    const { rows } = await db.query(`${CONVERSATION_SELECT} AND c.id = $2`, [viewerId, id]);
    return rows[0];
  }

  /** Loads a conversation the viewer belongs to, or answers 404/403. */
  async function loadForViewer(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(404).json({ error: "Conversation not found." });
      return undefined;
    }
    const exists = await db.query("SELECT buyer_id, seller_id FROM conversations WHERE id = $1", [id]);
    if (!exists.rows[0]) {
      res.status(404).json({ error: "Conversation not found." });
      return undefined;
    }
    const { buyer_id, seller_id } = exists.rows[0];
    if (req.user!.id !== buyer_id && req.user!.id !== seller_id) {
      res.status(403).json({ error: "You're not part of this conversation." });
      return undefined;
    }
    return { id, isBuyer: req.user!.id === buyer_id };
  }

  r.post("/", requireUser, async (req, res) => {
    const me = req.user!.id;
    const listingId = Number(req.body?.listingId);
    if (!Number.isInteger(listingId) || listingId <= 0) {
      res.status(400).json({ error: "Choose a listing." });
      return;
    }
    const listing = await db.query("SELECT id, seller_id FROM listings WHERE id = $1", [listingId]);
    if (!listing.rows[0]) {
      res.status(404).json({ error: "Listing not found." });
      return;
    }
    const sellerId: number = listing.rows[0].seller_id;

    let buyerId = me;
    if (me === sellerId) {
      // A seller may only open a conversation with someone who ordered this dress.
      const named = Number(req.body?.buyerId);
      const ordered = Number.isInteger(named)
        ? await db.query("SELECT 1 FROM orders WHERE listing_id = $1 AND buyer_id = $2 LIMIT 1", [listingId, named])
        : { rowCount: 0 };
      if (!ordered.rowCount) {
        res.status(403).json({ error: "You can message buyers who have ordered this dress." });
        return;
      }
      buyerId = named;
    }

    const inserted = await db.query(
      `INSERT INTO conversations (listing_id, buyer_id, seller_id) VALUES ($1, $2, $3)
       ON CONFLICT (listing_id, buyer_id) DO NOTHING RETURNING id`,
      [listingId, buyerId, sellerId],
    );
    const created = inserted.rows.length > 0;
    const { rows } = await db.query("SELECT id FROM conversations WHERE listing_id = $1 AND buyer_id = $2", [listingId, buyerId]);
    res.status(created ? 201 : 200).json(toConversation(await findConversation(me, rows[0].id)));
  });

  r.get("/", requireUser, async (req, res) => {
    const { rows } = await db.query(`${CONVERSATION_SELECT} ORDER BY c.updated_at DESC, c.id DESC`, [req.user!.id]);
    res.json(rows.map(toConversation));
  });

  r.get("/:id/messages", requireUser, async (req, res) => {
    const c = await loadForViewer(req, res);
    if (!c) return;
    await db.query(
      `UPDATE conversations SET ${c.isBuyer ? "buyer_last_read" : "seller_last_read"} = clock_timestamp() WHERE id = $1`,
      [c.id],
    );
    const messages = await db.query("SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at, id", [c.id]);
    res.json({ conversation: toConversation(await findConversation(req.user!.id, c.id)), messages: messages.rows.map(toMessage) });
  });

  r.post("/:id/messages", requireUser, async (req, res) => {
    const c = await loadForViewer(req, res);
    if (!c) return;
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!body) {
      res.status(400).json({ error: "Write a message first." });
      return;
    }
    if (body.length > MAX_LENGTH) {
      res.status(400).json({ error: `Messages can be up to ${MAX_LENGTH.toLocaleString("en-US")} characters.` });
      return;
    }
    const { rows } = await db.query(
      "INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, $3) RETURNING *",
      [c.id, req.user!.id, body],
    );
    // Sending counts as reading everything up to now.
    await db.query(
      `UPDATE conversations SET updated_at = clock_timestamp(),
              ${c.isBuyer ? "buyer_last_read" : "seller_last_read"} = clock_timestamp()
        WHERE id = $1`,
      [c.id],
    );
    res.status(201).json(toMessage(rows[0]));
  });

  return r;
}
