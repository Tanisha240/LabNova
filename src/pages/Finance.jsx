// Phase 6 business management: lab owner revenue, admin revenue and pricing management.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money } from '../lib/api';
import Shell from '../components/Shell';
import { Skeleton, EmptyState, ErrorBox, Success, Field, Badge, useFetch } from '../components/ui';
import { TrendChart, compactMoney } from '../components/FinanceCharts';

const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtDateTime = (v) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const pct = (v) => (v == null ? 'New' : `${v > 0 ? '+' : ''}${v}%`);

const Stat = ({ label, value, note }) => <div className="dash-stat"><small>{label}</small><b>{value}</b>{note && <span className="p5-stat-note">{note}</span>}</div>;

function RangeFilter({ form, setForm, apply, clear }) {
  return <form className="p3-card p6-no-print" onSubmit={apply}>
    <div className="p5-filters p5-filters-3">
      <Field label="From date"><input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></Field>
      <Field label="To date"><input type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></Field>
      <div className="p5-filter-actions" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-primary" type="submit">Apply dates</button>
        <button className="btn btn-outline" type="button" onClick={clear}>Clear</button>
      </div>
    </div>
  </form>;
}

function TrendPanel({ trends, tab, setTab }) {
  const data = trends?.[tab] || [];
  const label = tab === 'daily' ? 'Daily revenue' : tab === 'weekly' ? 'Weekly revenue' : 'Monthly revenue';
  const total = data.reduce((a, d) => a + (Number(d.value) || 0), 0);
  return <div className="p3-card">
    <div className="p6-chart-head">
      <div><h3>Revenue trends</h3><p className="p5-muted">Successful payments only.</p></div>
      <div className="p6-seg" role="tablist" aria-label="Trend period">
        {[['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']].map(([k, l]) => <button type="button" key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
    </div>
    <TrendChart data={data} kind={tab === 'daily' ? 'line' : 'bar'} label={label} format={compactMoney} />
    <p className="p6-chart-foot">Total in view: <b>{money(total)}</b> across {data.length} period{data.length === 1 ? '' : 's'}</p>
  </div>;
}

function MonthlyCompare({ cmp }) {
  const dir = cmp.changePercent == null ? 'flat' : cmp.changePercent > 0 ? 'up' : cmp.changePercent < 0 ? 'down' : 'flat';
  return <div className="p6-compare">
    <div className="p6-compare-box"><small>{cmp.currentMonth} · current month</small><b>{money(cmp.currentRevenue)}</b><span>{cmp.currentCount} successful payment{cmp.currentCount === 1 ? '' : 's'}</span></div>
    <div className="p6-compare-box"><small>{cmp.previousMonth} · previous month</small><b>{money(cmp.previousRevenue)}</b><span>{cmp.previousCount} successful payment{cmp.previousCount === 1 ? '' : 's'}</span></div>
    <div className="p6-compare-delta"><span className={`p6-delta ${dir}`}>{pct(cmp.changePercent)}</span><small>{cmp.changePercent == null ? 'No revenue in the previous month' : 'Month-over-month change'}</small></div>
  </div>;
}

function StatusBreakdown({ rows = [] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const colours = { succeeded: '#6d1a2e', created: '#bf7a57', failed: '#d6a2a2', refunded: '#b23a3a' };
  return <div className="p6-bars">{rows.map((r) => <div className="p6-bar-row" key={r.status}>
    <div className="p6-bar-top"><Badge value={r.status} /><b>{r.count} · {money(r.amount)}</b></div>
    <div className="p5-bar"><i style={{ width: `${Math.round((r.count / max) * 100)}%`, background: colours[r.status] || '#6d1a2e' }} /></div>
  </div>)}</div>;
}

function RecentPaymentsTable({ rows, showCustomer = true }) {
  if (!rows?.length) return <p className="p5-muted">No payments in this period.</p>;
  return <div className="p3-scroll"><table className="p3-table">
    <thead><tr><th>Date</th><th>Lab</th>{showCustomer && <th>Customer</th>}<th>Reference</th><th>Amount</th><th>Status</th><th>Provider</th></tr></thead>
    <tbody>{rows.map((p) => <tr key={p._id}>
      <td>{fmtDate(p.date || p.createdAt)}</td>
      <td>{p.lab?.name || '—'}<small className="p5-meta">{p.lab?.city}</small></td>
      {showCustomer && <td>{p.user?.name || '—'}<small className="p5-meta">{p.user?.email}</small></td>}
      <td>{p.transactionReference}{p.failureReason && <small className="p5-meta">{p.failureReason}</small>}</td>
      <td>{money(p.amount)}</td>
      <td><Badge value={p.statusLabel || p.status} /></td>
      <td>{p.providerLabel || p.provider}</td>
    </tr>)}</tbody>
  </table></div>;
}

// ---------------------------------------------------------------------------
// Lab owner revenue dashboard (own labs only)
// ---------------------------------------------------------------------------
export function OwnerRevenue() {
  const [form, setForm] = useState({ from: '', to: '' });
  const [applied, setApplied] = useState({ from: '', to: '' });
  const [trend, setTrend] = useState('daily');
  const { data, loading, error, reload } = useFetch(() => api('/finance/owner', { params: applied }), [applied.from, applied.to]);
  const d = data?.data; const s = d?.stats;
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form }); };
  const clear = () => { setForm({ from: '', to: '' }); setApplied({ from: '', to: '' }); };
  return <Shell title="Revenue" subtitle="Revenue and payment performance for your computer labs only">
    <ErrorBox message={error} onRetry={reload} />
    <RangeFilter form={form} setForm={setForm} apply={apply} clear={clear} />
    {loading && !d ? <Skeleton rows={4} /> : d && <>
      {d.filters.hasFilter && <div className="p6-note p6-range">Date filter <b>{d.filters.from || 'start'}</b> → <b>{d.filters.to || d.filters.anchorDate}</b> · Filtered revenue <b>{money(s.rangeRevenue)}</b> from {s.rangeSuccessfulCount} successful payment(s), {s.rangePendingCount} pending, {s.rangeRefundedCount} refunded, {s.rangeFailedCount} failed.</div>}
      {s.hasTestPayments && <div className="p6-note">Includes test-mode payments. Test-mode payments never move real money.</div>}
      <div className="dash-stats p5-stats">
        <Stat label="Total revenue" value={money(s.totalRevenue)} note={`${s.successfulCount} successful payment${s.successfulCount === 1 ? '' : 's'}`} />
        <Stat label="Monthly revenue" value={money(s.monthRevenue)} note={s.periodMonth} />
        <Stat label="Weekly revenue" value={money(s.weekRevenue)} note={`Week to ${s.anchorDate}`} />
        <Stat label="Daily revenue" value={money(s.dailyRevenue)} note={s.anchorDate} />
      </div>
      <div className="dash-stats p5-stats" style={{ marginTop: 14 }}>
        <Stat label="Successful payments" value={s.successfulCount} note={money(s.successfulAmount)} />
        <Stat label="Pending payments" value={s.pendingCount} note={money(s.pendingAmount)} />
        <Stat label="Refunded payments" value={s.refundedCount} note={money(s.refundedAmount)} />
        <Stat label="Failed payments" value={s.failedCount} note={money(s.failedAmount)} />
      </div>
      <div style={{ marginTop: 14 }}><TrendPanel trends={d.trends} tab={trend} setTab={setTrend} /></div>
      <div className="p6-grid2" style={{ marginTop: 14 }}>
        <div className="p3-card"><h3>Monthly comparison</h3><MonthlyCompare cmp={d.monthlyComparison} /></div>
        <div className="p3-card"><h3>Payment status breakdown</h3><StatusBreakdown rows={d.paymentStatus} /></div>
      </div>
      <div className="p3-card" style={{ marginTop: 14 }}>
        <div className="p5-section-head"><h3>Most booked computer labs</h3><Link to="/reports?type=revenue">Revenue report</Link></div>
        {d.topLabs.length ? <div className="p3-scroll"><table className="p3-table">
          <thead><tr><th>Lab</th><th>City</th><th>Bookings</th><th>Completed</th><th>Revenue</th><th>Refunded</th></tr></thead>
          <tbody>{d.topLabs.map((l) => <tr key={l.labId}><td>{l.name}</td><td>{l.city || '—'}</td><td>{l.bookings}</td><td>{l.completed}</td><td>{money(l.revenue)}</td><td>{money(l.refundedAmount)}</td></tr>)}</tbody>
        </table></div> : <p className="p5-muted">No bookings for your labs yet.</p>}
      </div>
      <div className="p3-card" style={{ marginTop: 14 }}>
        <div className="p5-section-head"><h3>Recent payments</h3><Link to="/payments">All payments</Link></div>
        <RecentPaymentsTable rows={d.recentPayments} />
      </div>
      <div className="p3-row p6-no-print" style={{ marginTop: 18 }}>
        <Link className="btn btn-primary" to="/owner/pricing">Manage pricing</Link>
        <Link className="btn btn-outline" to="/reports?type=revenue">Open reports</Link>
        <Link className="btn btn-outline" to="/invoices">Invoices</Link>
        <Link className="btn btn-outline" to="/owner/bookings">Booking requests</Link>
      </div>
    </>}
  </Shell>;
}

