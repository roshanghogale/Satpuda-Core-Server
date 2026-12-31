// Top Selling on the web (30 Dec 2026): the period arithmetic and the ranking the route
// builds from the grouped rows, with no database. The SQL itself is exercised on rehearsal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodBounds, qtyText, rank, supplierTrail, showDay } from '../src/services/webTopSelling.js';

test('period bounds: day, Monday-Sunday week, month, financial year, range', () => {
  assert.deepEqual(periodBounds('day', '2026-12-30'), { from: '2026-12-30', to: '2026-12-30', label: '30 Dec 2026' });
  assert.deepEqual(periodBounds('week', '2026-12-30').from, '2026-12-28');
  assert.deepEqual(periodBounds('week', '2026-12-30').to, '2027-01-03');
  assert.deepEqual(periodBounds('week', '2026-12-28').from, '2026-12-28');
  assert.deepEqual(periodBounds('week', '2027-01-03').from, '2026-12-28');
  assert.deepEqual(periodBounds('month', '2026-02'), { from: '2026-02-01', to: '2026-02-28', label: 'Feb 2026' });
  assert.deepEqual(periodBounds('month', '2026-12').to, '2026-12-31');
  assert.deepEqual(periodBounds('year', '2026'), { from: '2026-04-01', to: '2027-03-31', label: 'FY 2026-27' });
  assert.deepEqual(periodBounds('year', '2025-26').from, '2025-04-01');
  assert.deepEqual(periodBounds('year', '2026-02-10').from, '2025-04-01');
  assert.deepEqual(periodBounds('year', '', '2026-03-31').label, 'FY 2025-26');
  assert.deepEqual(periodBounds('year', '', '2026-04-01').label, 'FY 2026-27');
  assert.deepEqual(periodBounds('range', '2026-11-01..2026-11-15').label, '01 Nov 2026 - 15 Nov 2026');
  assert.deepEqual(periodBounds('day', '', '2026-12-30').from, '2026-12-30');
  for (const [k, v] of [['range', '2026-11-01'], ['range', '2026-11-15..2026-11-01'], ['day', 'yesterday'], ['day', '2026-02-30'], ['month', '2026-13'], ['quarter', '']]) {
    assert.throws(() => periodBounds(k, v), /Bad|Give both|before|Unknown/, `${k} ${v}`);
  }
});

test('quantity text: tablets with the strips beside them, plain numbers otherwise', () => {
  assert.equal(qtyText(120, 'Tablet', '10'), '120 tab = 12 strips');
  assert.equal(qtyText(15, 'Tablet', '15'), '15 tab = 1 strip');
  assert.equal(qtyText(40, 'Tablet', '15'), '40 tab = 2.67 strips');
  assert.equal(qtyText(3, 'Syrup', '100ML'), '3');
  assert.equal(qtyText(2.5, 'Syrup', '100ML'), '2.5');
  assert.equal(showDay('2026-01-05'), '05 Jan 2026');
});

test('ranking: returns come off, two batches are one product, order by qty or sales, share and top N', () => {
  const grouped = [
    { key_name: 'ZZ DOLO 650', pack: '15', name: 'ZZ DOLO 650', type: 'Tablet', qty: 45, sales: 90, bills: 2 },
    { key_name: 'ZZ COUGH SYRUP', pack: '100ML', name: 'ZZ COUGH SYRUP', type: 'Syrup', qty: 6, sales: 540, bills: 2 },
    { key_name: 'ZZ GONE', pack: '10', name: 'ZZ GONE', type: 'Tablet', qty: 10, sales: 20, bills: 1 },
  ];
  const returns = [
    { key_name: 'ZZ DOLO 650', pack: '15', qty: 5, amount: 10 },
    { key_name: 'ZZ GONE', pack: '10', qty: 10, amount: 20 },   // everything came back: not listed
  ];
  const byQty = rank(grouped, returns, { order: 'qty' });
  assert.deepEqual(byQty.all.map((p) => [p.rank, p.name, p.qty, p.sales, p.returned_qty, p.qty_text]), [
    [1, 'ZZ DOLO 650', 40, 80, 5, '40 tab = 2.67 strips'],
    [2, 'ZZ COUGH SYRUP', 6, 540, 0, '6'],
  ]);
  assert.equal(byQty.totalSales, 620);
  assert.equal(byQty.all[0].share_pct + byQty.all[1].share_pct, 100);
  const bySales = rank(grouped, returns, { order: 'sales', limit: 1 });
  assert.equal(bySales.top.length, 1);
  assert.equal(bySales.top[0].name, 'ZZ COUGH SYRUP');
  assert.equal(bySales.all.length, 2);
});

test('supplier trail: per product per supplier, newest first, rates and counts', () => {
  const lines = [
    { key_name: 'ZZ DOLO 650', pack: '15', supplier: 'ZZ ALPHA', qty: 4, free_qty: 0, rate: 19.5, purchase_date: '2026-12-25', bill_no: 'A-9' },
    { key_name: 'ZZ DOLO 650', pack: '15', supplier: 'ZZ BETA', qty: 5, free_qty: 0, rate: 22, purchase_date: '2026-12-20', bill_no: 'B-7' },
    { key_name: 'ZZ DOLO 650', pack: '15', supplier: 'ZZ ALPHA', qty: 10, free_qty: 1, rate: 20, purchase_date: '2026-11-30', bill_no: 'A-1' },
    { key_name: 'ZZ DOLO 650', pack: '10', supplier: 'ZZ GAMMA', qty: 1, free_qty: 0, rate: 9, purchase_date: '2026-12-01', bill_no: 'G-1' },
  ];
  const t = supplierTrail(lines);
  const dolo15 = t.get('ZZ DOLO 650\u000015');
  assert.deepEqual(dolo15.map((s) => s.supplier), ['ZZ ALPHA', 'ZZ BETA']);
  assert.deepEqual([dolo15[0].purchases, dolo15[0].qty, dolo15[0].free_qty, dolo15[0].last_rate, dolo15[0].min_rate, dolo15[0].max_rate, dolo15[0].last_date, dolo15[0].last_bill],
    [2, 14, 1, 19.5, 19.5, 20, '2026-12-25', 'A-9']);
  assert.equal(t.get('ZZ DOLO 650\u000010')[0].supplier, 'ZZ GAMMA');
});
