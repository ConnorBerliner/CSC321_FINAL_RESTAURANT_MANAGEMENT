import { StrictMode, useEffect, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { api } from "./api";
import { Login, UserContext } from "./auth";
import "./styles.css";
import type { Role, User } from "./types";
import { Empty, Loading, ToastProvider, useAction } from "./ui";
import Floor from "./pages/Floor";
import Reservations from "./pages/Reservations";
import OrderPage from "./pages/OrderPage";
import Orders from "./pages/Orders";
import Kitchen from "./pages/Kitchen";
import Menu from "./pages/Menu";
import Inventory from "./pages/Inventory";
import Purchasing from "./pages/Purchasing";
import Waste from "./pages/Waste";
import Schedule from "./pages/Schedule";
import Staff from "./pages/Staff";
import Dashboard from "./pages/Dashboard";

const everyone: Role[] = ["manager", "server", "kitchen", "host"];
const PAGES: { path: string; label: string; roles: Role[]; element: ReactElement }[] = [
  { path: "/dashboard", label: "Dashboard", roles: ["manager"], element: <Dashboard /> },
  { path: "/floor", label: "Floor", roles: ["manager", "server", "host"], element: <Floor /> },
  { path: "/reservations", label: "Reservations", roles: ["manager", "server", "host"], element: <Reservations /> },
  { path: "/orders", label: "Orders", roles: ["manager", "server"], element: <Orders /> },
  { path: "/kitchen", label: "Kitchen", roles: ["manager", "kitchen"], element: <Kitchen /> },
  { path: "/menu", label: "Menu", roles: everyone, element: <Menu /> },
  { path: "/inventory", label: "Inventory", roles: ["manager", "kitchen"], element: <Inventory /> },
  { path: "/purchasing", label: "Purchasing", roles: ["manager"], element: <Purchasing /> },
  { path: "/waste", label: "Waste log", roles: ["manager", "kitchen"], element: <Waste /> },
  { path: "/schedule", label: "Schedule", roles: everyone, element: <Schedule /> },
  { path: "/staff", label: "Staff", roles: ["manager"], element: <Staff /> },
];

function Shell({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const { run, busy } = useAction();
  const pages = PAGES.filter((p) => p.roles.includes(user.role));
  useEffect(() => setOpen(false), [location.pathname]);

  return (
    <div className="shell">
      <a className="skip" href="#content">Skip to content</a>
      <nav aria-label="Main">
        <div className="brand">
          <Link to="/">Cooked Crew</Link>
          <button className="menu-toggle" aria-expanded={open} aria-controls="links"
            onClick={() => setOpen(!open)}>Menu</button>
        </div>
        <div id="links" className={open ? "links open" : "links"}>
          {pages.map((p) => <NavLink key={p.path} to={p.path}>{p.label}</NavLink>)}
          <div className="who">
            <strong>{user.name}</strong>
            <span>{user.role}</span>
            <button disabled={busy} onClick={() => run(async () => {
              await api("auth/logout/", "POST");
              onLogout();
            })}>Sign out</button>
          </div>
        </div>
      </nav>
      <main id="content" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<Navigate to={user.role === "kitchen" ? "/kitchen" : pages[0].path} replace />} />
          {pages.map((p) => <Route key={p.path} path={p.path} element={p.element} />)}
          {(user.role === "manager" || user.role === "server") &&
            <Route path="/orders/:id" element={<OrderPage />} />}
          <Route path="*" element={
            <Empty><p>That page does not exist or your role cannot open it.</p><Link to="/">Go to the start page</Link></Empty>
          } />
        </Routes>
      </main>
    </div>
  );
}

function App() {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState("");
  const load = () => {
    setError("");
    api<{ user: User | null }>("auth/session/").then((d) => setUser(d.user)).catch((e) => setError(e.message));
  };
  useEffect(load, []);
  useEffect(() => {
    const expired = () => setUser(null);
    window.addEventListener("session-expired", expired);
    return () => window.removeEventListener("session-expired", expired);
  }, []);

  if (user === undefined) return <Loading error={error} retry={load} />;
  if (!user) return <Login onLogin={setUser} />;
  return (
    <UserContext.Provider value={user}>
      <Shell user={user} onLogout={() => { window.history.replaceState(null, "", "/"); setUser(null); }} />
    </UserContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <App />
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
