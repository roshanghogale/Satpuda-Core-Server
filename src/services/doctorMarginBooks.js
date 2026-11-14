/**
 * The books the PC's Doctor reports (core/doctor_margin_saved.py) read, for an Online store
 * (owner, 4 Nov 2026: on an Online PC the Doctor reports screen had no bills, no medicines and
 * no doctors -- every Doctor Margin mode on the PC reads the PC's own SQLite, and an Online
 * store's bills are here). The PC puts these rows in a SQLite of its own and runs the very same
 * report over them, so an Online PC and an Offline PC give the same figures.
 *
 * Ids are the PC's ids (local_id): sales, medicines, customers. Read only.
 *
 *   books(storePk, {from, to})  the doctor bills of the period (live, not drafts, a doctor
 *                               named), their lines, their returns, the medicine rows of those
 *                               lines and every live purchase line of those medicines.
 *   options(storePk)            the New report box's lists: doctors, medicine types, medicine
 *                               names with their type (the PC's report_options).
 */
import { query } from '../db/pool.js';
import { AppError } from '../utils/http.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A year and a little: the longest quick pick is one year back from today. */
const MAX_DAYS = 400;

function day(label, v) {
  const s = String(v || '').slice(0, 10);
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))
    || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) {
    throw new AppError(400, `${label} date is not a date (YYYY-MM-DD).`);
  }
  return s;
}

export function period(q = {}) {
  const from = day('From', q.from);
  const to = day('To', q.to);
  if (from > to) throw new AppError(400, 'From date is after To date.');
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
  if (days > MAX_DAYS) throw new AppError(400, `Choose ${MAX_DAYS} days or fewer.`);
  return { from, to };
}

const normName = (v) => String(v ?? '').split(/\s+/).filter(Boolean).join(' ').toUpperCase();

