import { useEffect, useMemo, useState } from 'react';
import { api, money, qs, todayIso } from '../api.js';
import { printNow } from './common.jsx';

/**
 * Daily best selling products & supplier analysis (owner, 30 Dec 2026) -- the PC's Top Selling
 * on the web: a day, week, month, financial year or date range, ranked by quantity or sales
 * value, each product with its bills, total sales, share and the supplier it was last bought
 * from; a product opens its supplier-wise lines (purchase bills, packs, free, last / lowest /
 * highest rate, last purchase). Day-wise totals when the period has more than one day.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const monthOf = (iso) => iso.slice(0, 7);
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const fyOf = (iso) => { const d = new Date(`${iso}T00:00:00`); return d.getMonth() + 1 >= 4 ? d.getFullYear() : d.getFullYear() - 1; };
const showDay = (iso) => (iso && iso.length >= 10 ? `${iso.slice(8, 10)} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : iso || '');

export default function TopSelling({ me }) {
  const [period, setPeriod] = useState('day');
  const [day, setDay] = useState(todayIso());
  const [week, setWeek] = useState(todayIso());
  const [month, setMonth] = useState(monthOf(todayIso()));
  const [fy, setFy] = useState(fyOf(todayIso()));
  const [from, setFrom] = useState(addDays(todayIso(), -6));
  const [to, setTo] = useState(todayIso());
  const [order, setOrder] = useState('qty');
  const [limit, setLimit] = useState(25);
  const [search, setSearch] = useState('');
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState({});

  const value = period === 'day' ? day : period === 'week' ? week : period === 'month' ? month : period === 'year' ? String(fy) : `${from}..${to}`;
  useEffect(() => {
    if (period === 'range' && (!from || !to)) return;
    let live = true;
    setLoading(true);
    api(`/reports/top-selling${qs({ period, value, limit, order })}`)
      .then((x) => { if (live) { setR(x); setError(''); setOpen({}); } })
      .catch((e) => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [period, value, limit, order]);

  function step(n) {
    if (period === 'day') setDay((d) => addDays(d, n));
    else if (period === 'week') setWeek((d) => addDays(d, 7 * n));
    else if (period === 'month') setMonth((m) => addMonths(m, n));
    else if (period === 'year') setFy((y) => y + n);
    else {
      const len = Math.round((new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000) + 1;
      setFrom((f) => addDays(f, len * n)); setTo((t) => addDays(t, len * n));
    }
  }
  function goToday() {
    const t = todayIso();
    setDay(t); setWeek(t); setMonth(monthOf(t)); setFy(fyOf(t)); setFrom(addDays(t, -6)); setTo(t);
  }

  const products = useMemo(() => {
    const list = r?.products || [];
    const s = search.trim().toLowerCase();
    if (!s) return list;
    return list.filter((p) => `${p.name} ${p.pack} ${p.supplier} ${(p.suppliers || []).map((x) => x.supplier).join(' ')}`.toLowerCase().includes(s));
  }, [r, search]);
  const maxShare = useMemo(() => Math.max(0, ...(r?.products || []).map((p) => Number(p.share_pct) || 0)), [r]);
  const multi = (r?.products || []).filter((p) => p.suppliers_n > 1).length;
  const fyChoices = Array.from({ length: 7 }, (_, i) => fyOf(todayIso()) - i);
  const heading = !r ? '' : period === 'year' ? `${r.label} (Apr ${fy} - Mar ${fy + 1})` : period === 'week' ? `Week ${r.label}` : r.label;

  return (
    <div className="tsw">
      <div className="card row wrap no-print tsw-bar">
        <label>Period
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="day">Day</option><option value="week">Week</option><option value="month">Month</option>
            <option value="year">Year (Apr - Mar)</option><option value="range">Date range</option>
          </select>
        </label>
        {period === 'day' && <label>Date<input type="date" value={day} max={todayIso()} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>}
        {period === 'week' && <label>Any day of the week<input type="date" value={week} onChange={(e) => e.target.value && setWeek(e.target.value)} /></label>}
        {period === 'month' && <label>Month<input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>}
        {period === 'year' && <label>Financial year
          <select value={fy} onChange={(e) => setFy(Number(e.target.value))}>{fyChoices.map((y) => <option key={y} value={y}>{y}-{String(y + 1).slice(2)}</option>)}</select>
        </label>}
        {period === 'range' && <>
          <label>From<input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label>To<input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        </>}
        <div className="seg" role="group" aria-label="Previous / next period">
          <button type="button" onClick={() => step(-1)} title="Previous">◀</button>
          <button type="button" onClick={() => step(1)} title="Next">▶</button>
          <button type="button" onClick={goToday}>Today</button>
        </div>
        <label>Rank by
          <select value={order} onChange={(e) => setOrder(e.target.value)}><option value="qty">Quantity sold</option><option value="sales">Sales value</option></select>
        </label>
        <label>Show
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            <option value={10}>Top 10</option><option value={25}>Top 25</option><option value={50}>Top 50</option><option value={100}>Top 100</option><option value={0}>All products</option>
          </select>
        </label>
        <label>Search<input value={search} placeholder="Medicine, pack, supplier…" onChange={(e) => setSearch(e.target.value)} /></label>
        <button className="btn" onClick={printNow}>Print</button>
      </div>
      {error && <div className="error">{error}</div>}
      {r && <>
        <div className="card">
          <h2>Top Selling · {me.profile?.name || me.store_name} · {heading}</h2>
          <div className="tiles">
            <div><span>Products</span><b>{r.totals.products}</b></div>
            <div><span>Bills</span><b>{r.totals.bills}</b></div>
            <div><span>Units sold</span><b>{r.totals.qty}</b></div>
            <div><span>Total sales</span><b>₹ {money(r.totals.sales)}</b></div>
            <div><span>From 2+ suppliers</span><b>{multi}</b></div>
          </div>
          <p className="muted small no-print">
            Sold quantity is in bill units (tablets for strip-counted medicines, strips beside it); the period's sales returns are
            taken off; drafts and deleted bills are left out. Supplier = last bought from. Click a product for its supplier-wise lines.
          </p>
        </div>
        <div className="card">
          <table className="grid compact tsw-table">
            <thead><tr><th>#</th><th>Medicine</th><th>Pack</th><th>Type</th><th className="r">Sold qty</th><th className="r">Bills</th><th className="r">Total sales</th><th>Share</th><th>Supplier (last bought from)</th><th className="r">Suppliers</th></tr></thead>
            <tbody>
              {products.map((p) => [
                <tr key={p.rank} className={`tsw-row${open[p.rank] ? ' open' : ''}`} onClick={() => setOpen((o) => ({ ...o, [p.rank]: !o[p.rank] }))}>
                  <td><span className={`tsw-rank${p.rank <= 3 ? ` top${p.rank}` : ''}`}>{p.rank}</span></td>
                  <td><b>{p.name}</b>{p.returned_qty > 0 ? <span className="muted small"> · −{p.returned_qty} returned</span> : null}</td>
                  <td>{p.pack}</td><td>{p.type}</td>
                  <td className="r">{p.qty_text}</td><td className="r">{p.bills}</td><td className="r">{money(p.sales)}</td>
                  <td><span className="tsw-share"><i style={{ width: `${maxShare > 0 ? Math.min(100, (100 * p.share_pct) / maxShare) : 0}%` }} /></span> {p.share_pct}%</td>
                  <td>{p.supplier || <span className="muted">—</span>}</td>
                  <td className="r">{p.suppliers_n}{p.rate_high > p.rate_low && p.rate_low > 0 ? <span className="muted small"> · {money(p.rate_low)}–{money(p.rate_high)}</span> : null}</td>
                </tr>,
                open[p.rank] && (
                  <tr key={`${p.rank}s`} className="tsw-sub"><td /><td colSpan={9}>
                    <table className="grid compact">
                      <thead><tr><th>Supplier</th><th className="r">Purchase bills</th><th className="r">Packs bought</th><th className="r">Free</th><th className="r">Last rate / pack</th><th className="r">Lowest</th><th className="r">Highest</th><th>Last purchase</th><th>Bill no</th></tr></thead>
                      <tbody>
                        {p.suppliers.map((s) => {
                          const cheapest = p.suppliers.length > 1 && s.last_rate > 0 && s.last_rate === Math.min(...p.suppliers.filter((x) => x.last_rate > 0).map((x) => x.last_rate));
                          return (
                            <tr key={s.supplier} className={cheapest ? 'tsw-cheap' : ''}>
                              <td>{s.supplier}{s.opening_stock ? <span className="muted small"> · opening stock</span> : null}</td>
                              <td className="r">{s.purchases}</td><td className="r">{s.qty}</td><td className="r">{s.free_qty || ''}</td>
                              <td className="r">{s.last_rate ? money(s.last_rate) : '—'}{cheapest ? ' ✓' : ''}</td>
                              <td className="r">{s.min_rate ? money(s.min_rate) : '—'}</td><td className="r">{s.max_rate ? money(s.max_rate) : '—'}</td>
                              <td>{showDay(s.last_date)}</td><td>{s.last_bill}</td>
                            </tr>
                          );
                        })}
                        {!p.suppliers.length && <tr><td colSpan={9} className="muted">No purchase bill and no opening-stock supplier for this product.</td></tr>}
                      </tbody>
                    </table>
                  </td></tr>
                ),
              ])}
            </tbody>
          </table>
          {loading && <p className="muted">Loading…</p>}
          {!loading && !products.length && <p className="muted">{search ? 'Nothing matches the search.' : `No sales ${r.label ? `on ${r.label}` : 'in this period'}.`}</p>}
          {r.limit > 0 && r.totals.products > r.limit && <p className="muted small">Top {r.limit} of {r.totals.products} products; pick "All products" for the rest.</p>}
        </div>
        {r.by_day.length > 1 && (
          <details className="card">
            <summary><b>Day-wise totals</b> — {r.by_day.length} days with sales</summary>
            <table className="grid compact">
              <thead><tr><th>Date</th><th className="r">Bills</th><th className="r">Units sold</th><th className="r">Total sales</th><th>Top product of the day</th><th className="r">Its qty</th><th className="r">Its sales</th></tr></thead>
              <tbody>{r.by_day.map((d) => <tr key={d.date}><td>{d.day}</td><td className="r">{d.bills}</td><td className="r">{d.qty}</td><td className="r">{money(d.sales)}</td>
                <td><b>{d.top_name}</b>{d.top_pack ? <span className="muted"> ({d.top_pack})</span> : null}</td><td className="r">{d.top_qty_text}</td><td className="r">{money(d.top_sales)}</td></tr>)}</tbody>
            </table>
          </details>
        )}
      </>}
    </div>
  );
}
