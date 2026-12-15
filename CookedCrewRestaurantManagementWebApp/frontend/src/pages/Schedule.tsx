import { useState } from "react";
import { api } from "../api";
import { useUser } from "../auth";
import type { Shift, Staff } from "../types";
import { day, Empty, FormModal, Loading, Page, useAction, useData, ymd } from "../ui";

const addDays = (date: Date, n: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
const monday = () => addDays(new Date(), -((new Date().getDay() + 6) % 7));

export default function Schedule() {
  const manager = useUser().role === "manager";
  const [start, setStart] = useState(monday);
  const days = Array.from({ length: 7 }, (_, i) => ymd(addDays(start, i)));
  const shifts = useData<Shift[]>(`shifts/?from=${days[0]}&to=${days[6]}`);
  const staff = useData<Staff[]>(manager ? "staff/" : null);
  const { run, busy } = useAction(shifts.reload);
  const [editing, setEditing] = useState<Shift | { date: string } | null>(null);
  const current = editing && "id" in editing ? editing : null;

  return (
    <Page title="Staff schedule" actions={<>
      <button onClick={() => setStart(addDays(start, -7))}>← Previous</button>
      <button onClick={() => setStart(monday())}>This week</button>
      <button onClick={() => setStart(addDays(start, 7))}>Next →</button>
    </>}>
      {!shifts.data ? <Loading error={shifts.error} retry={shifts.reload} /> : (
        <div className="grid week">
          {days.map((d) => (
            <section key={d} className="card" aria-label={day(d)}>
              <h2>{day(d)}</h2>
              <ul className="plain">
                {shifts.data!.filter((s) => s.date === d).map((s) => (
                  <li key={s.id}>
                    <strong>{s.staff_name}</strong> <span className="muted">{s.staff_role}</span>
                    <div>{s.start.slice(0, 5)}–{s.end.slice(0, 5)}</div>
                    {manager && (
                      <div className="row">
                        <button className="ghost" onClick={() => setEditing(s)}>Edit</button>
                        <button className="ghost danger" disabled={busy} onClick={() =>
                          confirm(`Delete ${s.staff_name}'s shift?`) && run(() => api(`shifts/${s.id}/`, "DELETE"), "Shift deleted.")
                        }>Delete</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {!shifts.data!.some((s) => s.date === d) && <Empty>No shifts.</Empty>}
              {manager && <button className="wide" onClick={() => setEditing({ date: d })}>Add shift</button>}
            </section>
          ))}
        </div>
      )}
      {editing && (
        <FormModal title={current ? "Edit shift" : "Add shift"}
          fields={[
            { name: "staff", label: "Staff member", required: true, value: current?.staff,
              options: (staff.data ?? []).filter((s) => s.is_active).map((s) => ({ value: s.id, label: `${s.first_name || s.username} (${s.role})` })) },
            { name: "date", label: "Date", type: "date", required: true, value: editing.date },
            { name: "start", label: "Starts", type: "time", required: true, value: current?.start.slice(0, 5) ?? "11:00" },
            { name: "end", label: "Ends", type: "time", required: true, value: current?.end.slice(0, 5) ?? "19:00",
              hint: "Shifts past midnight are entered as two shifts." },
          ]}
          submit={(v) => current ? api(`shifts/${current.id}/`, "PATCH", v) : api("shifts/", "POST", v)}
          onSaved={shifts.reload} onClose={() => setEditing(null)} />
      )}
    </Page>
  );
}
