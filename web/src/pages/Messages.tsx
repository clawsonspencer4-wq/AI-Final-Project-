import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type Conversation, type Message } from "../api";
import { useAuth } from "../auth";

/** Fired when messages are read, so the menu badge updates right away. */
export const UNREAD_CHANGED = "second-vows:unread-changed";

const LIST_REFRESH_MS = 15_000;
const THREAD_REFRESH_MS = 5_000;

function when(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function Messages() {
  const { id } = useParams();
  const { user, loading } = useAuth();
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [error, setError] = useState("");

  const loadList = useCallback(() => {
    api
      .conversations()
      .then(setConversations)
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!user) return;
    loadList();
    const t = setInterval(loadList, LIST_REFRESH_MS);
    return () => clearInterval(t);
  }, [user, loadList, id]);

  if (loading) return <p className="empty">Loading…</p>;
  if (!user)
    return (
      <p className="empty">
        Please <Link to="/login">log in</Link> to see your messages.
      </p>
    );

  const openId = id ? Number(id) : undefined;

  return (
    <>
      <h1>Messages</h1>
      <p className="notice small">For your safety, always pay through Second Vows. Never send money directly to another member.</p>
      <div className={`inbox ${openId ? "has-thread" : ""}`}>
        <aside className="inbox-list">
          {error && <p className="error">{error}</p>}
          {conversations === null && !error && <p className="empty">Loading…</p>}
          {conversations?.length === 0 && (
            <p className="empty small">
              No messages yet. Open a dress you like and choose “Message seller”.
            </p>
          )}
          {conversations?.map((c) => (
            <Link key={c.id} to={`/messages/${c.id}`} className={`inbox-item ${c.id === openId ? "active" : ""}`}>
              <div className="inbox-photo">{c.listing.photo && <img src={c.listing.photo} alt="" />}</div>
              <div className="inbox-text">
                <div className="inbox-top">
                  <strong>{c.other.displayName}</strong>
                  {c.lastMessage && <span className="muted small">{when(c.lastMessage.createdAt)}</span>}
                </div>
                <div className="muted small">{c.listing.brand}</div>
                <div className={`inbox-preview small ${c.unread ? "unread" : ""}`}>
                  {c.lastMessage ? `${c.lastMessage.senderId === user.id ? "You: " : ""}${c.lastMessage.body}` : "No messages yet"}
                </div>
              </div>
              {c.unread > 0 && <span className="unread-dot" aria-label={`${c.unread} unread`}>{c.unread}</span>}
            </Link>
          ))}
        </aside>
        <section className="inbox-thread">
          {openId ? (
            <Thread key={openId} id={openId} myId={user.id} onActivity={loadList} />
          ) : (
            <p className="empty">Choose a conversation.</p>
          )}
        </section>
      </div>
    </>
  );
}

function Thread({ id, myId, onActivity }: { id: number; myId: number; onActivity: () => void }) {
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const load = useCallback(() => {
    api
      .thread(id)
      .then((t) => {
        setConversation(t.conversation);
        setMessages(t.messages);
        setError("");
        // The thread is now read; let the menu's unread badge recount.
        window.dispatchEvent(new Event(UNREAD_CHANGED));
      })
      .catch((e) => setError(e.status === 404 ? "This conversation doesn't exist." : e.message));
  }, [id]);

  useEffect(() => {
    load();
    // Opening the thread marks it read, so refresh the list's unread counts.
    onActivity();
    const t = setInterval(load, THREAD_REFRESH_MS);
    return () => clearInterval(t);
  }, [load, onActivity]);

  // Scroll to the newest message when new ones arrive.
  useEffect(() => {
    if (messages.length !== lastCount.current) {
      lastCount.current = messages.length;
      // Scroll the message list only, not the whole page.
      if (list.current) list.current.scrollTop = list.current.scrollHeight;
    }
  }, [messages]);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!draft.trim()) return;
    setSending(true);
    setError("");
    try {
      const m = await api.sendMessage(id, draft);
      setMessages((prev) => [...prev, m]);
      setDraft("");
      onActivity();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  if (!conversation) return <p className="empty">{error || "Loading…"}</p>;

  return (
    <>
      <header className="thread-head">
        <Link to="/messages" className="thread-back" aria-label="Back to all messages">
          ‹
        </Link>
        <div>
          <strong>{conversation.other.displayName}</strong>
          <div className="small">
            About <Link to={`/listings/${conversation.listing.id}`}>{conversation.listing.brand}</Link>
          </div>
        </div>
      </header>
      <div className="thread-messages" ref={list}>
        {messages.length === 0 && <p className="empty small">Say hello and ask anything about the dress.</p>}
        {messages.map((m) => (
          <div key={m.id} className={`bubble ${m.senderId === myId ? "mine" : "theirs"}`}>
            <div className="bubble-body">{m.body}</div>
            <div className="bubble-time">{when(m.createdAt)}</div>
          </div>
        ))}
      </div>
      <form className="thread-compose" onSubmit={send}>
        <textarea
          rows={2}
          maxLength={2000}
          placeholder="Write a message…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          aria-label="Message"
        />
        <button className="button" disabled={sending || !draft.trim()}>
          Send
        </button>
      </form>
      {error && <p className="error">{error}</p>}
    </>
  );
}
