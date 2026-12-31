/**
 * Daily best selling products & supplier analysis for the web login (owner, 30 Dec 2026) --
 * the PC's core/top_selling_report.py, read from the server's books of one store.
 *
 * A product is (medicine name, pack): every batch row of the same name and pack counts
 * together. Sold quantity is in bill units (tablets for strip-counted medicines, with the
 * strips beside it); the period's sales returns come off the quantity and the amount; drafts
 * and deleted bills are never sales. The supplier of a product is the one it was last bought
 * from, and its supplier-wise lines come from every purchase bill the store ever entered,
 * newest first; a product never on a purchase bill names the supplier of its opening stock.
 * Nothing is written.
 */
import { query } from '../db/pool.js';
import { AppError } from '../utils/http.js';
import { isStripCountType, parseTabletsPerStripe } from '../utils/saleProfit.js';
import { todayIst } from './webStore.js';

const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-12-30" -> "30 Dec 2026"; anything else as it is. */
export function showDay(iso) {
  const s = String(iso || '').slice(0, 10);
  if (!ISO.test(s)) return s;
  return `${s.slice(8, 10)} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
}

function isoDate(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
function parseIso(s) {
  const t = String(s || '').slice(0, 10);
  if (!ISO.test(t)) throw new AppError(400, `Bad date: ${s}`);
  const d = new Date(`${t}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || isoDate(d) !== t) throw new AppError(400, `Bad date: ${s}`);
  return d;
}
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

/**
 * (from, to, label) of a period -- the PC's period_bounds.
 *   day:   an ISO date (today when blank)
 *   week:  any ISO date of the week, Monday to Sunday
 *   month: 'YYYY-MM' (this month when blank)
 *   year:  the financial year, April to March: '2026', '2026-27' or any ISO day of it
 *   range: 'from..to'
 */
export function periodBounds(kind, value, today = todayIst()) {
  const k = String(kind || 'day').trim().toLowerCase();
  const v = String(value || '').trim();
  const now = parseIso(today);
  if (k === 'day') {
    const d = v ? parseIso(v) : now;
    return { from: isoDate(d), to: isoDate(d), label: showDay(isoDate(d)) };
  }
  if (k === 'week') {
    const d = v ? parseIso(v) : now;
    const start = addDays(d, -((d.getUTCDay() + 6) % 7));
    const end = addDays(start, 6);
    return { from: isoDate(start), to: isoDate(end), label: `${showDay(isoDate(start))} - ${showDay(isoDate(end))}` };
  }
  if (k === 'month') {
    const m = /^(\d{4})-(\d{2})$/.exec(v);
    const y = m ? Number(m[1]) : now.getUTCFullYear();
    const mo = m ? Number(m[2]) : now.getUTCMonth() + 1;
    if (mo < 1 || mo > 12) throw new AppError(400, `Bad month: ${v}`);
    const start = new Date(Date.UTC(y, mo - 1, 1));
    const end = new Date(Date.UTC(y, mo, 0));
    return { from: isoDate(start), to: isoDate(end), label: `${MONTHS[mo - 1]} ${y}` };
  }
  if (k === 'year') {
    const m = /^(\d{4})(?:-\d{2})?$/.exec(v);
    let y;
    if (m) y = Number(m[1]);
    else {
      const d = v ? parseIso(v) : now;
      y = d.getUTCMonth() + 1 >= 4 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
    }
    return { from: `${y}-04-01`, to: `${y + 1}-03-31`, label: `FY ${y}-${String(y + 1).slice(2)}` };
  }
  if (k === 'range') {
    const [a, b] = v.split('..');
    if (!a || !b) throw new AppError(400, 'Give both dates of the range (YYYY-MM-DD..YYYY-MM-DD).');
    const from = isoDate(parseIso(a));
    const to = isoDate(parseIso(b));
    if (to < from) throw new AppError(400, "The 'to' date is before the 'from' date.");
    return { from, to, label: `${showDay(from)} - ${showDay(to)}` };
  }
  throw new AppError(400, `Unknown period: ${kind}`);
}

