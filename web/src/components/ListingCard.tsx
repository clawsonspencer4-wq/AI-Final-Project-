import { Link } from "react-router-dom";
import { money, type Listing } from "../api";

interface Props {
  listing: Listing;
  /** The price filter in cents, if any. Prices outside it are shown faded. */
  priceRange?: { min?: number; max?: number };
}

export default function ListingCard({ listing, priceRange }: Props) {
  const outside = (cents: number) =>
    (priceRange?.min !== undefined && cents < priceRange.min) || (priceRange?.max !== undefined && cents > priceRange.max);

  return (
    <Link to={`/listings/${listing.id}`} className="card">
      <div className="card-photo">
        {listing.photos[0] ? <img src={listing.photos[0]} alt={`${listing.brand} dress`} loading="lazy" /> : <span>No photo yet</span>}
      </div>
      <div className="card-body">
        <div className="card-brand">{listing.brand}</div>
        <div className="card-size">US size {listing.size}</div>
        <div className="card-prices">
          {listing.salePrice !== null && (
            <span className={outside(listing.salePrice) ? "out-of-range" : undefined}>Buy {money(listing.salePrice)}</span>
          )}
          {listing.rentalPrice !== null && (
            <span className={outside(listing.rentalPrice) ? "tag out-of-range" : "tag"}>Rent {money(listing.rentalPrice)}</span>
          )}
        </div>
      </div>
    </Link>
  );
}
