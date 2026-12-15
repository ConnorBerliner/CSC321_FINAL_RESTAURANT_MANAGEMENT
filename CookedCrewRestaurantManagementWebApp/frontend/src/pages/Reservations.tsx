import { useState } from "react";
import { api } from "../api";
import { useUser } from "../auth";
import type { Reservation, Table, Waiting } from "../types";
import { Badge, Empty, FormModal, Loading, Page, time, useAction, useData, ymd } from "../ui";

export default function Reservations() {
  const user = useUser();
  const canEdit = user.role === "manager" || user.role === "host";
  const [date, setDate] = useState(ymd());
  const bookings = useData<Reservation[]>(`reservations/?date=${date}`, 15000);
  const waitlist = useData<Waiting[]>("waitlist/", 15000);
  const tables = useData<Table[]>("tables/", 15000);
  const reload = () => Promise.all([bookings.reload(), waitlist.reload(), tables.reload()]);
  const { run, busy } = useAction(reload);
  const [editing, setEditing] = useState<Reservation | "new" | null>(null);
  const [adding, setAdding] = useState(false);
  const [seating, setSeating] = useState<Waiting | null>(null);

  const tableOptions = (tables.data ?? []).map((t) => ({ value: t.id, label: `Table ${t.number} (${t.seats} seats)` }));
  const current = editing && editing !== "new" ? editing : null;
  const startValue = current ? new Date(current.starts_at) : null;

  return (
    <Page title="Reservations & waitlist" actions={canEdit && <>
      <button onClick={() => setAdding(true)}>Add to waitlist</button>
      <button className="primary" onClick={() => setEditing("new")}>New reservation</button>
    </>}>
      <label className="inline">Date
        <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
      </label>
      <section aria-label="Reservations">
        {!bookings.data ? <Loading error={bookings.error} retry={bookings.reload} /> : bookings.data.length === 0 ? (
          <Empty>No reservations on this date.</Empty>
        ) : (
          <ul className="list">
            {bookings.data.map((r) => (
              <li key={r.id} className="card split">
                <div>
                  <strong>{time(r.starts_at)} · {r.name}</strong> <Badge tone={r.status}>{r.status.replace("_", " ")}</Badge>
                  <div className="muted">
                    Table {r.table_number}, party of {r.party_size}, {r.duration_minutes} min
                    {r.phone && ` · ${r.phone}`}{r.notes && ` · ${r.notes}`}
                  </div>
                </div>
                {canEdit && (
                  <div className="row">
                    {r.status === "booked" && <>
                      {(["seated", "no_show", "cancelled"] as const).map((s) => (
                        <button key={s} disabled={busy} className={s === "seated" ? "primary" : ""} onClick={() => {
                          if (s !== "seated" && !confirm(`Mark ${r.name}'s reservation as ${s.replace("_", " ")}?`)) return;
                          run(() => api(`reservations/${r.id}/status/`, "POST", { status: s }), "Reservation updated.");
                        }}>{{ seated: "Seat", no_show: "No show", cancelled: "Cancel" }[s]}</button>
                      ))}
                      <button className="ghost" onClick={() => setEditing(r)}>Edit</button>
                    </>}
                    {r.status === "seated" && (
                      <button disabled={busy} onClick={() =>
                        run(() => api(`reservations/${r.id}/status/`, "POST", { status: "completed" }), "Completed.")
                      }>Complete</button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <h2>Waitlist</h2>
      {!waitlist.data ? <Loading error={waitlist.error} retry={waitlist.reload} /> : waitlist.data.length === 0 ? (
        <Empty>Nobody is waiting.</Empty>
      ) : (
        <ul className="list">
          {waitlist.data.map((w) => (
            <li key={w.id} className="card split">
              <div>
                <strong>{w.name}</strong>, party of {w.party_size}
                <div className="muted">Added {time(w.created_at)} · quoted {w.quoted_minutes} min{w.phone && ` · ${w.phone}`}</div>
              </div>
              {canEdit && (
                <div className="row">
                  <button className="primary" onClick={() => setSeating(w)}>Seat</button>
                  <button disabled={busy} onClick={() =>
                    confirm(`Remove ${w.name} from the waitlist?`) &&
                    run(() => api(`waitlist/${w.id}/leave/`, "POST"), "Removed.")
                  }>Remove</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <FormModal
          title={current ? "Edit reservation" : "New reservation"}
          fields={[
            { name: "name", label: "Guest name", required: true, value: current?.name },
            { name: "phone", label: "Phone", type: "tel", value: current?.phone },
            { name: "party_size", label: "Party size", type: "number", step: "1", min: 1, max: 30, required: true, value: current?.party_size ?? 2 },
            { name: "table", label: "Table", options: tableOptions, required: true, value: current?.table },
            { name: "starts_at", label: "Date and time", type: "datetime-local", required: true,
              value: startValue ? `${ymd(startValue)}T${startValue.toTimeString().slice(0, 5)}` : `${date}T18:00` },
            { name: "duration_minutes", label: "Length (minutes)", type: "number", step: "15", min: 15, max: 360, required: true, value: current?.duration_minutes ?? 90 },
            { name: "notes", label: "Notes", value: current?.notes },
          ]}
          submit={(v) => {
            const body = { ...v, starts_at: new Date(v.starts_at).toISOString() };
            return current ? api(`reservations/${current.id}/`, "PATCH", body) : api("reservations/", "POST", body);
          }}
          onSaved={reload} onClose={() => setEditing(null)}
        />
      )}
      {adding && (
        <FormModal title="Add to waitlist" success="Added to the waitlist."
          fields={[
            { name: "name", label: "Guest name", required: true },
            { name: "phone", label: "Phone", type: "tel" },
            { name: "party_size", label: "Party size", type: "number", step: "1", min: 1, max: 30, required: true, value: 2 },
            { name: "quoted_minutes", label: "Quoted wait (minutes)", type: "number", step: "1", min: 0, max: 600, required: true, value: 15 },
          ]}
          submit={(v) => api("waitlist/", "POST", v)} onSaved={reload} onClose={() => setAdding(false)} />
      )}
      {seating && (
        <FormModal title={`Seat ${seating.name}`} label="Seat" success="Guests seated."
          fields={[{ name: "table", label: "Free table", required: true,
            hint: "Only free tables large enough for the party are listed.",
            options: (tables.data ?? []).filter((t) => t.status === "open" && t.seats >= seating.party_size)
              .map((t) => ({ value: t.id, label: `Table ${t.number} (${t.seats} seats${t.display_status === "reserved" ? ", reserved soon" : ""})` })) }]}
          submit={(v) => api(`waitlist/${seating.id}/seat/`, "POST", v)} onSaved={reload} onClose={() => setSeating(null)} />
      )}
    </Page>
  );
}