/** "120 tab = 12 strips" for strip-counted medicines, the plain number otherwise. */
export function qtyText(qty, type, unit) {
  const q = Number(qty) || 0;
  const n = q % 1 === 0 ? String(q) : String(r2(q));
  if (!isStripCountType(type, unit)) return n;
  const per = parseTabletsPerStripe(unit);
  if (!(per > 1)) return n;
  const strips = q / per;
  const st = strips % 1 === 0 ? String(strips) : strips.toFixed(2);
  return `${n} tab = ${st} strip${strips === 1 ? '' : 's'}`;
}

/** The product key the PC uses: the name in capitals with one space between words, and the pack. */
export const KEY_SQL = (col) => `regexp_replace(upper(btrim(${col})), '\\s+', ' ', 'g')`;

/**
 * The ranking from the grouped rows -- pure, so the tests need no database.
 *   products: [{ key_name, pack, name, type, qty, sales, bills }]
 *   returns:  [{ key_name, pack, qty, amount }]
 */
export function rank(products, returns, { order = 'qty', limit = 0 } = {}) {
  const back = new Map();
  for (const r of returns || []) back.set(`${r.key_name}\u0000${r.pack}`, r);
  const rows = [];
  for (const p of products || []) {
    const ret = back.get(`${p.key_name}\u0000${p.pack}`);
    const qty = r2(Number(p.qty || 0) - Number(ret?.qty || 0));
    const sales = r2(Number(p.sales || 0) - Number(ret?.amount || 0));
    if (qty <= 0 && sales <= 0) continue;
    rows.push({
      key_name: p.key_name, pack: p.pack || '', name: p.name, type: p.type || '',
      qty, qty_text: qtyText(qty, p.type, p.pack), returned_qty: r2(Number(ret?.qty || 0)),
      bills: Number(p.bills || 0), sales,
    });
  }
  const bySales = String(order || 'qty') === 'sales';
  rows.sort((a, b) => (bySales ? b.sales - a.sales : b.qty - a.qty) || (bySales ? b.qty - a.qty : b.sales - a.sales) || a.name.localeCompare(b.name));
  const totalSales = rows.reduce((s, r) => s + r.sales, 0);
  const totalQty = rows.reduce((s, r) => s + r.qty, 0);
  rows.forEach((r, i) => {
    r.rank = i + 1;
    r.share_pct = bySales
      ? (totalSales > 0 ? r2((100 * r.sales) / totalSales) : 0)
      : (totalQty > 0 ? r2((100 * r.qty) / totalQty) : 0);
  });
  const n = Number(limit) || 0;
  return { all: rows, top: n > 0 ? rows.slice(0, n) : rows, totalQty: r2(totalQty), totalSales: r2(totalSales) };
}

/**
 * Supplier-wise lines of a product from its purchase lines, newest first:
 *   lines: [{ key_name, pack, supplier, qty, free_qty, rate, purchase_date, bill_no }]
 * -> Map(key -> [{ supplier, purchases, qty, free_qty, last_rate, min_rate, max_rate, last_date, last_bill }])
 */
export function supplierTrail(lines) {
  const out = new Map();
  for (const l of lines || []) {
    const key = `${l.key_name}\u0000${l.pack || ''}`;
    if (!out.has(key)) out.set(key, new Map());
    const per = out.get(key);
    const sup = String(l.supplier || '').trim() || 'Unknown supplier';
    const rate = Number(l.rate || 0);
    const day = String(l.purchase_date || '').slice(0, 10);
    let s = per.get(sup);
    if (!s) {
      s = { supplier: sup, purchases: 0, qty: 0, free_qty: 0, last_rate: rate, min_rate: rate, max_rate: rate, last_date: day, last_bill: String(l.bill_no || ''), opening_stock: false };
      per.set(sup, s);
    }
    s.purchases += 1;
    s.qty = r2(s.qty + Number(l.qty || 0));
    s.free_qty = r2(s.free_qty + Number(l.free_qty || 0));
    if (rate > 0) {
      s.min_rate = s.min_rate > 0 ? Math.min(s.min_rate, rate) : rate;
      s.max_rate = Math.max(s.max_rate, rate);
    }
  }
  const trail = new Map();
  for (const [key, per] of out) {
    trail.set(key, [...per.values()].sort((a, b) => (b.last_date > a.last_date ? 1 : b.last_date < a.last_date ? -1 : 0)));
  }
  return trail;
}

