import { useState } from "react";
import { api } from "../api";
import type { Ingredient, Waste as Entry } from "../types";
import { Empty, FormModal, Loading, money, Page, qty, time, useData } from "../ui";

export default function Waste() {
  const log = useData<Entry[]>("waste/");
  const stock = useData<Ingredient[]>("ingredients/");
  const [adding, setAdding] = useState(false);
  const reload = () => Promise.all([log.reload(), stock.reload()]);
  return (
    <Page title="Waste log" actions={<button className="primary" disabled={!stock.data} onClick={() => setAdding(true)}>Log waste</button>}>
      {!log.data ? <Loading error={log.error} retry={log.reload} /> : log.data.length === 0 ? <Empty>No waste logged yet.</Empty> : (
        <table>
          <thead><tr><th>When</th><th>Ingredient</th><th>Amount</th><th>Reason</th><th>Cost</th><th>Logged by</th></tr></thead>
          <tbody>
            {log.data.map((w) => (
              <tr key={w.id}>
                <td data-label="When">{new Date(w.created_at).toLocaleDateString("en-US")} {time(w.created_at)}</td>
                <td data-label="Ingredient">{w.ingredient_name}</td>
                <td data-label="Amount">{qty(w.quantity)} {w.unit}</td>
                <td data-label="Reason">{w.reason}{w.note && <div className="muted">{w.note}</div>}</td>
                <td data-label="Cost">{money(w.cost)}</td>
                <td data-label="Logged by">{w.logged_by_name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {adding && (
        <FormModal title="Log waste" success="Waste logged."
          fields={[
            { name: "ingredient", label: "Ingredient", required: true,
              options: (stock.data ?? []).map((i) => ({ value: i.id, label: `${i.name} (${i.unit})` })),
              hint: "Taken from the oldest deliveries first, including expired ones." },
            { name: "quantity", label: "Quantity", type: "number", min: "0.01", step: "0.01", required: true },
            { name: "reason", label: "Reason", required: true,
              options: ["spoiled", "expired", "spilled", "returned", "other"].map((r) => ({ value: r, label: r })) },
            { name: "note", label: "Note" },
          ]}
          submit={(v) => api("waste/", "POST", v)} onSaved={reload} onClose={() => setAdding(false)} />
      )}
    </Page>
  );
}