// ---------------------------------------------------------------------------
// Admin platform revenue dashboard (all labs)
// ---------------------------------------------------------------------------
export function AdminRevenue() {
  const [form, setForm] = useState({ from: '', to: '' });
  const [applied, setApplied] = useState({ from: '', to: '' });
  const [trend, setTrend] = useState('monthly');
  const { data, loading, error, reload } = useFetch(() => api('/finance/admin', { params: applied }), [applied.from, applied.to]);
  const d = data?.data; const s = d?.stats; const bs = d?.bookingStats;
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form }); };
  const clear = () => { setForm({ from: '', to: '' }); setApplied({ from: '', to: '' }); };
  const bookingRows = bs ? [['pending', 'Pending'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['rejected', 'Rejected']].map(([k, l]) => ({ key: k, label: l, count: bs[k] || 0 })) : [];
  const bookingMax = Math.max(1, ...bookingRows.map((r) => r.count));
  return <Shell title="Platform revenue" subtitle="Platform-wide revenue, transactions and lab owner performance">
    <ErrorBox message={error} onRetry={reload} />
    <RangeFilter form={form} setForm={setForm} apply={apply} clear={clear} />
    {loading && !d ? <Skeleton rows={4} /> : d && <>
      {d.filters.hasFilter && <div className="p6-note p6-range">Date filter <b>{d.filters.from || 'start'}</b> → <b>{d.filters.to || d.filters.anchorDate}</b> · Filtered revenue <b>{money(s.rangeRevenue)}</b> from {s.rangeSuccessfulTransactions} successful transaction(s), {s.rangePendingTransactions} pending, {s.rangeRefundedTransactions} refunded, {s.rangeFailedTransactions} failed.</div>}
      {s.hasTestPayments && <div className="p6-note">Includes test-mode payments. Test-mode payments never move real money.</div>}
      <div className="dash-stats p5-stats">
        <Stat label="Total platform revenue" value={money(s.totalRevenue)} note={`${s.successfulTransactions} successful transaction${s.successfulTransactions === 1 ? '' : 's'}`} />
        <Stat label="Successful transactions" value={s.successfulTransactions} note={money(s.successfulAmount)} />
        <Stat label="Pending transactions" value={s.pendingTransactions} note={money(s.pendingAmount)} />
        <Stat label="Refunded transactions" value={s.refundedTransactions} note={money(s.refundedAmount)} />
      </div>
      <div className="dash-stats p5-stats" style={{ marginTop: 14 }}>
        <Stat label="Failed transactions" value={s.failedTransactions} note={money(s.failedAmount)} />
        <Stat label="Total transactions" value={s.totalTransactions} note="All statuses" />
        <Stat label="Total bookings" value={s.totalBookings} note={`Booking value ${money(s.totalBookingValue)}`} />
        <Stat label="Refunded amount" value={money(s.refundedAmount)} note="Refunded payments" />
      </div>
      <div style={{ marginTop: 14 }}><TrendPanel trends={d.trends} tab={trend} setTab={setTrend} /></div>
      <div className="p6-grid2" style={{ marginTop: 14 }}>
        <div className="p3-card"><h3>Monthly comparison</h3><MonthlyCompare cmp={d.monthlyComparison} /></div>
        <div className="p3-card"><h3>Booking statistics</h3>
          <div className="p5-row-actions" style={{ justifyContent: 'space-between', marginBottom: 10 }}><span className="p5-muted">Total bookings: <b>{bs?.total ?? 0}</b></span><span className="p5-muted">Total value: <b>{money(bs?.totalValue ?? 0)}</b></span></div>
          <div className="p6-bars">{bookingRows.map((r) => <div className="p6-bar-row" key={r.key}>
            <div className="p6-bar-top"><Badge value={r.key} /><b>{r.label}: {r.count}</b></div>
            <div className="p5-bar"><i style={{ width: `${Math.round((r.count / bookingMax) * 100)}%` }} /></div>
          </div>)}</div>
        </div>
      </div>
      <div className="p3-card" style={{ marginTop: 14 }}>
        <h3>Payment status breakdown</h3>
        <StatusBreakdown rows={d.paymentStatus} />
      </div>
      <div className="p3-card" style={{ marginTop: 14 }}>
        <div className="p5-section-head"><h3>Lab owner performance</h3><span className="p5-muted">Revenue respects the date filter; lab and booking counts are all-time.</span></div>
        {d.ownerPerformance.length ? <div className="p3-scroll"><table className="p3-table">
          <thead><tr><th>Lab owner</th><th>Email</th><th>Labs</th><th>Bookings</th><th>Completed</th><th>Successful payments</th><th>Revenue</th><th>Refunded</th></tr></thead>
          <tbody>{d.ownerPerformance.map((o) => <tr key={o.ownerId}>
            <td>{o.name}</td><td>{o.email || '—'}</td><td>{o.labs}</td><td>{o.bookings}</td><td>{o.completed}</td><td>{o.successfulPayments}</td><td>{money(o.revenue)}</td><td>{money(o.refundedAmount)}</td>
          </tr>)}</tbody>
        </table></div> : <p className="p5-muted">No lab owners with activity yet.</p>}
      </div>
      <div className="p3-card" style={{ marginTop: 14 }}>
        <div className="p5-section-head"><h3>Recent payments</h3><Link to="/admin/payments">All payments</Link></div>
        <RecentPaymentsTable rows={d.recentPayments} />
      </div>
      <div className="p3-row p6-no-print" style={{ marginTop: 18 }}>
        <Link className="btn btn-primary" to="/reports?type=revenue">Platform revenue report</Link>
        <Link className="btn btn-outline" to="/admin/payments">Payments</Link>
        <Link className="btn btn-outline" to="/invoices">Invoices</Link>
        <Link className="btn btn-outline" to="/admin/bookings">Booking overview</Link>
      </div>
    </>}
  </Shell>;
}