export async function books(storePk, q = {}) {
  const { from, to } = period(q);
  const { rows: bills } = await query(
    `SELECT id, local_id, COALESCE(bill_no,'') AS bill_no, bill_date::text AS bill_date,
            COALESCE(customer_name,'') AS customer_name, customer_id, COALESCE(doctor_name,'') AS doctor_name,
            COALESCE(total_amount,0)::float AS total_amount
       FROM sales
      WHERE store_pk=$1 AND NOT deleted AND NOT COALESCE(is_autosave,false)
        AND bill_date BETWEEN $2 AND $3 AND BTRIM(COALESCE(doctor_name,''))<>''`,
    [storePk, from, to],
  );
  const out = { from, to, sales: [], sales_items: [], returns: [], medicines: [], purchase_items: [], customers: [] };
  if (!bills.length) return out;
  const localOf = new Map(bills.map((b) => [Number(b.id), Number(b.local_id)]));
  out.sales = bills.map((b) => ({
    id: Number(b.local_id), bill_no: b.bill_no, bill_date: String(b.bill_date).slice(0, 10),
    customer_name: b.customer_name, customer_id: b.customer_id == null ? null : Number(b.customer_id),
    doctor_name: b.doctor_name, total_amount: b.total_amount,
  }));
  const pks = [...localOf.keys()];
  const lids = [...localOf.values()];
  const custIds = [...new Set(bills.filter((b) => !String(b.customer_name).trim() && b.customer_id != null)
    .map((b) => Number(b.customer_id)))];
  const [{ rows: items }, { rows: rets }, { rows: custs }] = await Promise.all([
    query(
      `SELECT id, sale_id, COALESCE(medicine_id,0) AS medicine_id, COALESCE(qty,0)::float AS qty,
              COALESCE(cost_price,0)::float AS cost_price, COALESCE(rate,0)::float AS rate,
              COALESCE(amount,0)::float AS amount, COALESCE(item_discount,0)::float AS item_discount
         FROM sales_items WHERE store_pk=$1 AND sale_id = ANY($2::bigint[]) ORDER BY sale_id, id`,
      [storePk, pks],
    ),
    query(
      `SELECT sr.sale_id, COALESCE(sri.medicine_id,0) AS medicine_id, COALESCE(sri.qty,0)::float AS qty
         FROM sales_returns sr JOIN sales_return_items sri ON sri.return_id = sr.id
        WHERE sr.store_pk=$1 AND NOT sr.deleted AND sr.sale_id = ANY($2::bigint[])`,
      [storePk, lids],
    ),
    custIds.length
      ? query(`SELECT local_id, COALESCE(name,'') AS name FROM customers WHERE store_pk=$1 AND local_id = ANY($2::bigint[])`,
        [storePk, custIds])
      : Promise.resolve({ rows: [] }),
  ]);
  out.sales_items = items.map((i) => ({
    id: Number(i.id), sale_id: localOf.get(Number(i.sale_id)), medicine_id: Number(i.medicine_id), qty: i.qty,
    cost_price: i.cost_price, rate: i.rate, amount: i.amount, item_discount: i.item_discount,
  }));
  out.returns = rets.map((r) => ({ sale_id: Number(r.sale_id), medicine_id: Number(r.medicine_id), qty: r.qty }));
  out.customers = custs.map((c) => ({ id: Number(c.local_id), name: c.name }));
  const mids = [...new Set(out.sales_items.map((i) => i.medicine_id).filter((v) => v > 0))];
  if (!mids.length) return out;
  const [{ rows: meds }, { rows: plines }] = await Promise.all([
    // Every row of these ids, deleted ones too: the PC reads a bill line's medicine the same way.
    query(
      `SELECT local_id, COALESCE(name,'') AS name, COALESCE(type,'') AS type, COALESCE(batch_no,'') AS batch_no,
              COALESCE(unit,'1') AS unit, COALESCE(mrp,0)::float AS mrp, COALESCE(rate,0)::float AS rate, deleted
         FROM medicines WHERE store_pk=$1 AND local_id = ANY($2::bigint[])`,
      [storePk, mids],
    ),
    query(
      `SELECT pi.id, pi.medicine_id, COALESCE(pi.qty,0)::float AS qty, COALESCE(pi.free_qty,0)::float AS free_qty,
              COALESCE(pi.rate,0)::float AS rate, COALESCE(pi.type,'') AS type
         FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
        WHERE p.store_pk=$1 AND pi.store_pk=$1 AND NOT p.deleted AND NOT COALESCE(p.is_autosave,false)
          AND pi.medicine_id = ANY($2::bigint[])
        ORDER BY pi.id`,
      [storePk, mids],
    ),
  ]);
  out.medicines = meds.map((m) => ({
    id: Number(m.local_id), name: m.name, type: m.type, batch_no: m.batch_no, unit: m.unit, mrp: m.mrp,
    rate: m.rate, deleted: Boolean(m.deleted),
  }));
  out.purchase_items = plines.map((p) => ({
    id: Number(p.id), medicine_id: Number(p.medicine_id), qty: p.qty, free_qty: p.free_qty, rate: p.rate, type: p.type,
  }));
  return out;
}

export async function options(storePk) {
  const [{ rows: docs }, { rows: billDocs }, { rows: types }, { rows: meds }] = await Promise.all([
    query(`SELECT DISTINCT BTRIM(name) AS n FROM doctors WHERE store_pk=$1 AND NOT deleted AND BTRIM(COALESCE(name,''))<>''`,
      [storePk]),
    query(
      `SELECT DISTINCT BTRIM(doctor_name) AS n FROM sales
        WHERE store_pk=$1 AND NOT deleted AND NOT COALESCE(is_autosave,false) AND BTRIM(COALESCE(doctor_name,''))<>''`,
      [storePk],
    ),
    query(`SELECT DISTINCT BTRIM(type) AS t FROM medicines WHERE store_pk=$1 AND NOT deleted AND BTRIM(COALESCE(type,''))<>''`,
      [storePk]),
    query(
      `SELECT BTRIM(name) AS n, BTRIM(COALESCE(type,'')) AS t FROM medicines
        WHERE store_pk=$1 AND NOT deleted AND BTRIM(COALESCE(name,''))<>'' ORDER BY local_id`,
      [storePk],
    ),
  ]);
  const doctors = [...new Set([...docs, ...billDocs].map((r) => r.n).filter(Boolean))];
  const seenType = new Set();
  const typeList = [];
  for (const { t } of types) {
    if (t && !seenType.has(t.toLowerCase())) {
      seenType.add(t.toLowerCase());
      typeList.push(t);
    }
  }
  const medicines = new Map();
  for (const { n, t } of meds) {
    const key = normName(n);
    if (key && !medicines.has(key)) medicines.set(key, t || '');
  }
  return {
    doctors,
    types: typeList,
    medicines: [...medicines.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([name, type]) => ({ name, type })),
  };
}
