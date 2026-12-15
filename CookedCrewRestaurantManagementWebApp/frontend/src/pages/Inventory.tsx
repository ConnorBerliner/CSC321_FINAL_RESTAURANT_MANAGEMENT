import { useState } from "react";
import { api } from "../api";
import { useUser } from "../auth";
import type { Ingredient, Supplier } from "../types";
import { Badge, day, Empty, FormModal, Loading, money, Page, qty, useAction, useData, ymd } from "../ui";

export default function Inventory() {
  const manager = useUser().role === "manager";
  const stock = useData<Ingredient[]>("ingredients/", 15000);
  const suppliers = useData<Supplier[]>(manager ? "suppliers/" : null);
  const { run, busy } = useAction(stock.reload);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState<Ingredient | "new" | null>(null);
  const [receiving, setReceiving] = useState<Ingredient | null>(null);
  const current = editing && editing !== "new" ? editing : null;

  const shown = (stock.data ?? []).filter((i) =>
    i.name.toLowerCase().includes(search.toLowerCase()) &&
    (filter === "all" || (filter === "low" ? i.low : i.expiry !== "ok")));

  return (
    <Page title="Ingredient inventory" actions={manager && <button className="primary" onClick={() => setEditing("new")}>Add ingredient</button>}>
      <div className="row filters">
        <input type="search" aria-label="Search ingredients" placeholder="Search ingredients" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All stock</option><option value="low">Low stock</option><option value="expiry">Expiring or expired</option>
        </select>
      </div>
      {!stock.data ? <Loading error={stock.error} retry={stock.reload} /> : shown.length === 0 ? (
        <Empty>{stock.data.length ? "Nothing matches." : "No ingredients yet."}</Empty>
      ) : (
        <table>
          <thead><tr><th>Ingredient</th><th>Usable stock</th><th>Reorder / par</th><th>Cost per unit</th><th>Deliveries</th><th>Actions</th></tr></thead>
          <tbody>
            {shown.map((i) => (
              <tr key={i.id}>
                <td data-label="Ingredient"><strong>{i.name}</strong>{i.supplier_name && <div className="muted">{i.supplier_name}</div>}</td>
                <td data-label="Usable stock">
                  {qty(i.on_hand)} {i.unit}{" "}
                  {i.low && <Badge tone="void">low</Badge>}
                  {i.expiry !== "ok" && <Badge tone={i.expiry === "expired" ? "void" : "preparing"}>{i.expiry === "soon" ? "expiring soon" : "has expired stock"}</Badge>}
                </td>
                <td data-label="Reorder / par">{qty(i.reorder_level)} / {qty(i.par_level)} {i.unit}</td>
                <td data-label="Cost per unit">${Number(i.cost_per_unit).toFixed(4)}</td>
                <td data-label="Deliveries">
                  {i.batches.length === 0 ? "None" : i.batches.map((b) => (
                    <div key={b.id}>{qty(b.quantity)} {i.unit}, {b.expires_on ? `${b.expires_on < ymd() ? "expired" : "expires"} ${day(b.expires_on)}` : "no expiry"}</div>
                  ))}
                  <div className="muted">Value {money(i.batches.reduce((s, b) => s + Number(b.quantity) * Number(i.cost_per_unit), 0))}</div>
                </td>
                <td data-label="Actions">
                  {manager ? (
                    <div className="row">
                      <button onClick={() => setReceiving(i)}>Receive</button>
                      <button className="ghost" onClick={() => setEditing(i)}>Edit</button>
                      <button className="ghost danger" disabled={busy} onClick={() =>
                        confirm(`Delete ${i.name}?`) && run(() => api(`ingredients/${i.id}/`, "DELETE"), "Ingredient deleted.")
                      }>Delete</button>
                    </div>
                  ) : <span className="muted">View only</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <FormModal title={current ? `Edit ${current.name}` : "Add ingredient"}
          fields={[
            { name: "name", label: "Name", required: true, value: current?.name },
            { name: "unit", label: "Unit", required: true, value: current?.unit,
              options: ["g", "ml", "each"].map((u) => ({ value: u, label: u })), hint: "Recipes use this same unit." },
            { name: "reorder_level", label: "Reorder when below", type: "number", min: 0, step: "0.01", required: true, value: current?.reorder_level ?? 0 },
            { name: "par_level", label: "Restock up to (par)", type: "number", min: 0, step: "0.01", required: true, value: current?.par_level ?? 0 },
            { name: "cost_per_unit", label: "Cost per unit ($)", type: "number", min: 0, step: "0.0001", required: true, value: current?.cost_per_unit ?? 0 },
            { name: "supplier", label: "Supplier", value: current?.supplier ?? "",
              options: (suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name })) },
          ]}
          submit={(v) => {
            const body = { ...v, supplier: v.supplier || null };
            return current ? api(`ingredients/${current.id}/`, "PATCH", body) : api("ingredients/", "POST", body);
          }}
          onSaved={stock.reload} onClose={() => setEditing(null)} />
      )}
      {receiving && (
        <FormModal title={`Receive ${receiving.name}`} label="Add stock" success="Stock added."
          fields={[
            { name: "quantity", label: `Quantity (${receiving.unit})`, type: "number", min: "0.01", step: "0.01", required: true },
            { name: "expires_on", label: "Expiry date (optional)", type: "date", min: ymd() },
          ]}
          submit={(v) => api(`ingredients/${receiving.id}/receive/`, "POST", { ...v, expires_on: v.expires_on || null })}
          onSaved={stock.reload} onClose={() => setReceiving(null)} />
      )}
    </Page>
  );
}