// ---------------------------------------------------------------------------
// Pricing management for lab owners
// ---------------------------------------------------------------------------
function PricingEditor({ lab, onSaved }) {
  const [hourlyRate, setHourlyRate] = useState(lab.hourlyRate != null ? String(lab.hourlyRate) : '');
  const [dailyRate, setDailyRate] = useState(lab.dailyRate != null ? String(lab.dailyRate) : '');
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const submit = async (ev) => {
    ev.preventDefault(); setMsg(''); setErr('');
    const h = Number(hourlyRate);
    const dly = dailyRate.trim() === '' ? null : Number(dailyRate);
    if (hourlyRate.trim() === '' || !Number.isFinite(h) || h < 0) { setErr('Hourly rate must be a non-negative number.'); return; }
    if (dly !== null && (!Number.isFinite(dly) || dly < 0)) { setErr('Daily rate must be a non-negative number, or leave it blank.'); return; }
    setBusy(true);
    try {
      const r = await api(`/labs/${lab._id}/pricing`, { method: 'PATCH', body: { hourlyRate: hourlyRate.trim(), dailyRate: dailyRate.trim() } });
      setMsg(r.message || 'Pricing updated. New rates apply to new bookings only.');
      onSaved && onSaved();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return <form className="p6-price-form" onSubmit={submit} noValidate>
    <div className="p6-price-fields">
      <Field label="Hourly rate per computer (₹)"><input type="number" min="0" step="0.01" required value={hourlyRate} onChange={(e) => setHourlyRate(e.target.value)} /></Field>
      <Field label="Daily rate (₹, optional)"><input type="number" min="0" step="0.01" value={dailyRate} onChange={(e) => setDailyRate(e.target.value)} placeholder="Blank removes daily rate" /></Field>
      <div className="p6-price-btn"><button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save pricing'}</button></div>
    </div>
    <ErrorBox message={err} /><Success message={msg} />
  </form>;
}

export function OwnerPricing() {
  const { data, loading, error, reload } = useFetch(() => api('/labs/mine'));
  const labs = data?.data || [];
  return <Shell title="Pricing" subtitle="Set hourly and optional daily rental rates for your computer labs">
    <ErrorBox message={error} onRetry={reload} />
    <div className="p6-note">Bookings are charged at <b>hourly rate × billable hours × computers</b> — the same rule as the price quote users see before confirming. Rate changes apply to new bookings only; existing bookings keep their confirmed amount. The daily rate is shown to users as a reference and does not change booking totals.</div>
    {loading && !data ? <Skeleton rows={3} /> : labs.length ? labs.map((l) => <div className="p3-card" key={l._id} style={{ marginTop: 14 }}>
      <div className="p5-section-head">
        <div><h3>{l.name}</h3><p className="p5-muted">{l.institutionName} · {l.city}</p></div>
        <span className="p5-row-actions"><Badge value={l.verificationStatus} /><Badge value={l.active ? 'enabled' : 'disabled'} /></span>
      </div>
      <p className="p6-price-current">Current price: <b>{money(l.hourlyRate)} / computer-hour</b>{l.dailyRate != null ? <> · <b>{money(l.dailyRate)} / day</b></> : ' · No daily rate set'}</p>
      <PricingEditor key={l._id} lab={l} onSaved={reload} />
    </div>) : <EmptyState title="No labs yet" text="Add a computer lab first to manage its pricing." action={<Link className="btn btn-primary" to="/owner/labs">Go to my labs</Link>} />}
  </Shell>;
}

export default OwnerRevenue;
