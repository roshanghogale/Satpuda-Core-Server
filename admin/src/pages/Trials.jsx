import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api.js';

/**
 * Demos: every store the installer created (the 3-day demo a shop starts by
 * itself from satpudacore.in), with a date filter so the daily list is one
 * click away.
 *
 * /api/provision/trial is public — it has to be, since the installer calls it
 * with nothing but a shop name — so this page is where the owner sees what came
 * through it: what was typed, from which computer and address, whether the shop
 * actually started billing, and how long it has left. One click turns any of
 * them off.
 *
 * All dates on this page are Indian calendar days (Asia/Kolkata), whatever the
 * browser's own time zone is.
 */
const TZ = 'Asia/Kolkata';
const RANGE_KEY = 'satpuda_admin_demo_range';

/** YYYY-MM-DD of a timestamp in India. */
function istYmd(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts).slice(0, 10);
  return d.toLocaleDateString('en-CA', { timeZone: TZ }); // en-CA gives YYYY-MM-DD
}

/** HH:MM of a timestamp in India. */
function istHm(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
}

/** YYYY-MM-DD plus n days (n may be negative). */
function addDays(ymd, n) {
  const t = new Date(`${ymd}T00:00:00Z`).getTime() + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** "29 Dec" / "29 Dec 2026" for a YYYY-MM-DD. */
function niceYmd(ymd, withYear = false) {
  if (!ymd) return '';
  const d = new Date(`${ymd}T00:00:00Z`);
  return d.toLocaleDateString('en-IN', {
    timeZone: 'UTC', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}),
  });
}

function daysLeft(row, today) {
  if (!row.expiry_enabled || !row.expiry_date) return null;
  const a = new Date(`${String(row.expiry_date).slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${today}T00:00:00Z`).getTime();
  return Math.round((a - b) / 86400000);
}

function daysLeftLabel(row, today) {
  if (!row.store_pk) return { text: 'store deleted', cls: 'off' };
  if (!row.is_active) return { text: 'OFF', cls: 'off' };
  const days = daysLeft(row, today);
  if (days === null) return { text: 'no expiry', cls: 'ok' };
  if (days <= 0) return { text: 'expired', cls: 'off' };
  return { text: days === 1 ? '1 day left' : `${days} days left`, cls: 'ok' };
}

const RANGES = [
  { key: 'today', label: 'Today' },
  { key: '3d', label: 'Last 3 days' },
  { key: '7d', label: 'Last 7 days' },
  { key: 'custom', label: 'Custom dates' },
  { key: 'all', label: 'All demos' },
];

function loadSavedRange() {
  try {
    const s = JSON.parse(localStorage.getItem(RANGE_KEY) || 'null');
    if (s && RANGES.some((r) => r.key === s.key)) return s;
  } catch (e) { /* ignore */ }
  return { key: 'today', from: '', to: '' };
}

