import { useEffect, useState } from "react";
import { api } from "../api";
import type { Ticket } from "../types";
import { Badge, Empty, Loading, Page, useAction, useData } from "../ui";

const COLUMNS = [
  { status: "new", title: "New", next: "Start" },
  { status: "preparing", title: "Preparing", next: "Mark ready" },
  { status: "ready", title: "Ready to serve", next: "" },
] as const;

export default function Kitchen() {
  const { data, error, reload } = useData<Ticket[]>("kitchen/", 4000);
  const { run, busy } = useAction(reload);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  if (!data) return <Page title="Kitchen display"><Loading error={error} retry={reload} /></Page>;
  return (
    <Page title="Kitchen display" actions={<span className="muted">Updates every few seconds</span>}>
      {error && <p className="error" role="alert">{error} Showing the last known tickets.</p>}
      <div className="columns">
        {COLUMNS.map((col) => {
          const tickets = data.filter((t) => t.status === col.status);
          return (
            <section key={col.status} aria-label={col.title}>
              <h2>{col.title} <Badge tone={col.status}>{tickets.length}</Badge></h2>
              {tickets.length === 0 && <Empty>Nothing here.</Empty>}
              <ul className="list">
                {tickets.map((t) => {
                  const minutes = t.sent_at ? Math.max(0, Math.floor((now - Date.parse(t.sent_at)) / 60000)) : 0;
                  return (
                    <li key={t.id} className={`card ${minutes >= 20 && col.status !== "ready" ? "late" : ""}`}>
                      <div className="split">
                        <strong>Table {t.table_number}</strong>
                        <span className="muted">{minutes} min</span>
                      </div>
                      <div className="big">{t.quantity} × {t.name}</div>
                      {t.modifiers && <div>{t.modifiers}</div>}
                      {t.note && <div className="muted">“{t.note}”</div>}
                      {t.allergy && <div className="allergy">Allergy: {t.allergy}</div>}
                      {col.next && (
                        <button className="primary wide" disabled={busy}
                          onClick={() => run(() => api("kitchen/", "POST", { item: t.id, from: t.status }))}>
                          {col.next}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </Page>
  );
}
