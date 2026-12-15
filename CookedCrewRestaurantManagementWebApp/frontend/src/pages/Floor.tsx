import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { useUser } from "../auth";
import type { Order, Table } from "../types";
import { Badge, Empty, FormModal, Loading, Page, time, useAction, useData } from "../ui";

export default function Floor() {
  const user = useUser();
  const navigate = useNavigate();
  const { data, error, reload } = useData<Table[]>("tables/", 10000);
  const { run, busy } = useAction(reload);
  const [editing, setEditing] = useState<Table | "new" | null>(null);
  const manager = user.role === "manager";
  const canOrder = manager || user.role === "server";

  const setStatus = (t: Table, status: string) =>
    run(() => api(`tables/${t.id}/status/`, "POST", { status }), `Table ${t.number} updated.`);
  const openOrder = (t: Table) => run(async () => {
    const order = await api<Order>("orders/", "POST", { table: t.id });
    navigate(`/orders/${order.id}`);
  });

  return (
    <Page title="Floor plan"
      actions={manager && <button className="primary" onClick={() => setEditing("new")}>Add table</button>}>
      {!data ? <Loading error={error} retry={reload} /> : data.length === 0 ? (
        <Empty>No tables yet. {manager ? "Add your first table." : "Ask a manager to add tables."}</Empty>
      ) : (
        <ul className="grid tiles">
          {data.map((t) => (
            <li key={t.id} className={`card table-tile ${t.display_status}`}>
              <div className="split">
                <h2>Table {t.number}</h2>
                <Badge tone={t.display_status}>{t.display_status}</Badge>
              </div>
              <p className="muted">{t.seats} seats</p>
              {t.next_reservation && (
                <p>{t.next_reservation.name}, party of {t.next_reservation.party_size} at {time(t.next_reservation.starts_at)}</p>
              )}
              <div className="row">
                {canOrder && t.status !== "cleaning" && (
                  <button className="primary" disabled={busy} onClick={() => openOrder(t)}>
                    {t.open_order ? "View order" : "Start order"}
                  </button>
                )}
                {t.status === "cleaning" && (
                  <button className="primary" disabled={busy} onClick={() => setStatus(t, "open")}>Mark clean</button>
                )}
                {t.status === "open" && <button disabled={busy} onClick={() => setStatus(t, "occupied")}>Seat guests</button>}
                {t.status === "occupied" && !t.open_order && (
                  <button disabled={busy} onClick={() => setStatus(t, "cleaning")}>Guests left</button>
                )}
                {manager && <button className="ghost" onClick={() => setEditing(t)}>Edit</button>}
                {manager && !t.open_order && (
                  <button className="ghost danger" disabled={busy} onClick={() =>
                    confirm(`Delete table ${t.number}?`) && run(() => api(`tables/${t.id}/`, "DELETE"), "Table deleted.")
                  }>Delete</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <FormModal
          title={editing === "new" ? "Add table" : `Edit table ${editing.number}`}
          fields={[
            { name: "number", label: "Table number", type: "number", step: "1", min: 1, required: true,
              value: editing === "new" ? "" : editing.number },
            { name: "seats", label: "Seats", type: "number", step: "1", min: 1, max: 30, required: true,
              value: editing === "new" ? 4 : editing.seats },
          ]}
          submit={(v) => editing === "new" ? api("tables/", "POST", v) : api(`tables/${editing.id}/`, "PATCH", v)}
          onSaved={reload} onClose={() => setEditing(null)}
        />
      )}
    </Page>
  );
}