export default function Trials() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [range, setRangeState] = useState(loadSavedRange);
  const [endingSoon, setEndingSoon] = useState(false);

  function setRange(next) {
    setRangeState(next);
    try { localStorage.setItem(RANGE_KEY, JSON.stringify(next)); } catch (e) { /* ignore */ }
  }

  async function load() {
    setError('');
    try {
      setData(await api('/admin/provisions?limit=1000'));
    } catch (e) {
      setError(e.message);
    }
  }

  useEffect(() => { load(); }, []);

  async function setActive(row, active) {
    setBusy(`store-${row.id}`);
    setError('');
    try {
      await api(`/admin/stores/${row.store_id}`, {
        method: 'PATCH',
        body: { is_active: active },
      });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  async function setSignupsOpen(open) {
    if (!open && !window.confirm(
      'Close the public sign-up?\n\n' +
      'The installer will stop being able to create new demo stores until you ' +
      'open it again. Stores that already exist are not affected.',
    )) return;
    setBusy('signups');
    setError('');
    try {
      await api('/admin/provisions/enabled', { method: 'PUT', body: { enabled: open } });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  async function allowAgain(row) {
    if (!window.confirm(
      `Let the computer ${row.device_id} start a brand-new demo?\n\n` +
      'This does not re-open the store it already has — it only clears the ' +
      'one-demo-per-computer limit, so a reinstall can sign up again.',
    )) return;
    setBusy(`device-${row.id}`);
    setError('');
    try {
      await api(`/admin/provisions/device/${encodeURIComponent(row.device_id)}`, {
        method: 'DELETE',
      });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  // The server says which day it is in India; fall back to the browser's idea
  // of the Indian date only while the first load is still on its way.
  const today = data?.today_ist || istYmd(new Date().toISOString());

  // The window [from, to] of sign-up dates to show, as Indian calendar days.
  const window_ = useMemo(() => {
    switch (range.key) {
      case 'today': return { from: today, to: today };
      case '3d': return { from: addDays(today, -2), to: today };
      case '7d': return { from: addDays(today, -6), to: today };
      case 'custom': {
        const from = range.from || today;
        const to = range.to || today;
        return from <= to ? { from, to } : { from: to, to: from };
      }
      default: return null; // all
    }
  }, [range, today]);

  const allRows = data?.rows || [];
  const rows = useMemo(() => allRows.filter((r) => {
    if (window_) {
      const d = istYmd(r.created_at);
      if (d < window_.from || d > window_.to) return false;
    }
    if (endingSoon) {
      if (!r.store_pk || !r.is_active) return false;
      const left = daysLeft(r, today);
      if (left === null || left <= 0 || left > 3) return false;
    }
    return true;
  }), [allRows, window_, endingSoon, today]);

  const limits = data?.limits || {};
  const summary = useMemo(() => {
    const s = { demos: rows.length, billing: 0, running: 0, expired: 0, off: 0, deleted: 0 };
    for (const r of rows) {
      if (!r.store_pk) { s.deleted += 1; continue; }
      if (!r.is_active) { s.off += 1; continue; }
      const left = daysLeft(r, today);
      if (left !== null && left <= 0) s.expired += 1; else s.running += 1;
      if ((r.sales_count || 0) > 0) s.billing += 1;
    }
    return s;
  }, [rows, today]);

  const windowText = !window_
    ? 'every sign-up so far'
    : window_.from === window_.to
      ? niceYmd(window_.from, true)
      : `${niceYmd(window_.from)} – ${niceYmd(window_.to, true)}`;

  // Group the list by Indian day so a week's list reads like a diary.
  const groups = useMemo(() => {
    const out = [];
    let cur = null;
    for (const r of rows) {
      const d = istYmd(r.created_at);
      if (!cur || cur.day !== d) { cur = { day: d, rows: [] }; out.push(cur); }
      cur.rows.push(r);
    }
    return out;
  }, [rows]);

  function dayHeading(day) {
    if (day === today) return `Today · ${niceYmd(day, true)}`;
    if (day === addDays(today, -1)) return `Yesterday · ${niceYmd(day, true)}`;
    const d = new Date(`${day}T00:00:00Z`);
    const wd = d.toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'long' });
    return `${wd} · ${niceYmd(day, true)}`;
  }

  return (
    <>
      <div className="page-title">
        <div>
          <h2>Demos</h2>
          <p>
            Shops that installed from satpudacore.in and started the free demo. A demo runs{' '}
            <strong>{data?.trial_days ?? '—'} days</strong>; extend the expiry on the store page when they pay.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {data && (
            <button
              className={data.enabled ? 'btn danger' : 'btn'}
              disabled={busy === 'signups' || data.env_locked}
              title={data.env_locked
                ? 'Held closed by TRIALS_ENABLED=false in the server environment.'
                : undefined}
              onClick={() => setSignupsOpen(!data.enabled)}
            >
              {busy === 'signups'
                ? '…'
                : data.enabled ? 'Close sign-ups' : 'Open sign-ups'}
            </button>
          )}
          <button className="btn" onClick={load}>Refresh</button>
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      {data && !data.enabled && (
        <div className="panel" style={{ padding: 16, marginBottom: 16 }}>
          <p className="muted" style={{ margin: 0, fontSize: '0.85rem', lineHeight: 1.6 }}>
            <strong>The public sign-up is CLOSED.</strong> The installer cannot create new
            demo stores until you open it again.{data.env_locked
              ? ' It is held closed by TRIALS_ENABLED=false in the server environment.'
              : ''}
          </p>
        </div>
      )}

      <div className="toolbar" role="group" aria-label="Which days">
        <div className="tabs" style={{ marginBottom: 0, flex: '1 1 100%', overflowX: 'auto' }}>
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              className={`tab${range.key === r.key ? ' active' : ''}`}
              style={{ whiteSpace: 'nowrap' }}
              onClick={() => setRange({ ...range, key: r.key })}
            >
              {r.label}
            </button>
          ))}
        </div>
        {range.key === 'custom' && (
          <>
            <label className="muted" style={{ fontSize: '0.8rem' }}>From</label>
            <input
              type="date"
              value={range.from || today}
              max={today}
              onChange={(e) => setRange({ ...range, from: e.target.value })}
              style={{ minWidth: 150 }}
            />
            <label className="muted" style={{ fontSize: '0.8rem' }}>To</label>
            <input
              type="date"
              value={range.to || today}
              max={today}
              onChange={(e) => setRange({ ...range, to: e.target.value })}
              style={{ minWidth: 150 }}
            />
          </>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', marginLeft: 'auto' }}>
          <input
            type="checkbox"
            checked={endingSoon}
            onChange={(e) => setEndingSoon(e.target.checked)}
            style={{ minWidth: 0, width: 16, height: 16, padding: 0, margin: 0, flex: '0 0 auto' }}
          />
          Only demos ending within 3 days
        </label>
      </div>

      <div className="grid stats">
        <div className="stat">
          <div className="label">Demos</div>
          <div className="value">{summary.demos}</div>
          <div className="sub">{windowText}</div>
        </div>
        <div className="stat">
          <div className="label">Started billing</div>
          <div className="value">{summary.billing}</div>
          <div className="sub">made at least one bill</div>
        </div>
        <div className="stat">
          <div className="label">Running</div>
          <div className="value">{summary.running}</div>
          <div className="sub">switched on, not expired</div>
        </div>
        <div className="stat">
          <div className="label">Expired</div>
          <div className="value">{summary.expired}</div>
          <div className="sub">demo over, not extended</div>
        </div>
        <div className="stat">
          <div className="label">Off / removed</div>
          <div className="value">{summary.off + summary.deleted}</div>
          <div className="sub">{summary.off} turned off · {summary.deleted} deleted</div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-b">
          <table>
            <thead>
              <tr>
                <th>Shop (as typed)</th>
                <th>Signed up</th>
                <th>Computer</th>
                <th>Address</th>
                <th className="right">Bills</th>
                <th>Demo</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <GroupRows
                  key={g.day}
                  heading={dayHeading(g.day)}
                  rows={g.rows}
                  today={today}
                  busy={busy}
                  onActive={setActive}
                  onAllowAgain={allowAgain}
                />
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={7} className="empty">
                    {allRows.length
                      ? `No demos for ${windowText}${endingSoon ? ' ending within 3 days' : ''}.`
                      : 'No demo sign-ups yet'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="muted" style={{ fontSize: '0.8rem', lineHeight: 1.6, marginTop: 14 }}>
        Anyone who downloads the installer can reach the sign-up, so it is capped:{' '}
        <strong>{limits.perDeviceInWindow ?? 1}</strong> demo per computer per{' '}
        <strong>{limits.perDeviceWindowDays ?? 30}</strong> days,{' '}
        <strong>{limits.perIpPerDay ?? 3}</strong> per internet connection per day,{' '}
        <strong>{limits.globalPerHour ?? 30}</strong> across the whole server per hour, and{' '}
        <strong>{limits.burstPerIp ?? 10}</strong> attempts per connection per{' '}
        <strong>{limits.burstWindowMinutes ?? 10}</strong> minutes.
        A sign-up can only ever create a NEW empty store — it can never open, read or join an
        existing one, whatever name is typed. Times are Indian time.
      </p>
    </>
  );
}

function GroupRows({ heading, rows, today, busy, onActive, onAllowAgain }) {
  return (
    <>
      <tr>
        <td colSpan={7} style={{ background: 'var(--bg2)', fontWeight: 600, fontSize: '0.8rem', padding: '6px 12px' }}>
          {heading} · {rows.length}
        </td>
      </tr>
      {rows.map((row) => {
        const left = daysLeftLabel(row, today);
        return (
          <tr key={row.id}>
            <td>
              <strong>{row.requested_name}</strong>
              {row.store_name && row.store_name !== row.requested_name && (
                <div className="muted">now “{row.store_name}”</div>
              )}
              <div className="muted mono">
                {row.store_id ? (
                  <Link to={`/stores/${row.store_id}`}>{row.store_id}</Link>
                ) : 'store removed'}
              </div>
            </td>
            <td>
              {istHm(row.created_at)}
              <div className="muted mono" style={{ fontSize: '0.72rem' }}>{fmtDate(istYmd(row.created_at))}</div>
              {row.app_version && (
                <div className="muted mono">v{row.app_version}</div>
              )}
            </td>
            <td className="mono" style={{ fontSize: '0.75rem', wordBreak: 'break-all' }}>
              {row.device_id}
            </td>
            <td className="mono" style={{ fontSize: '0.75rem' }}>{row.ip || '—'}</td>
            <td className="right mono">{row.sales_count ?? 0}</td>
            <td>
              <span className={`badge ${left.cls}`}>{left.text}</span>
              {row.expiry_date && (
                <div className="muted mono" style={{ fontSize: '0.72rem' }}>
                  to {fmtDate(row.expiry_date)}
                </div>
              )}
            </td>
            <td className="right" style={{ whiteSpace: 'nowrap' }}>
              {row.store_pk && (
                row.is_active ? (
                  <button
                    className="btn sm"
                    disabled={busy === `store-${row.id}`}
                    onClick={() => onActive(row, false)}
                  >
                    {busy === `store-${row.id}` ? '…' : 'Turn off'}
                  </button>
                ) : (
                  <button
                    className="btn sm"
                    disabled={busy === `store-${row.id}`}
                    onClick={() => onActive(row, true)}
                  >
                    {busy === `store-${row.id}` ? '…' : 'Turn on'}
                  </button>
                )
              )}
              {' '}
              <button
                className="btn sm ghost"
                disabled={busy === `device-${row.id}`}
                onClick={() => onAllowAgain(row)}
                title="Clear the one-demo-per-computer limit for this machine"
              >
                Allow again
              </button>
            </td>
          </tr>
        );
      })}
    </>
  );
}
