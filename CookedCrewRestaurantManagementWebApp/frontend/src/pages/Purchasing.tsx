import { useState, type FormEvent } from "react";
import { api } from "../api";
import type { Ingredient, PurchaseOrder, Suggestion, Supplier } from "../types";
import { Badge, Empty, FormModal, Loading, Modal, Page, qty, useAction, useData, useToast, ymd } from "../ui";

type Draft = { supplier: string; lines: { ingredient: string; quantity: string }[] };

export default function Purchasing() {
  const orders = useData<PurchaseOrder[]>("purchase-orders/");
  const suggestions = useData<Suggestion[]>("purchase-orders/suggestions/");
  const suppliers = useData<Supplier[]>("suppliers/");
  const reload = () => Promise.all([orders.reload(), suggestions.reload(), suppliers.reload()]);
  const { run, busy } = useAction(reload);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [supplier, setSupplier] = useState<Supplier | "new" | null>(null);
  const [receiving, setReceiving] = useState<PurchaseOrder | null>(null);
  const current = supplier && supplier !== "new" ? supplier : null;

  const move = (po: PurchaseOrder, status: string) =>
    run(() => api(`purchase-orders/${po.id}/status/`, "POST", { status }), `Purchase order ${status}.`);
  const groups = new Map<string, Suggestion[]>();
  suggestions.data?.forEach((s) => {
    const key = String(s.supplier ?? "");
    groups.set(key, [...(groups.get(key) ?? []), s]);
  });

  return (
    <Page title="Purchasing" actions={<>
      <button onClick={() => setSupplier("new")}>Add supplier</button>
      <button className="primary" onClick={() => setDraft({ supplier: "", lines: [{ ingredient: "", quantity: "" }] })}>New purchase order</button>
    </>}>
      <h2>Reorder suggestions</h2>
      {!suggestions.data ? <Loading error={suggestions.error} retry={suggestions.reload} /> : suggestions.data.length === 0 ? (
        <Empty>Stock levels are fine. Nothing to reorder.</Empty>
      ) : (
        <ul className="grid">
          {[...groups].map(([key, items]) => (
            <li key={key} className="card">
              <h3>{items[0].supplier_name || "No supplier set"}</h3>
              <ul>{items.map((s) => <li key={s.ingredient}>{s.name}: order {qty(s.suggested)} {s.unit} (have {qty(s.on_hand)})</li>)}</ul>
              <button onClick={() => setDraft({ supplier: key, lines: items.map((s) => ({ ingredient: String(s.ingredient), quantity: s.suggested })) })}>
                Create order
              </button>
            </li>
          ))}
        </ul>
      )}

      <h2>Purchase orders</h2>
      {!orders.data ? <Loading error={orders.error} retry={orders.reload} /> : orders.data.length === 0 ? <Empty>No purchase orders yet.</Empty> : (
        <ul className="list">
          {orders.data.map((po) => (
            <li key={po.id} className="card split">
              <div>
                <strong>PO #{po.id} · {po.supplier_name}</strong> <Badge tone={po.status}>{po.status}</Badge>
                <div className="muted">{po.lines.map((l) => `${l.ingredient_name} ${qty(l.quantity)} ${l.unit}`).join(", ")}</div>
              </div>
              <div className="row">
                {po.status === "draft" && <button className="primary" disabled={busy} onClick={() => move(po, "ordered")}>Mark ordered</button>}
                {po.status === "ordered" && <button className="primary" onClick={() => setReceiving(po)}>Receive</button>}
                {(po.status === "draft" || po.status === "ordered") && (
                  <button className="ghost danger" disabled={busy} onClick={() => confirm(`Cancel PO #${po.id}?`) && move(po, "cancelled")}>Cancel</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <h2>Suppliers</h2>
      {!suppliers.data ? <Loading error={suppliers.error} /> : suppliers.data.length === 0 ? <Empty>No suppliers yet.</Empty> : (
        <ul className="grid">
          {suppliers.data.map((s) => (
            <li key={s.id} className="card">
              <h3>{s.name}</h3>
              <p className="muted">{[s.contact_name, s.email, s.phone].filter(Boolean).join(" · ") || "No contact details"}</p>
              <div className="row">
                <button onClick={() => setSupplier(s)}>Edit</button>
                <button className="ghost danger" disabled={busy} onClick={() =>
                  confirm(`Delete ${s.name}?`) && run(() => api(`suppliers/${s.id}/`, "DELETE"), "Supplier deleted.")
                }>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {draft && <NewOrder initial={draft} suppliers={suppliers.data ?? []} onSaved={reload} onClose={() => setDraft(null)} />}
      {supplier && (
        <FormModal title={current ? `Edit ${current.name}` : "Add supplier"}
          fields={[
            { name: "name", label: "Company name", required: true, value: current?.name },
            { name: "contact_name", label: "Contact person", value: current?.contact_name },
            { name: "email", label: "Email", type: "email", value: current?.email },
            { name: "phone", label: "Phone", type: "tel", value: current?.phone },
          ]}
          submit={(v) => current ? api(`suppliers/${current.id}/`, "PATCH", v) : api("suppliers/", "POST", v)}
          onSaved={reload} onClose={() => setSupplier(null)} />
      )}
      {receiving && (
        <FormModal title={`Receive PO #${receiving.id}`} label="Receive stock" success="Stock added to inventory."
          fields={receiving.lines.map((l) => ({
            name: String(l.id), type: "date", min: ymd(),
            label: `${l.ingredient_name} (${qty(l.quantity)} ${l.unit}) expiry date, optional`,
          }))}
          submit={(expiry) => api(`purchase-orders/${receiving.id}/status/`, "POST", { status: "received", expiry })}
          onSaved={reload} onClose={() => setReceiving(null)} />
      )}
    </Page>
  );
}

function NewOrder({ initial, suppliers, onSaved, onClose }: {
  initial: Draft; suppliers: Supplier[]; onSaved: () => unknown; onClose: () => void;
}) {
  const ingredients = useData<Ingredient[]>("ingredients/");
  const toast = useToast();
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const change = (n: number, patch: object) =>
    setForm({ ...form, lines: form.lines.map((l, i) => (i === n ? { ...l, ...patch } : l)) });

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await api("purchase-orders/", "POST", form);
      toast("Draft purchase order created.");
      await onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Modal title="New purchase order" onClose={onClose}>
      {!ingredients.data ? <Loading error={ingredients.error} /> : (
        <form className="stack" onSubmit={submit}>
          <label><span>Supplier</span>
            <select required value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })}>
              <option value="">Choose…</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          {form.lines.map((l, n) => (
            <div className="row line" key={n}>
              <select aria-label="Ingredient" required value={l.ingredient} onChange={(e) => change(n, { ingredient: e.target.value })}>
                <option value="">Ingredient…</option>
                {ingredients.data!.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
              </select>
              <input aria-label="Quantity" type="number" min="0.01" step="0.01" required value={l.quantity}
                onChange={(e) => change(n, { quantity: e.target.value })} />
              <button type="button" aria-label="Remove line" disabled={form.lines.length === 1}
                onClick={() => setForm({ ...form, lines: form.lines.filter((_, i) => i !== n) })}>✕</button>
            </div>
          ))}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row end">
            <button type="button" onClick={() => setForm({ ...form, lines: [...form.lines, { ingredient: "", quantity: "" }] })}>Add line</button>
            <button className="primary">Save draft</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
