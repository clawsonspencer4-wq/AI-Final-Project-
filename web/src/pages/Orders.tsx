import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api, formatDate, money, type Order } from "../api";
import { useAuth } from "../auth";
import MessageButton from "../components/MessageButton";

function statusLabel(o: Order): string {
  switch (o.status) {
    case "paid":
      return o.delivery === "pickup" ? "Paid · waiting for pickup" : "Paid · waiting to ship";
    case "shipped":
      return "On its way";
    case "delivered":
      return `Delivered · inspection until ${new Date(o.releaseAt!).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
    case "disputed":
      return "Problem reported · payment on hold";
    case "completed":
      return "Complete · seller paid";
  }
}

export default function Orders() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const [orders, setOrders] = useState<{ buying: Order[]; selling: Order[] } | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api
      .orders()
      .then(setOrders)
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (user) load();
  }, [user, load]);

  if (loading) return <p className="empty">Loading…</p>;
  if (!user)
    return (
      <p className="empty">
        Please <Link to="/login">log in</Link> to see your orders.
      </p>
    );
  if (!orders) return <p className="empty">{error || "Loading…"}</p>;

  return (
    <>
      <h1>Orders and rentals</h1>
      {(location.state as { placed?: boolean } | null)?.placed && (
        <p className="success">Payment received. Second Vows is holding it until your dress arrives.</p>
      )}

      <h2>Buying and renting</h2>
      {orders.buying.length === 0 ? (
        <p className="empty">
          Nothing yet. <Link to="/">Find a dress</Link>
        </p>
      ) : (
        orders.buying.map((o) => <OrderRow key={o.id} order={o} role="buyer" onChange={load} />)
      )}

      <h2>Selling and renting out</h2>
      {orders.selling.length === 0 ? (
        <p className="empty">No orders for your dresses yet.</p>
      ) : (
        orders.selling.map((o) => <OrderRow key={o.id} order={o} role="seller" onChange={load} />)
      )}
    </>
  );
}

function OrderRow({ order: o, role, onChange }: { order: Order; role: "buyer" | "seller"; onChange: () => void }) {
  const [code, setCode] = useState("");
  const [returnedOn, setReturnedOn] = useState("");
  const [reason, setReason] = useState("");
  const [showProblem, setShowProblem] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const other = role === "buyer" ? `from ${o.seller.displayName}` : `to ${o.buyer.displayName}`;
  const inWindow = o.status === "delivered" && o.releaseAt && new Date(o.releaseAt) > new Date();

  return (
    <article className="order">
      <Link to={`/listings/${o.listingId}`} className="order-photo">
        {o.listing.photo ? <img src={o.listing.photo} alt="" /> : null}
      </Link>
      <div className="order-main">
        <div className="order-head">
          <span className="card-brand">{o.listing.brand}</span>
          <span className={`status status-${o.status}`}>{statusLabel(o)}</span>
        </div>
        <div className="muted small">
          {o.kind === "buy" ? "Purchase" : "Rental"} {other} · {o.delivery === "pickup" ? "local pickup" : "shipping"}
          {o.start && o.end && ` · ${formatDate(o.start)} – ${formatDate(o.end)}`}
        </div>
        <div className="small">
          {role === "buyer" ? (
            <>
              Paid {money(o.total)}
              {o.serviceFee > 0 && ` (includes ${money(o.serviceFee)} service fee)`}
            </>
          ) : (
            <>
              You receive {money(o.sellerPayout)} ({money(o.itemPrice)} minus {money(o.commission)} commission)
            </>
          )}
          {o.returnedOn && ` · Returned ${formatDate(o.returnedOn)}`}
          {o.lateFee > 0 && ` · Late fee ${money(o.lateFee)}`}
        </div>
        {o.problem && <p className="small problem">Problem: {o.problem}</p>}

        <div className="order-actions">
          <MessageButton
            listingId={o.listingId}
            buyerId={role === "seller" ? o.buyer.id : undefined}
            label={role === "seller" ? `Message ${o.buyer.displayName}` : `Message ${o.seller.displayName}`}
          />
          {role === "buyer" && o.pickupCode && o.status === "paid" && (
            <p className="pickup-code">
              Pickup code <strong>{o.pickupCode}</strong>. Show it to the seller when you collect the dress.
            </p>
          )}
          {role === "seller" && o.status === "paid" && o.delivery === "shipping" && (
            <button className="button" disabled={busy} onClick={() => run(() => api.markShipped(o.id))}>
              Mark shipped
            </button>
          )}
          {role === "seller" && o.status === "paid" && o.delivery === "pickup" && (
            <div className="inline-form">
              <input placeholder="Buyer's 6-digit code" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Pickup code" />
              <button className="button" disabled={busy || !code} onClick={() => run(() => api.confirmPickup(o.id, code))}>
                Confirm pickup
              </button>
            </div>
          )}
          {/* The simulate route is off on the live site (API.md), so only show this in local development. */}
          {import.meta.env.DEV && o.status === "shipped" && (
            <button className="button ghost" disabled={busy} onClick={() => run(() => api.simulateDelivered(o.id))}>
              Simulate delivery (test mode)
            </button>
          )}
          {role === "buyer" && inWindow && !showProblem && (
            <button className="button ghost" onClick={() => setShowProblem(true)}>
              Report a problem
            </button>
          )}
          {role === "buyer" && inWindow && showProblem && (
            <div className="inline-form column">
              <textarea rows={3} placeholder="What's not as described?" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Problem description" />
              <button className="button" disabled={busy || !reason.trim()} onClick={() => run(() => api.reportProblem(o.id, reason))}>
                Send report and hold payment
              </button>
            </div>
          )}
          {role === "seller" && o.kind === "rent" && !o.returnedOn && ["delivered", "disputed", "completed"].includes(o.status) && (
            <div className="inline-form">
              <label className="inline-label">
                Returned on
                <input type="date" value={returnedOn} onChange={(e) => setReturnedOn(e.target.value)} />
              </label>
              <button className="button" disabled={busy || !returnedOn} onClick={() => run(() => api.recordReturn(o.id, returnedOn))}>
                Record return
              </button>
            </div>
          )}
        </div>
        {error && <p className="error">{error}</p>}
      </div>
    </article>
  );
}
