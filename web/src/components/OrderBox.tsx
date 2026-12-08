import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { bookingDays, money, type ListingDetail } from "../api";
import { useAuth } from "../auth";

/** Buy and rent buttons on the listing page. Checkout itself happens on /checkout. */
export default function OrderBox({ listing }: { listing: ListingDetail }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState("");

  if (listing.sold) return <p className="badge muted-badge">Sold</p>;
  if (user?.id === listing.sellerId) return null;
  if (!user)
    return (
      <p className="muted">
        <Link to="/login">Log in</Link> to buy or rent this dress.
      </p>
    );

  const tiers = [
    { days: 7, price: listing.rentalPrice },
    { days: 14, price: listing.rentalPrice14 },
    { days: 21, price: listing.rentalPrice21 },
  ].filter((t): t is { days: number; price: number } => t.price !== null);
  const longest = tiers.at(-1)?.days ?? 0;
  const days = start && end && start <= end ? bookingDays(start, end) : 0;
  const tier = tiers.find((t) => days > 0 && days <= t.days);

  function rent() {
    setError("");
    if (!start || !end) return setError("Choose your rental dates.");
    if (start > end) return setError("The end date must be on or after the start date.");
    if (!tier) return setError(`The longest rental offered is ${longest} days.`);
    navigate(`/checkout/${listing.id}?kind=rent&start=${start}&end=${end}`);
  }

  return (
    <div className="order-box">
      {listing.salePrice !== null && (
        <button className="button wide" onClick={() => navigate(`/checkout/${listing.id}?kind=buy`)}>
          Buy now · {money(listing.salePrice)}
        </button>
      )}
      {listing.rentalPrice !== null && (
        <div className="rent-picker">
          <h3>Rent it</h3>
          <ul className="tiers">
            {tiers.map((t) => (
              <li key={t.days} className={tier?.days === t.days ? "active" : undefined}>
                Up to {t.days} days <strong>{money(t.price)}</strong>
              </li>
            ))}
          </ul>
          <p className="muted small">Late fee: {money(listing.lateFeePerDay ?? 0)} for each day after your end date.</p>
          <div className="row">
            <label>
              From
              <input type="date" value={start} min={listing.availableFrom ?? undefined} max={listing.availableTo ?? undefined} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label>
              Until
              <input type="date" value={end} min={start || listing.availableFrom || undefined} max={listing.availableTo ?? undefined} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          {days > 0 && (
            <p className="small">
              {days} day{days === 1 ? "" : "s"} · {tier ? money(tier.price) : `longer than the ${longest}-day maximum`}
            </p>
          )}
          {error && <p className="error">{error}</p>}
          <button className="button ghost wide" onClick={rent}>
            Continue to checkout
          </button>
        </div>
      )}
    </div>
  );
}
