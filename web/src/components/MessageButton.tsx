import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";

/** Opens (or creates) the conversation about a listing and goes to it. */
export default function MessageButton({ listingId, buyerId, label, className = "button ghost" }: { listingId: number; buyerId?: number; label: string; className?: string }) {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function open() {
    setBusy(true);
    setError("");
    try {
      const c = await api.startConversation(listingId, buyerId);
      navigate(`/messages/${c.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={open} disabled={busy}>
        {label}
      </button>
      {error && <p className="error">{error}</p>}
    </>
  );
}
