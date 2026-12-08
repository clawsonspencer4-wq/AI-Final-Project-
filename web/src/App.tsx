import { useEffect, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api } from "./api";
import { useAuth } from "./auth";
import Browse from "./pages/Browse";
import ListingPage from "./pages/ListingPage";
import { Login, Signup } from "./pages/AuthPages";
import ProfilePage from "./pages/ProfilePage";
import ListingForm from "./pages/ListingForm";
import Checkout from "./pages/Checkout";
import Orders from "./pages/Orders";
import Messages, { UNREAD_CHANGED } from "./pages/Messages";

const UNREAD_REFRESH_MS = 30_000;

export default function App() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [unread, setUnread] = useState(0);

  // Unread message count for the menu: on every page change and every 30 seconds.
  useEffect(() => {
    if (!user) {
      setUnread(0);
      return;
    }
    const check = () =>
      api
        .conversations()
        .then((cs) => setUnread(cs.reduce((n, c) => n + c.unread, 0)))
        .catch(() => {});
    check();
    const t = setInterval(check, UNREAD_REFRESH_MS);
    window.addEventListener(UNREAD_CHANGED, check);
    return () => {
      clearInterval(t);
      window.removeEventListener(UNREAD_CHANGED, check);
    };
  }, [user, location.pathname]);

  async function logout() {
    await api.logout();
    setUser(null);
    navigate("/");
  }

  return (
    <>
      <header className="site-header">
        <div className="wrap header-row">
          <Link to="/" className="logo">
            Second Vows
          </Link>
          <nav className="nav">
            <NavLink to="/">Browse</NavLink>
            {user ? (
              <>
                <NavLink to="/sell">Sell or rent out</NavLink>
                <NavLink to="/orders">Orders</NavLink>
                <NavLink to="/messages">
                  Messages{unread > 0 && <span className="nav-badge" aria-label={`${unread} unread`}>{unread}</span>}
                </NavLink>
                <NavLink to={`/members/${user.id}`}>My profile</NavLink>
                <button className="link-button" onClick={logout}>
                  Log out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login">Log in</NavLink>
                <NavLink to="/signup" className="nav-cta">
                  Sign up
                </NavLink>
              </>
            )}
          </nav>
        </div>
      </header>
      <main className="wrap main">
        <Routes>
          <Route path="/" element={<Browse />} />
          <Route path="/listings/:id" element={<ListingPage />} />
          <Route path="/listings/:id/edit" element={<ListingForm />} />
          <Route path="/sell" element={<ListingForm />} />
          <Route path="/members/:id" element={<ProfilePage />} />
          <Route path="/checkout/:id" element={<Checkout />} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/messages/:id" element={<Messages />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="*" element={<p className="empty">This page doesn't exist.</p>} />
        </Routes>
      </main>
      <footer className="site-footer">
        <div className="wrap">Second Vows · Pre-loved wedding dresses, to buy or to rent</div>
      </footer>
    </>
  );
}