/**
 * GET /web/reports/top-selling?period=day|week|month|year|range&value=…  (or from=&to=)
 *     &limit=25&order=qty|sales
 */
export async function topSelling(storePk, q = {}) {
  const { from, to, label } = q.period
    ? periodBounds(q.period, q.value)
    : (() => {
      const f = isoDate(parseIso(q.from || todayIst()));
      const t = isoDate(parseIso(q.to || f));
      if (t < f) throw new AppError(400, "The 'to' date is before the 'from' date.");
      return { from: f, to: t, label: f === t ? showDay(f) : `${showDay(f)} - ${showDay(t)}` };
    })();
  const order = String(q.order || 'qty') === 'sales' ? 'sales' : 'qty';
  const limit = Math.max(0, Math.min(1000, Number(q.limit) || 0));
  const KEY = KEY_SQL('si.name');
  const MKEY = KEY_SQL('m.name');

  const [grouped, returned, days] = await Promise.all([
    query(
      `SELECT ${KEY} AS key_name, COALESCE(m.unit,'') AS pack, MIN(si.name) AS name,
              MIN(COALESCE(NULLIF(si.type,''), m.type, '')) AS type,
              SUM(si.qty)::float AS qty, SUM(si.amount)::float AS sales, COUNT(DISTINCT s.id)::int AS bills
         FROM sales s JOIN sales_items si ON si.sale_id=s.id
         LEFT JOIN medicines m ON m.store_pk=si.store_pk AND m.local_id=si.medicine_id
        WHERE s.store_pk=$1 AND NOT s.deleted AND NOT s.is_autosave AND s.bill_date BETWEEN $2 AND $3
        GROUP BY 1, 2`,
      [storePk, from, to],
    ),
    query(
      `SELECT ${KEY_SQL('sri.name')} AS key_name, COALESCE(m.unit,'') AS pack,
              SUM(sri.qty)::float AS qty, SUM(sri.amount)::float AS amount
         FROM sales_returns r JOIN sales_return_items sri ON sri.return_id=r.id
         LEFT JOIN medicines m ON m.store_pk=sri.store_pk AND m.local_id=sri.medicine_id
        WHERE r.store_pk=$1 AND NOT r.deleted AND r.return_date BETWEEN $2 AND $3
        GROUP BY 1, 2`,
      [storePk, from, to],
    ),
    query(
      `WITH l AS (
         SELECT s.id AS sale_id, s.bill_date::text AS day, ${KEY} AS key_name, COALESCE(m.unit,'') AS pack,
                MIN(si.name) AS name, MIN(COALESCE(NULLIF(si.type,''), m.type, '')) AS type,
                SUM(si.qty)::float AS qty, SUM(si.amount)::float AS sales
           FROM sales s JOIN sales_items si ON si.sale_id=s.id
           LEFT JOIN medicines m ON m.store_pk=si.store_pk AND m.local_id=si.medicine_id
          WHERE s.store_pk=$1 AND NOT s.deleted AND NOT s.is_autosave AND s.bill_date BETWEEN $2 AND $3
          GROUP BY s.id, s.bill_date, 3, 4),
       d AS (SELECT day, COUNT(DISTINCT sale_id)::int AS bills, SUM(qty)::float AS qty, SUM(sales)::float AS sales FROM l GROUP BY day),
       p AS (SELECT day, name, pack, type, SUM(qty)::float AS qty, SUM(sales)::float AS sales,
                    ROW_NUMBER() OVER (PARTITION BY day ORDER BY SUM(qty) DESC, SUM(sales) DESC) AS rn
               FROM l GROUP BY day, key_name, name, pack, type)
       SELECT d.day, d.bills, d.qty, d.sales, p.name AS top_name, p.pack AS top_pack, p.type AS top_type,
              p.qty AS top_qty, p.sales AS top_sales
         FROM d LEFT JOIN p ON p.day=d.day AND p.rn=1
        ORDER BY d.day`,
      [storePk, from, to],
    ),
  ]);

  const ranked = rank(grouped.rows, returned.rows, { order, limit });
  const top = ranked.top;

  // supplier-wise lines of the listed products, from every purchase bill of the store
  let trail = new Map();
  const opening = new Map();
  if (top.length) {
    const names = [...new Set(top.map((p) => p.key_name))];
    const [lines, meds] = await Promise.all([
      query(
        `SELECT ${MKEY} AS key_name, COALESCE(m.unit,'') AS pack,
                COALESCE(NULLIF(BTRIM(p.supplier_name),''), sup.name, '') AS supplier,
                pi.qty::float AS qty, pi.free_qty::float AS free_qty, pi.rate::float AS rate,
                p.purchase_date::text AS purchase_date, COALESCE(NULLIF(p.bill_number,''), p.purchase_no, '') AS bill_no
           FROM purchases p JOIN purchase_items pi ON pi.purchase_id=p.id
           JOIN medicines m ON m.store_pk=pi.store_pk AND m.local_id=pi.medicine_id
           LEFT JOIN suppliers sup ON sup.store_pk=p.store_pk AND sup.local_id=p.supplier_id
          WHERE p.store_pk=$1 AND NOT p.deleted AND NOT p.is_autosave AND ${MKEY} = ANY($2)
          ORDER BY p.purchase_date DESC, p.id DESC`,
        [storePk, names],
      ),
      query(
        `SELECT ${MKEY} AS key_name, COALESCE(m.unit,'') AS pack, MAX(NULLIF(BTRIM(m.supplier_name),'')) AS supplier_name
           FROM medicines m WHERE m.store_pk=$1 AND NOT m.deleted AND ${MKEY} = ANY($2) GROUP BY 1, 2`,
        [storePk, names],
      ),
    ]);
    trail = supplierTrail(lines.rows);
    for (const m of meds.rows) if (m.supplier_name) opening.set(`${m.key_name}\u0000${m.pack}`, m.supplier_name);
  }

  const products = top.map((p) => {
    const key = `${p.key_name}\u0000${p.pack}`;
    let sups = trail.get(key) || [];
    if (!sups.length && opening.get(key)) {
      sups = [{ supplier: opening.get(key), purchases: 0, qty: 0, free_qty: 0, last_rate: 0, min_rate: 0, max_rate: 0, last_date: '', last_bill: '', opening_stock: true }];
    }
    const rates = sups.map((s) => s.last_rate).filter((x) => x > 0);
    return {
      rank: p.rank, name: p.name, pack: p.pack, type: p.type, qty: p.qty, qty_text: p.qty_text,
      returned_qty: p.returned_qty, bills: p.bills, sales: p.sales, share_pct: p.share_pct,
      supplier: sups[0]?.supplier || '', suppliers_n: sups.length, suppliers: sups,
      rate_low: rates.length ? Math.min(...rates) : 0, rate_high: rates.length ? Math.max(...rates) : 0,
    };
  });

  const byDay = days.rows.map((d) => ({
    date: String(d.day).slice(0, 10), day: showDay(String(d.day).slice(0, 10)),
    bills: d.bills, qty: r2(d.qty), sales: r2(d.sales),
    top_name: d.top_name || '', top_pack: d.top_pack || '', top_qty: r2(d.top_qty),
    top_qty_text: qtyText(d.top_qty, d.top_type, d.top_pack), top_sales: r2(d.top_sales),
  }));
  const bills = new Set();
  return {
    ok: true, from, to, label, order, limit,
    totals: {
      products: ranked.all.length,
      bills: byDay.reduce((s, d) => s + d.bills, 0),
      qty: ranked.totalQty, sales: ranked.totalSales, days_with_sales: byDay.length,
    },
    products, by_day: byDay,
  };
}
