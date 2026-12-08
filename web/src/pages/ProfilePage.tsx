import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type Profile } from "../api";
import { useAuth } from "../auth";
import ListingCard from "../components/ListingCard";

export default function ProfilePage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setProfile(null);
    api
      .profile(Number(id))
      .then(setProfile)
      .catch((e) => setError(e.status === 404 ? "This member doesn't exist." : e.message));
  }, [id]);

  if (error) return <p className="empty">{error}</p>;
  if (!profile) return <p className="empty">Loading…</p>;
  const isMe = user?.id === profile.id;

  return (
    <>
      <section className="profile-head">
        <div className="avatar" aria-hidden>
          {profile.displayName.slice(0, 1).toUpperCase()}
        </div>
        <div>
          <h1>{profile.displayName}</h1>
          {profile.verified ? (
            <span className="badge">Verified seller</span>
          ) : (
            <span className="badge muted-badge">Not yet verified</span>
          )}
          {isMe && !profile.verified && (
            <p className="muted small">Identity verification opens with payments in the next stage. You need it before you can list.</p>
          )}
        </div>
      </section>

      <h2>Listings</h2>
      {profile.listings.length === 0 ? (
        <p className="empty">
          No listings yet.
          {isMe && profile.verified && (
            <>
              {" "}
              <Link to="/sell">List your first dress</Link>
            </>
          )}
        </p>
      ) : (
        <div className="grid">
          {profile.listings.map((l) => (
            <ListingCard key={l.id} listing={l} />
          ))}
        </div>
      )}

      <h2>Reviews</h2>
      <p className="empty">No reviews yet.</p>
    </>
  );
}
