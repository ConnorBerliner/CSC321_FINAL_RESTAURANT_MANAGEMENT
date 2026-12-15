import { useState } from "react";
import type { Dashboard as Data } from "../types";
import { day, Empty, Loading, money, Page, useData, ymd } from "../ui";

export default function Dashboard() {
  const [from, setFrom] = useState(() => ymd(new Date(Date.now() - 6 * 86400000)));
  const [to, setTo] = useState(() => ymd());
  const { data, error, reload } = useData<Data>(`dashboard/?from=${from}&to=${to}`);

  function downloadCsv() {
    const rows = ["date,revenue", ...data!.daily.map((d) => `${d.date},${d.revenue}`)];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" }));
    link.download = `sales-${from}-to-${to}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  const peak = Math.max(1, ...(data?.daily.map((d) => Number(d.revenue)) ?? []));
  const top = Math.max(1, ...(data?.best_sellers.map((b) => b.count) ?? []));

  return (
    <Page title="Sales dashboard" actions={<button disabled={!data} onClick={downloadCsv}>Export CSV</button>}>
      <div className="row filters">
        <label className="inline">From<input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="inline">To<input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
      </div>
      {!data ? <Loading error={error} retry={reload} /> : <>
        <ul className="grid stats">
          {[
            ["Revenue", money(data.revenue), "after discounts, before tax"],
            ["Paid orders", String(data.orders), `average ${money(data.average_check)}`],
            ["Tips", money(data.tips), "for staff"],
            ["Food cost", money(data.food_cost), data.food_cost_percent ? `${data.food_cost_percent}% of revenue` : "no sales yet"],
            ["Waste", money(data.waste_cost), "logged spoilage and returns"],
          ].map(([label, value, hint]) => (
            <li key={label} className="card">
              <span className="muted">{label}</span><span className="stat">{value}</span><span className="muted">{hint}</span>
            </li>
          ))}
        </ul>
        {data.orders === 0 && <Empty>No paid orders in this date range.</Empty>}
        <div className="chart-grid">
          <section className="card">
            <h2>Revenue by day</h2>
            <ul className="bars">
              {data.daily.map((d) => (
                <li key={d.date}>
                  <span>{day(d.date)}</span>
                  <span className="track" aria-hidden="true"><i style={{ width: `${(Number(d.revenue) / peak) * 100}%` }} /></span>
                  <strong>{money(d.revenue)}</strong>
                </li>
              ))}
            </ul>
          </section>
          <section className="card">
            <h2>Best sellers</h2>
            {data.best_sellers.length === 0 ? <Empty>Nothing sold yet.</Empty> : (
              <ul className="bars">
                {data.best_sellers.map((b) => (
                  <li key={b.name}>
                    <span>{b.name}</span>
                    <span className="track" aria-hidden="true"><i style={{ width: `${(b.count / top) * 100}%` }} /></span>
                    <strong>{b.count} sold</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </>}
    </Page>
  );
}
