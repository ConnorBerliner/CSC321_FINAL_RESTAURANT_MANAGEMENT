import { useState } from "react";
import { api } from "../api";
import { useUser } from "../auth";
import type { Staff as Account } from "../types";
import { Badge, FormModal, Loading, Page, useAction, useData } from "../ui";

export default function Staff() {
  const me = useUser();
  const { data, error, reload } = useData<Account[]>("staff/");
  const { run, busy } = useAction(reload);
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  const current = editing && editing !== "new" ? editing : null;
  return (
    <Page title="Staff accounts" actions={<button className="primary" onClick={() => setEditing("new")}>Add staff member</button>}>
      {!data ? <Loading error={error} retry={reload} /> : (
        <table>
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {data.map((s) => (
              <tr key={s.id}>
                <td data-label="Name">{`${s.first_name} ${s.last_name}`.trim() || "—"}</td>
                <td data-label="Username">{s.username}</td>
                <td data-label="Role">{s.role}</td>
                <td data-label="Status"><Badge tone={s.is_active ? "ready" : "void"}>{s.is_active ? "active" : "deactivated"}</Badge></td>
                <td data-label="Actions">
                  <div className="row">
                    <button onClick={() => setEditing(s)}>Edit</button>
                    {s.id !== me.id && (
                      <button className="ghost" disabled={busy} onClick={() =>
                        confirm(`${s.is_active ? "Deactivate" : "Reactivate"} ${s.username}?`) &&
                        run(() => api(`staff/${s.id}/`, "PATCH", { is_active: !s.is_active }), "Account updated.")
                      }>{s.is_active ? "Deactivate" : "Reactivate"}</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <FormModal title={current ? `Edit ${current.username}` : "Add staff member"}
          fields={[
            { name: "username", label: "Username", required: true, value: current?.username },
            { name: "first_name", label: "First name", value: current?.first_name },
            { name: "last_name", label: "Last name", value: current?.last_name },
            { name: "role", label: "Role", required: true, value: current?.role,
              options: ["manager", "server", "kitchen", "host"].map((r) => ({ value: r, label: r })) },
            { name: "password", label: current ? "New password (leave blank to keep)" : "Password", type: "password",
              required: !current, hint: "At least 8 characters, not common or all numbers." },
          ]}
          submit={(v) => {
            const { password, ...rest } = v;
            const body = password ? v : rest;
            return current ? api(`staff/${current.id}/`, "PATCH", body) : api("staff/", "POST", body);
          }}
          onSaved={reload} onClose={() => setEditing(null)} />
      )}
    </Page>
  );
}
