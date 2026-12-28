// Phase 6 reports: role-scoped business reports with date/status filters, CSV/PDF export and print.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileDown, FileSpreadsheet, Printer } from 'lucide-react';
import { api, money, downloadFile } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import Shell from '../components/Shell';
import { Skeleton, ErrorBox, Field, useFetch } from '../components/ui';

const BOOKING_STATUSES = [['pending', 'Pending'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['rejected', 'Rejected']];
const PAYMENT_STATUSES = [['created', 'Pending'], ['succeeded', 'Successful'], ['failed', 'Failed'], ['refunded', 'Refunded']];
const REVENUE_STATUSES = [['succeeded', 'Successful'], ['refunded', 'Refunded']];
const INVOICE_STATUSES = [['paid', 'Paid'], ['refunded', 'Refunded']];
const USER_STATUSES = [['active', 'Active'], ['inactive', 'Inactive']];
const LAB_STATUSES = [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected']];

export const REPORTS = {
  user: [
    { type: 'bookings', label: 'Booking history', desc: 'Every booking request you have made, with status and amount.', statuses: BOOKING_STATUSES },
    { type: 'payments', label: 'Payment history', desc: 'All payment attempts linked to your bookings, including failed and refunded ones.', statuses: PAYMENT_STATUSES },
    { type: 'invoices', label: 'Invoice history', desc: 'Invoices generated for your completed payments.', statuses: INVOICE_STATUSES }
  ],
  owner: [
    { type: 'bookings', label: 'Booking report', desc: 'Bookings for your computer labs with customer and status.', statuses: BOOKING_STATUSES },
    { type: 'revenue', label: 'Revenue report', desc: 'Successful and refunded payments in a date range.', statuses: REVENUE_STATUSES },
    { type: 'utilization', label: 'Computer utilization', desc: 'Booked hours against available capacity. Defaults to the last 30 days when no dates are chosen.', statuses: [] },
    { type: 'payments', label: 'Payment report', desc: 'All payment attempts for your labs, including failed ones.', statuses: PAYMENT_STATUSES },
    { type: 'monthly', label: 'Monthly business report', desc: 'Bookings, revenue and refunds grouped by month.', statuses: [] }
  ],
  admin: [
    { type: 'bookings', label: 'Platform booking report', desc: 'Every booking across all computer labs and owners.', statuses: BOOKING_STATUSES },
    { type: 'users', label: 'User registration report', desc: 'Registered users and lab owners with account status.', statuses: USER_STATUSES },
    { type: 'labs', label: 'Lab registration report', desc: 'All computer labs with approval status, city and pricing.', statuses: LAB_STATUSES },
    { type: 'revenue', label: 'Revenue report', desc: 'Successful and refunded payments across the platform.', statuses: REVENUE_STATUSES },
    { type: 'payments', label: 'Payment report', desc: 'Every payment attempt across the platform.', statuses: PAYMENT_STATUSES }
  ]
};

const fmtDateTime = (v) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const STATUS_LABELS = {
  created: 'Pending', succeeded: 'Successful', failed: 'Failed', refunded: 'Refunded', paid: 'Paid',
  pending: 'Pending', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', rejected: 'Rejected',
  active: 'Active', inactive: 'Inactive', approved: 'Approved'
};
const humanStatus = (s) => STATUS_LABELS[s] || String(s).replace(/_/g, ' ');

// Formats a report cell/summary value according to the column/summary format hint.
export function formatReportValue(value, format) {
  if (value === null || value === undefined || value === '') return '—';
  if (format === 'money') return money(value);
  if (format === 'percent') return `${value}%`;
  if (format === 'hours') return `${value} h`;
  return String(value);
}

// Pure report renderer (also used by SSR tests).
export function ReportPreview({ report }) {
  if (!report) return null;
  const f = report.filters || {};
  const meta = [];
  if (f.from || f.to) meta.push(`Dates: ${f.from || 'start'} → ${f.to || 'today'}`);
  if (f.effectiveFrom || f.effectiveTo) meta.push(`Period used: ${f.effectiveFrom} → ${f.effectiveTo}`);
  if (f.status) meta.push(`Status: ${humanStatus(f.status)}`);
  if (f.labName) meta.push(`Lab: ${f.labName}`);
  if (f.note) meta.push(f.note);
  const rows = report.rows || [];
  const columns = report.columns || [];
  return <article className="p6-report" aria-label={report.title}>
    <header className="p6-report-head">
      <div><span className="p6-report-scope">{String(report.scope || '').toUpperCase()} REPORT</span><h2>{report.title}</h2><p>{meta.length ? meta.join(' · ') : 'No filters applied'}</p></div>
      <div className="p6-report-gen"><b>Lab<span>Nova</span></b><small>Generated {fmtDateTime(report.generatedAt)}</small></div>
    </header>
    {!!report.summary?.length && <div className="p6-summary">
      {report.summary.map((s, i) => <div className="p6-summary-item" key={i}><small>{s.label}</small><b>{formatReportValue(s.value, s.format)}</b></div>)}
    </div>}
    <div className="p3-scroll">
      <table className="p6-report-table">
        <thead><tr>{columns.map((c) => <th key={c.key} className={c.align === 'right' ? 'p6-r' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.length ? rows.map((row, ri) => <tr key={ri}>{columns.map((c) => <td key={c.key} className={c.align === 'right' ? 'p6-r' : ''}>{formatReportValue(row[c.key], c.format)}</td>)}</tr>)
            : <tr><td colSpan={Math.max(1, columns.length)} className="p6-empty-cell">No records match these filters.</td></tr>}
        </tbody>
      </table>
    </div>
    <footer className="p6-report-foot"><span>LabNova reports · data from live database records</span><span>{rows.length} row{rows.length === 1 ? '' : 's'}</span></footer>
  </article>;
}

const blankFilters = () => ({ from: '', to: '', status: '', lab: '' });
const clean = (f) => ({ from: f.from, to: f.to, status: f.status, ...(f.lab ? { lab: f.lab } : {}) });

export default function ReportsPage() {
  const { user } = useAuth();
  const role = REPORTS[user.role] ? user.role : 'user';
  const list = REPORTS[role];
  const [search] = useSearchParams();
  const wanted = search.get('type');
  const initialType = wanted && list.some((r) => r.type === wanted) ? wanted : list[0].type;
  const [type, setType] = useState(initialType);
  const [form, setForm] = useState(blankFilters());
  const [applied, setApplied] = useState(blankFilters());
  const [expBusy, setExpBusy] = useState(''); const [expErr, setExpErr] = useState('');
  const meta = list.find((r) => r.type === type) || list[0];
  const labs = useFetch(() => (role === 'owner' ? api('/labs/mine') : Promise.resolve({ data: [] })), [role]);
  const { data, loading, error, reload } = useFetch(() => api(`/reports/${role}`, { params: { type, ...clean(applied) } }), [role, type, applied]);
  const report = data?.data;

  const chooseType = (next) => { if (next === type) return; setType(next); const b = blankFilters(); setForm(b); setApplied(b); setExpErr(''); };
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form }); };
  const clear = () => { const b = blankFilters(); setForm(b); setApplied(b); };
  const exportAs = async (format) => {
    setExpBusy(format); setExpErr('');
    try {
      const dateTag = report?.filters?.effectiveTo || report?.filters?.to || applied.to || new Date().toISOString().slice(0, 10);
      await downloadFile(`/reports/${role}`, `LabNova-${role}-${type}-${dateTag}.${format}`, { type, ...clean(applied), format });
    } catch (x) { setExpErr(x.message); } finally { setExpBusy(''); }
  };

  return <Shell title="Reports" subtitle="Business reports for your account with CSV, PDF and print export">
    <div className="p3-tabs p5-tabs p6-no-print" role="tablist" aria-label="Report type">
      {list.map((r) => <button type="button" key={r.type} role="tab" aria-selected={type === r.type} className={type === r.type ? 'on' : ''} onClick={() => chooseType(r.type)}>{r.label}</button>)}
    </div>
    <p className="p5-muted p6-no-print" style={{ marginTop: 0 }}>{meta.desc}</p>
    <form className="p3-card p6-no-print" onSubmit={apply}>
      <div className="p5-filters">
        <Field label="From date"><input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></Field>
        <Field label="To date"><input type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></Field>
        {meta.statuses.length > 0 && <Field label="Status"><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="">All statuses</option>{meta.statuses.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        {role === 'owner' && <Field label="Lab"><select value={form.lab} onChange={(e) => setForm({ ...form, lab: e.target.value })}><option value="">All my labs</option>{(labs.data?.data || []).map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}</select></Field>}
      </div>
      <div className="p6-filter-actions">
        <button className="btn btn-primary" type="submit">Apply filters</button>
        <button className="btn btn-outline" type="button" onClick={clear}>Clear filters</button>
      </div>
    </form>
    <div className="p6-report-actions p6-no-print">
      <span className="p5-muted">Export the report below as a file or print it.</span>
      <div className="p5-row-actions">
        <button className="btn btn-primary" type="button" onClick={() => exportAs('csv')} disabled={!!expBusy || loading || !report}><FileSpreadsheet size={15} /> {expBusy === 'csv' ? 'Preparing…' : 'Download CSV'}</button>
        <button className="btn btn-outline" type="button" onClick={() => exportAs('pdf')} disabled={!!expBusy || loading || !report}><FileDown size={15} /> {expBusy === 'pdf' ? 'Preparing…' : 'Download PDF'}</button>
        <button className="btn btn-outline" type="button" onClick={() => window.print()} disabled={!report}><Printer size={15} /> Print</button>
      </div>
    </div>
    <ErrorBox message={expErr} />
    {loading && !report ? <Skeleton rows={4} /> : error ? <ErrorBox message={error} onRetry={reload} /> : report ? <ReportPreview report={report} /> : null}
  </Shell>;
}
