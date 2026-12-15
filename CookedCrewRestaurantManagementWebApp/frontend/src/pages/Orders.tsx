import { useState } from "react";
import { Link } from "react-router-dom";
import type { Order } from "../types";
import { Badge, Empty, Loading, money, Page, time, useData } from "../ui";

export default function Orders() {
  const [status, setStatus] = useState("open");
  const { data, error, reload } = useData<Order[]>(`orders/?status=${status}`, 10000);
  return (
    <Page title="Orders">
      <div className="row" role="group" aria-label="Filter orders">
        {["open", "paid", "cancelled"].map((s) => (
          <button key={s} aria-pressed={status === s} onClick={() => setStatus(s)}>{s}</button>
        ))}
      </div>
      {!data ? <Loading error={error} retry={reload} /> : data.length === 0 ? (
        <Empty>No {status} orders.{status === "open" && <> Start one from the <Link to="/floor">floor plan</Link>.</>}</Empty>
      ) : (
        <ul className="list">
          {data.map((o) => (
            <li key={o.id} className="card split">
              <div>
                <Link to={`/orders/${o.id}`}><strong>Order #{o.id} · Table {o.table_number}</strong></Link>
                <div className="muted">
                  {new Date(o.created_at).toLocaleDateString("en-US")} {time(o.created_at)} · {o.server_name} ·{" "}
                  {o.items.filter((i) => i.status !== "void").length} lines
                </div>
              </div>
              <div className="row">
                {o.items.some((i) => i.status === "ready") && <Badge tone="ready">food ready</Badge>}
                <strong>{money(o.bill.total)}</strong>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
