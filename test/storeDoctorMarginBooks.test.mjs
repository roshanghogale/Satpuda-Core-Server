// The PC's Doctor reports on an Online store (4 Nov 2026): GET /api/store/reports/doctor-margin/
// books | options | products behind requireStore. No database: the period is checked before any read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import router from '../src/routes/storeQuery.js';
import { requireStore } from '../src/middleware/auth.js';
import { period } from '../src/services/doctorMarginBooks.js';

const PATHS = ['/reports/doctor-margin/books', '/reports/doctor-margin/options', '/reports/doctor-margin/products'];

test('the three routes are there, GET only, behind the store token', () => {
  const guard = router.stack.findIndex((x) => !x.route && x.handle === requireStore);
  for (const p of PATHS) {
    const l = router.stack.find((x) => x.route && x.route.path === p);
    assert.ok(l, `${p} is registered on /api/store`);
    assert.deepEqual(Object.keys(l.route.methods), ['get']);
    assert.ok(guard >= 0 && guard < router.stack.indexOf(l), `requireStore runs before ${p}`);
  }
});

test('a period is two real dates, in order, a year and a little at most', () => {
  assert.deepEqual(period({ from: '2026-10-01', to: '2026-10-31' }), { from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(period({ from: '2025-11-04', to: '2026-11-04' }), { from: '2025-11-04', to: '2026-11-04' });
  for (const q of [{ from: '2026-10-20', to: '2026-10-01' }, { from: 'yesterday', to: '2026-10-01' },
    { from: '2026-02-30', to: '2026-03-01' }, { from: '2024-01-01', to: '2026-01-01' }, {}]) {
    assert.throws(() => period(q), (e) => (e.status ?? e.statusCode) === 400, JSON.stringify(q));
  }
});

test('a bad period is a 400 before anything is read', async () => {
  const handler = router.stack.find((x) => x.route && x.route.path === PATHS[0]).route.stack[0].handle;
  const err = await new Promise((resolve) => {
    handler({ auth: { type: 'store', storePk: 1 }, query: { from: '2026-10-20', to: '2026-10-01' }, params: {}, headers: {} },
      { json: () => resolve(null) }, resolve);
  });
  assert.ok(err);
  assert.equal(err.status ?? err.statusCode, 400);
});
