import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, formatDate, money, type ListingDetail } from "../api";
import { useAuth } from "../auth";
import Calendar from "../components/Calendar";
import OrderBox from "../components/OrderBox";
import MessageButton from "../components/MessageButton";

export default function ListingPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [listing, setListing] = useState<ListingDetail | null>(null);
  const [error, setError] = useState("");
  const [photo, setPhoto] = useState(0);

  useEffect(() => {
    api
      .listing(Number(id))
      .then(setListing)
      .catch((e) => setError(e.status === 404 ? "This listing doesn't exist." : e.message));
  }, [id]);

  if (error) return <p className="empty">{error}</p>;
  if (!listing) return <p className="empty">Loading…</p>;

  const delivery = [listing.shipping && "Shipping", listing.pickup && "Local pickup"].filter(Boolean).join(" · ");

  return (
    <div className="detail">
      <div className="gallery">
        <div className="gallery-main">
          {listing.photos[photo] ? <img src={listing.photos[photo]} alt={`${listing.brand} dress, photo ${photo + 1}`} /> : <span>No photo yet</span>}
        </div>
        {listing.photos.length > 1 && (
          <div className="thumbs">
            {listing.photos.map((p, i) => (
              <button key={p} className={i === photo ? "thumb active" : "thumb"} onClick={() => setPhoto(i)} aria-label={`Show photo ${i + 1}`}>
                <img src={p} alt="" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="detail-info">
        <h1>{listing.brand}</h1>
        <p className="muted">US size {listing.size}</p>

        <div className="price-box">
          {listing.salePrice !== null && (
            <div>
              <span className="price-label">Buy</span>
              <span className="price">{money(listing.salePrice)}</span>
            </div>
          )}
          {listing.rentalPrice !== null && (
            <div>
              <span className="price-label">Rent · 7 days</span>
              <span className="price">{money(listing.rentalPrice)}</span>
            </div>
          )}
        </div>
        <OrderBox listing={listing} />

        <h2>Description</h2>
        <p className="description">{listing.description}</p>

        <h2>Delivery</h2>
        <p>{delivery}</p>

        {listing.rentalPrice !== null && listing.availableFrom && listing.availableTo && (
          <>
            <h2>Rental availability</h2>
            <p className="muted small">
              {formatDate(listing.availableFrom)} – {formatDate(listing.availableTo)}
            </p>
            <Calendar availableFrom={listing.availableFrom} availableTo={listing.availableTo} booked={listing.booked} />
          </>
        )}

        <div className="seller-box">
          <span>
            Listed by <Link to={`/members/${listing.seller.id}`}>{listing.seller.displayName}</Link>
          </span>
          {listing.seller.verified && <span className="badge">Verified seller</span>}
        </div>
        {user && user.id !== listing.sellerId && <MessageButton listingId={listing.id} label="Message seller" />}

        {user?.id === listing.sellerId && (
          <Link to={`/listings/${listing.id}/edit`} className="button">
            Edit listing
          </Link>
        )}
      </div>
    </div>
  );
}
