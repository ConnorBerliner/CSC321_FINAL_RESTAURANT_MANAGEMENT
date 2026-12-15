import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { useUser } from "../auth";
import type { MenuItem, Order, OrderItem } from "../types";
import { Badge, Empty, FormModal, Loading, Modal, money, Page, useAction, useData, useToast } from "../ui";

export default function OrderPage() {
  const { id } = useParams();
  const user = useUser();
  const navigate = useNavigate();
  const toast = useToast();
  const order = useData<Order>(`orders/${id}/`, 8000);
  const menu = useData<MenuItem[]>("menu/", 15000);
  const { run, busy } = useAction(() => Promise.all([order.reload(), menu.reload()]));
  const [adding, setAdding] = useState<MenuItem | null>(null);
  const [voiding, setVoiding] = useState<OrderItem | null>(null);
  const [paying, setPaying] = useState(false);
  const [discounting, setDiscounting] = useState(false);
  const [search, setSearch] = useState("");

  const o = order.data;
  if (!o) return <Loading error={order.error} retry={order.reload} />;
  const open = o.status === "open";
  const unpaid = open && o.payments.length === 0;
  const drafts = o.items.filter((i) => i.status === "draft").length;
  const live = o.items.filter((i) => i.status !== "void");
  const post = (action: string, body?: unknown, message?: string) =>
    run(() => api(`orders/${o.id}/${action}/`, "POST", body), message);
  const dishes = (menu.data ?? []).filter((d) => d.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <Page title={`Order #${o.id} · Table ${o.table_number}`} actions={<>
      <Badge tone={o.status}>{o.status}</Badge>
      <button onClick={() => window.print()}>Print bill</button>
      <Link className="button" to="/floor">Back to floor</Link>
    </>}>
      <div className="order-layout">
        {unpaid && (
          <section aria-label="Add dishes" className="no-print">
            <input type="search" placeholder="Search dishes" aria-label="Search dishes" value={search}
              onChange={(e) => setSearch(e.target.value)} />
            {!menu.data ? <Loading error={menu.error} retry={menu.reload} /> : dishes.length === 0 ? <Empty>No matching dishes.</Empty> : (
              <ul className="grid dishes">
                {dishes.map((d) => (
                  <li key={d.id}>
                    <button className="card dish" disabled={d.sold_out} onClick={() => setAdding(d)}>
                      <span>{d.name}</span>
                      <span className="muted">{d.sold_out ? "Sold out" : money(d.price)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="card ticket" aria-label="Bill">
          {o.items.length === 0 && <Empty>No items yet. Pick dishes to add them.</Empty>}
          <ul className="plain">
            {o.items.map((i) => (
              <li key={i.id} className={i.status === "void" ? "voided" : ""}>
                <div className="split">
                  <strong>{i.quantity} × {i.name}</strong>
                  <span>{money(Number(i.unit_price) * i.quantity)}</span>
                </div>
                {i.modifiers && <div className="muted">{i.modifiers}</div>}
                {i.note && <div className="muted">“{i.note}”</div>}
                {i.allergy && <div className="allergy">Allergy: {i.allergy}</div>}
                <div className="row no-print">
                  <Badge tone={i.status}>{i.status === "draft" ? "not sent" : i.status}</Badge>
                  {i.paid_by && <Badge tone="paid">paid</Badge>}
                  {open && i.status === "ready" && (
                    <button disabled={busy} onClick={() => post("serve_item", { item: i.id }, "Marked served.")}>Mark served</button>
                  )}
                  {unpaid && i.status !== "void" && (
                    <button className="ghost danger" disabled={busy} onClick={() =>
                      i.status === "draft" ? post("void_item", { item: i.id }, "Removed.") : setVoiding(i)
                    }>{i.status === "draft" ? "Remove" : "Void"}</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <dl className="totals">
            <dt>Subtotal</dt><dd>{money(o.bill.subtotal)}</dd>
            {Number(o.bill.discount) > 0 && <><dt>Discount ({Number(o.discount_percent)}%: {o.discount_reason})</dt><dd>−{money(o.bill.discount)}</dd></>}
            <dt>Tax</dt><dd>{money(o.bill.tax)}</dd>
            <dt className="big">Total</dt><dd className="big">{money(o.bill.total)}</dd>
            {o.payments.map((p) => (
              <div className="contents" key={p.id}>
                <dt>Paid by {p.method}{Number(p.tip) > 0 && ` (+ ${money(p.tip)} tip)`}</dt><dd>{money(p.amount)}</dd>
              </div>
            ))}
            {open && <><dt>Balance due</dt><dd>{money(o.bill.balance)}</dd></>}
          </dl>
          {open && (
            <div className="row no-print">
              <button className="primary" disabled={busy || drafts === 0} onClick={() => post("send", undefined, "Sent to the kitchen.")}>
                Send to kitchen{drafts > 0 && ` (${drafts})`}
              </button>
              <button disabled={busy || drafts > 0 || Number(o.bill.balance) <= 0} onClick={() => setPaying(true)}>Take payment</button>
              {unpaid && user.role === "manager" && live.length > 0 && <button onClick={() => setDiscounting(true)}>Discount</button>}
              {unpaid && live.every((i) => i.status === "draft") && (
                <button className="ghost danger" disabled={busy} onClick={async () => {
                  if (confirm("Cancel this order?") && await post("cancel", undefined, "Order cancelled.")) navigate("/floor");
                }}>Cancel order</button>
              )}
            </div>
          )}
        </section>
      </div>

      {adding && <AddDish dish={adding} onClose={() => setAdding(null)} add={async (body) => {
        await api(`orders/${o.id}/add_item/`, "POST", body);
        toast(`${adding.name} added.`);
        await order.reload();
      }} />}
      {voiding && (
        <FormModal title={`Void ${voiding.name}`} label="Void item" success="Item voided."
          fields={[{ name: "reason", label: "Reason", required: true,
            hint: "Unstarted food returns to stock. Food already being made is logged as waste." }]}
          submit={(v) => api(`orders/${o.id}/void_item/`, "POST", { item: voiding.id, reason: v.reason })}
          onSaved={order.reload} onClose={() => setVoiding(null)} />
      )}
      {discounting && (
        <FormModal title="Apply discount" success="Discount updated."
          fields={[
            { name: "percent", label: "Percent off (0 removes it)", type: "number", min: 0, max: 100, step: "0.01", required: true, value: Number(o.discount_percent) },
            { name: "reason", label: "Reason", value: o.discount_reason },
          ]}
          submit={(v) => api(`orders/${o.id}/discount/`, "POST", v)} onSaved={order.reload} onClose={() => setDiscounting(false)} />
      )}
      {paying && <Payment order={o} onClose={() => setPaying(false)} pay={async (body) => {
        await api(`orders/${o.id}/pay/`, "POST", body);
        toast("Payment recorded.");
        await order.reload();
      }} />}
    </Page>
  );
}

function AddDish({ dish, add, onClose }: { dish: MenuItem; add: (body: unknown) => Promise<void>; onClose: () => void }) {
  const [quantity, setQuantity] = useState("1");
  const [mods, setMods] = useState<number[]>([]);
  const [note, setNote] = useState("");
  const [allergy, setAllergy] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await add({ menu_item: dish.id, quantity: Number(quantity), modifier_ids: mods, note, allergy });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal title={dish.name} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {dish.description && <p className="muted">{dish.description}</p>}
        <label><span>Quantity</span>
          <input type="number" min={1} max={Math.min(50, dish.portions_left ?? 50)} required value={quantity}
            onChange={(e) => setQuantity(e.target.value)} />
          {dish.portions_left !== null && <small>{dish.portions_left} portions in stock</small>}
        </label>
        {dish.modifiers.length > 0 && (
          <fieldset>
            <legend>Modifiers</legend>
            {dish.modifiers.map((m) => (
              <label key={m.id} className="check">
                <input type="checkbox" checked={mods.includes(m.id!)}
                  onChange={(e) => setMods(e.target.checked ? [...mods, m.id!] : mods.filter((x) => x !== m.id))} />
                {m.name}{Number(m.price_delta) > 0 && ` (+${money(m.price_delta)})`}
              </label>
            ))}
          </fieldset>
        )}
        <label><span>Kitchen note</span><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></label>
        <label><span>Allergy alert</span><input value={allergy} maxLength={200} placeholder="e.g. peanuts" onChange={(e) => setAllergy(e.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "Adding…" : "Add to order"}</button>
      </form>
    </Modal>
  );
}

function Payment({ order, pay, onClose }: { order: Order; pay: (body: unknown) => Promise<void>; onClose: () => void }) {
  const [mode, setMode] = useState<"full" | "even" | "items">("full");
  const [ways, setWays] = useState("2");
  const [picked, setPicked] = useState<number[]>([]);
  const [tip, setTip] = useState("0");
  const [method, setMethod] = useState("card");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const balance = Number(order.bill.balance);
  const unpaid = order.items.filter((i) => i.status !== "void" && !i.paid_by);
  const share = Math.min(balance, Math.ceil((balance / Math.max(1, Number(ways))) * 100) / 100);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const extra = mode === "items" ? { item_ids: picked } : { amount: (mode === "even" ? share : balance).toFixed(2) };
    try {
      await pay({ ...extra, tip: tip || "0", method });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Take payment · ${money(balance)} due`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="muted">Payments are simulated. No card details are collected.</p>
        <fieldset className="row">
          <legend>Split</legend>
          {([["full", "Pay all"], ["even", "Split evenly"], ["items", "By item"]] as const).map(([value, label]) => (
            <label key={value} className="check">
              <input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} />{label}
            </label>
          ))}
        </fieldset>
        {mode === "even" && (
          <label><span>People still paying</span>
            <input type="number" min={1} max={30} required value={ways} onChange={(e) => setWays(e.target.value)} />
            <small>This payment: {money(share)}. Lower the number by one after each payment.</small>
          </label>
        )}
        {mode === "items" && (
          <fieldset>
            <legend>Items this person is paying for</legend>
            {unpaid.map((i) => (
              <label key={i.id} className="check">
                <input type="checkbox" checked={picked.includes(i.id)}
                  onChange={(e) => setPicked(e.target.checked ? [...picked, i.id] : picked.filter((x) => x !== i.id))} />
                {i.quantity} × {i.name} ({money(Number(i.unit_price) * i.quantity)})
              </label>
            ))}
            <small>Tax and any discount are shared in proportion.</small>
          </fieldset>
        )}
        <label><span>Tip</span><input type="number" min={0} step="0.01" value={tip} onChange={(e) => setTip(e.target.value)} /></label>
        <label><span>Method</span>
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="card">Card (simulated)</option><option value="cash">Cash</option>
          </select>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || (mode === "items" && picked.length === 0)}>Record payment</button>
      </form>
    </Modal>
  );
}
