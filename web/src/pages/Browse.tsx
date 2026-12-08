import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, SIZES, toCents, type Listing } from "../api";
import ListingCard from "../components/ListingCard";

export default function Browse() {
  const [params, setParams] = useSearchParams();
  const [listings, setListings] = useState<Listing[] | null>(null);
  const [error, setError] = useState("");

  // Form fields mirror the URL; prices show in dollars, the URL holds cents.
  const [q, setQ] = useState("");
  const [brand, setBrand] = useState("");
  const [size, setSize] = useState("");
  const [mode, setMode] = useState("");
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");

  // Whenever the URL changes (search, back button, shared link), show the
  // filters it holds and load the matching listings.
  useEffect(() => {
    const centsToDollars = (v: string | null) => (v ? String(Number(v) / 100) : "");
    setQ(params.get("q") ?? "");
    setBrand(params.get("brand") ?? "");
    setSize(params.get("size") ?? "");
    setMode(params.get("mode") ?? "");
    setMin(centsToDollars(params.get("minPrice")));
    setMax(centsToDollars(params.get("maxPrice")));

    setListings(null);
    setError("");
    api
      .listings(params)
      .then(setListings)
      .catch((e) => setError(e.message));
  }, [params]);

  /** Puts the form's filters in the URL. Dropdowns pass their new value directly. */
  function apply(changed: { size?: string; mode?: string } = {}) {
    const next = new URLSearchParams();
    const s = changed.size ?? size;
    const m = changed.mode ?? mode;
    if (q.trim()) next.set("q", q.trim());
    if (brand.trim()) next.set("brand", brand.trim());
    if (s) next.set("size", s);
    if (m) next.set("mode", m);
    const minC = toCents(min);
    const maxC = toCents(max);
    if (minC !== null && !Number.isNaN(minC)) next.set("minPrice", String(minC));
    if (maxC !== null && !Number.isNaN(maxC)) next.set("maxPrice", String(maxC));
    setParams(next);
  }

  function search(e: FormEvent) {
    e.preventDefault();
    apply();
  }

  const priceRange = {
    min: params.get("minPrice") ? Number(params.get("minPrice")) : undefined,
    max: params.get("maxPrice") ? Number(params.get("maxPrice")) : undefined,
  };

  function clear() {
    setQ("");
    setBrand("");
    setSize("");
    setMode("");
    setMin("");
    setMax("");
    setParams(new URLSearchParams());
  }

  return (
    <>
      <section className="hero">
        <h1>Find the dress, again.</h1>
        <p>Pre-loved wedding dresses to buy or rent, from people who wore them once and loved them always.</p>
      </section>

      <form className="filters" onSubmit={search}>
        <input className="filter-search" placeholder="Search lace, A-line, silk…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <input placeholder="Brand" value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="Brand" />
        <select
          value={size}
          onChange={(e) => {
            setSize(e.target.value);
            apply({ size: e.target.value });
          }}
          aria-label="Size"
        >
          <option value="">Any size</option>
          {SIZES.map((s) => (
            <option key={s} value={s}>
              US {s}
            </option>
          ))}
        </select>
        <select
          value={mode}
          onChange={(e) => {
            setMode(e.target.value);
            apply({ mode: e.target.value });
          }}
          aria-label="Buy or rent"
        >
          <option value="">Buy or rent</option>
          <option value="buy">Buy</option>
          <option value="rent">Rent</option>
        </select>
        <input inputMode="decimal" placeholder="Min $" value={min} onChange={(e) => setMin(e.target.value)} aria-label="Minimum price in dollars" />
        <input inputMode="decimal" placeholder="Max $" value={max} onChange={(e) => setMax(e.target.value)} aria-label="Maximum price in dollars" />
        <button className="button">Search</button>
        {params.toString() && (
          <button type="button" className="button ghost" onClick={clear}>
            Clear
          </button>
        )}
      </form>

      {error && <p className="error">{error}</p>}
      {listings === null && !error && <p className="empty">Loading…</p>}
      {listings?.length === 0 && <p className="empty">No dresses match yet. Try widening your search.</p>}
      {listings && listings.length > 0 && (
        <div className="grid">
          {listings.map((l) => (
            <ListingCard key={l.id} listing={l} priceRange={priceRange} />
          ))}
        </div>
      )}
    </>
  );
}
