import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, bookingDays, formatDate, money, type ListingDetail, type OrderRequest, type Quote } from "../api";
import { useAuth } from "../auth";

export default function Checkout() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  const kind = params.get("kind") === "rent" ? "rent" : "buy";
  const start = params.get("start") ?? undefined;
  const end = params.get("end") ?? undefined;

  const [listing, setListing] = useState<ListingDetail | null>(null);
  const [delivery, setDelivery] = useState<"shipping" | "pickup">("shipping");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .listing(Number(id))
      .then((l) => {
        setListing(l);
        if (!l.shipping) setDelivery("pickup");
      })
      .catch((e) => setError(e.message));
  }, [id]);

  const request: OrderRequest | null = listing
    ? { listingId: listing.id, kind, delivery, ...(kind === "rent" ? { start, end } : {}) }
    : null;

  useEffect(() => {
    if (!request || !user) return;
    setQuote(null);
    setError("");
    api
      .quote(request)
      .then(setQuote)
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listing, delivery, kind, start, end, user]);

  if (loading) return <p className="empty">Loading…</p>;
  if (!user)
    return (
      <p className="empty">
        Please <Link to="/login">log in</Link> to check out.
      </p>
    );
  if (!listing) return <p className="empty">{error || "Loading…"}</p>;

  async function pay() {
    if (!request) return;
    setBusy(true);
    setError("");
    try {
      await api.placeOrder(request);
      navigate("/orders", { state: { placed: true } });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel checkout">
      <h1>{kind === "buy" ? "Buy this dress" : "Rent this dress"}</h1>

      <div className="checkout-item">
        {listing.photos[0] && <img src={listing.photos[0]} alt="" />}
        <div>
          <div className="card-brand">{listing.brand}</div>
          <div className="muted small">US size {listing.size} · from {listing.seller.displayName}</div>
          {kind === "rent" && start && end && (
            <div className="small">
              {formatDate(start)} – {formatDate(end)} ({bookingDays(start, end)} days)
            </div>
          )}
        </div>
      </div>

      <fieldset>
        <legend>Delivery</legend>
        {listing.shipping && (
          <label className="check">
            <input type="radio" name="delivery" checked={delivery === "shipping"} onChange={() => setDelivery("shipping")} />
            Shipping{kind === "rent" ? " (includes a prepaid return label)" : ""}
          </label>
        )}
        {listing.pickup && (
          <label className="check">
            <input type="radio" name="delivery" checked={delivery === "pickup"} onChange={() => setDelivery("pickup")} />
            Local pickup (free; you'll get a code to show the seller)
          </label>
        )}
      </fieldset>

      {quote && (
        <dl className="summary">
          <dt>{kind === "buy" ? "Dress" : "Rental"}</dt>
          <dd>{money(quote.itemPrice)}</dd>
          <dt>{kind === "rent" && delivery === "shipping" ? "Shipping, both ways" : "Shipping"}</dt>
          <dd>{quote.shippingPrice ? money(quote.shippingPrice) : "Free"}</dd>
          <dt>
            Service fee <span className="muted small">(5%, covers secure payment)</span>
          </dt>
          <dd>{money(quote.serviceFee)}</dd>
          <dt className="total">Total</dt>
          <dd className="total">{money(quote.total)}</dd>
        </dl>
      )}

      <p className="muted small">
        Second Vows holds your payment and only pays the seller after the dress is delivered and you've had 3 days to check it.
        {kind === "rent" && listing.lateFeePerDay ? ` Late returns cost ${money(listing.lateFeePerDay)} per day.` : ""}
      </p>
      <p className="notice">Test mode: payments are simulated. No card is charged.</p>

      {error && <p className="error">{error}</p>}
      <button className="button wide" onClick={pay} disabled={!quote || busy}>
        {busy ? "Paying…" : quote ? `Pay ${money(quote.total)}` : "Pay"}
      </button>
    </div>
  );
}
