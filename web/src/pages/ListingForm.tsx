import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { api, SIZES, toCents, type Listing } from "../api";
import { useAuth } from "../auth";

const MAX_PHOTOS = 10;
const dollars = (cents: number | null) => (cents === null ? "" : String(cents / 100));

/** Create (/sell) or edit (/listings/:id/edit) a listing. */
export default function ListingForm() {
  const { id } = useParams();
  const editing = id !== undefined;
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  const [existing, setExisting] = useState<Listing | null>(null);
  const [loadError, setLoadError] = useState("");
  const [brand, setBrand] = useState("");
  const [size, setSize] = useState("");
  const [description, setDescription] = useState("");
  const [forSale, setForSale] = useState(true);
  const [salePrice, setSalePrice] = useState("");
  const [forRent, setForRent] = useState(false);
  const [rentalPrice, setRentalPrice] = useState("");
  const [rentalPrice14, setRentalPrice14] = useState("");
  const [rentalPrice21, setRentalPrice21] = useState("");
  const [lateFee, setLateFee] = useState("");
  const [extraGapDays, setExtraGapDays] = useState("0");
  const [availableFrom, setAvailableFrom] = useState("");
  const [availableTo, setAvailableTo] = useState("");
  const [shipping, setShipping] = useState(true);
  const [pickup, setPickup] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const location = useLocation();
  const [error, setError] = useState<string>((location.state as { error?: string } | null)?.error ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing) return;
    api
      .listing(Number(id))
      .then((l) => {
        setExisting(l);
        setBrand(l.brand);
        setSize(String(l.size));
        setDescription(l.description);
        setForSale(l.salePrice !== null);
        setSalePrice(dollars(l.salePrice));
        setForRent(l.rentalPrice !== null);
        setRentalPrice(dollars(l.rentalPrice));
        setRentalPrice14(dollars(l.rentalPrice14));
        setRentalPrice21(dollars(l.rentalPrice21));
        setLateFee(dollars(l.lateFeePerDay));
        setExtraGapDays(String(l.extraGapDays));
        setAvailableFrom(l.availableFrom ?? "");
        setAvailableTo(l.availableTo ?? "");
        setShipping(l.shipping);
        setPickup(l.pickup);
      })
      .catch((e) => setLoadError(e.message));
  }, [editing, id]);

  if (loading) return <p className="empty">Loading…</p>;
  if (!user)
    return (
      <p className="empty">
        Please <Link to="/login">log in</Link> to list a dress.
      </p>
    );
  if (!editing && !user.verified)
    return (
      <div className="panel narrow">
        <h1>Verify to start selling</h1>
        <p>To keep everyone safe from scams, sellers verify their identity before listing.</p>
        <p className="muted small">Identity verification opens with secure payments in the next stage.</p>
      </div>
    );
  if (loadError) return <p className="empty">{loadError}</p>;
  if (editing && !existing) return <p className="empty">Loading…</p>;
  if (existing && existing.sellerId !== user.id) return <p className="empty">You can only edit your own listings.</p>;

  const photoCount = existing?.photos.length ?? 0;
  const photosLeft = MAX_PHOTOS - photoCount;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");

    const sale = forSale ? toCents(salePrice) : null;
    const rent = forRent ? toCents(rentalPrice) : null;
    const rent14 = forRent ? toCents(rentalPrice14) : null;
    const rent21 = forRent ? toCents(rentalPrice21) : null;
    const late = forRent ? toCents(lateFee) : null;
    if ([sale, rent, rent14, rent21, late].some((v) => Number.isNaN(v))) {
      return setError("Enter prices as dollar amounts, like 850 or 850.50.");
    }
    if (forSale && sale === null) return setError("Enter a sale price, or untick “Sell it”.");
    if (forRent && rent === null) return setError("Enter a 7-day rental price, or untick “Rent it out”.");
    if (forRent && late === null) return setError("Enter a late fee per day for rentals.");
    const gap = Number(extraGapDays || 0);
    if (forRent && (!Number.isInteger(gap) || gap < 0 || gap > 14)) {
      return setError("Extra cleaning days must be a whole number from 0 to 14.");
    }
    if (!editing && files.length === 0) return setError("Add at least one photo.");
    if (files.length > photosLeft) return setError(`You can add ${photosLeft} more photo${photosLeft === 1 ? "" : "s"}.`);

    const body = {
      brand,
      size: size === "" ? null : Number(size),
      description,
      salePrice: sale,
      rentalPrice: rent,
      rentalPrice14: rent14,
      rentalPrice21: rent21,
      lateFeePerDay: late,
      extraGapDays: forRent ? gap : 0,
      availableFrom: forRent ? availableFrom : null,
      availableTo: forRent ? availableTo : null,
      shipping,
      pickup,
    };

    setBusy(true);
    let saved: Listing | null = null;
    try {
      saved = editing ? await api.updateListing(Number(id), body) : await api.createListing(body);
      if (files.length) await api.uploadPhotos(saved.id, files);
      navigate(`/listings/${saved.id}`);
    } catch (err) {
      const message = (err as Error).message;
      if (saved && !editing) {
        // The listing exists but photos failed: continue on the edit page.
        navigate(`/listings/${saved.id}/edit`, {
          state: { error: `Your listing was saved, but the photos weren't: ${message}` },
        });
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h1>{editing ? "Edit your listing" : "List your dress"}</h1>

      <fieldset>
        <legend>Photos</legend>
        {existing && existing.photos.length > 0 && (
          <div className="thumbs">
            {existing.photos.map((p) => (
              <img key={p} src={p} alt="" className="thumb-static" />
            ))}
          </div>
        )}
        {photosLeft > 0 ? (
          <label>
            {editing ? `Add photos (up to ${photosLeft} more)` : "Up to 10 photos: front, back, details, and the label"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
          </label>
        ) : (
          <p className="muted small">This listing has the maximum of 10 photos.</p>
        )}
        {files.length > 0 && <p className="muted small">{files.length} photo(s) selected</p>}
      </fieldset>

      <fieldset>
        <legend>The dress</legend>
        <div className="row">
          <label>
            Brand
            <input value={brand} onChange={(e) => setBrand(e.target.value)} required maxLength={100} />
          </label>
          <label>
            US size
            <select value={size} onChange={(e) => setSize(e.target.value)} required>
              <option value="">Choose…</option>
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Description
          <textarea
            rows={6}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            maxLength={5000}
            placeholder="Silhouette, fabric, alterations, condition, how many times it was worn…"
          />
        </label>
      </fieldset>

      <fieldset>
        <legend>Sell, rent, or both</legend>
        <label className="check">
          <input type="checkbox" checked={forSale} onChange={(e) => setForSale(e.target.checked)} /> Sell it
        </label>
        {forSale && (
          <label>
            Sale price ($)
            <input inputMode="decimal" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} placeholder="850" />
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={forRent} onChange={(e) => setForRent(e.target.checked)} /> Rent it out
        </label>
        {forRent && (
          <>
            <div className="row three">
              <label>
                Up to 7 days ($)
                <input inputMode="decimal" value={rentalPrice} onChange={(e) => setRentalPrice(e.target.value)} placeholder="150" />
              </label>
              <label>
                Up to 14 days ($) <span className="muted small">optional</span>
                <input inputMode="decimal" value={rentalPrice14} onChange={(e) => setRentalPrice14(e.target.value)} placeholder="250" />
              </label>
              <label>
                Up to 21 days ($) <span className="muted small">optional</span>
                <input inputMode="decimal" value={rentalPrice21} onChange={(e) => setRentalPrice21(e.target.value)} placeholder="320" />
              </label>
            </div>
            <p className="muted small hint">Renters pay the shortest option that covers their dates. Leave longer options blank to cap rentals at 7 or 14 days.</p>
            <label>
              Late fee per day ($)
              <input inputMode="decimal" value={lateFee} onChange={(e) => setLateFee(e.target.value)} placeholder="20" />
            </label>
            <label>
              Extra cleaning days after each rental <span className="muted small">optional</span>
              <input type="number" min={0} max={14} step={1} value={extraGapDays} onChange={(e) => setExtraGapDays(e.target.value)} />
            </label>
            <p className="muted small hint">
              We already block 4 days before and after a shipped rental for shipping and cleaning, and 1 day after a pickup. Add days here if
              your cleaning takes longer.
            </p>
            <div className="row">
              <label>
                Available from
                <input type="date" value={availableFrom} onChange={(e) => setAvailableFrom(e.target.value)} required />
              </label>
              <label>
                Available until
                <input type="date" value={availableTo} min={availableFrom || undefined} onChange={(e) => setAvailableTo(e.target.value)} required />
              </label>
            </div>
          </>
        )}
      </fieldset>

      <fieldset>
        <legend>Delivery</legend>
        <label className="check">
          <input type="checkbox" checked={shipping} onChange={(e) => setShipping(e.target.checked)} /> Shipping
        </label>
        <label className="check">
          <input type="checkbox" checked={pickup} onChange={(e) => setPickup(e.target.checked)} /> Local pickup
        </label>
      </fieldset>

      {error && <p className="error">{error}</p>}
      <button className="button wide" disabled={busy}>
        {busy ? "Saving…" : editing ? "Save changes" : "Publish listing"}
      </button>
    </form>
  );
}
