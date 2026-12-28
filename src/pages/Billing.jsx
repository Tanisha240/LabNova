// Phase 6 billing: payment history, invoices, invoice viewer and printable invoice document.
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download, Printer } from 'lucide-react';
import { api, money, fetchBlob, saveBlob, paymentStatusLabel, providerLabel, isTestProvider } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import Shell from '../components/Shell';
import { Skeleton, EmptyState, ErrorBox, Success, Field, Badge, ConfirmDialog, useFetch } from '../components/ui';

const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtDateTime = (v) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

// Clean, professional invoice layout (mirrors the server-rendered PDF).
export function InvoiceDocument({ invoice }) {
  if (!invoice) return null;
  const inv = invoice;
  const refunded = inv.paymentStatus === 'refunded';
  const statusText = inv.paymentStatusLabel || (refunded ? 'Refunded' : 'Paid');
  const testMode = isTestProvider(inv.provider);
  const bd = inv.bookingDetails || {};
  const c = inv.customer || {};
  const l = inv.labDetails || {};
  const computers = Array.isArray(bd.computers) ? bd.computers.filter(Boolean) : [];
  const bookingId = inv.booking && typeof inv.booking === 'object' ? (inv.booking._id || '') : (inv.booking || '');
  return <article className="p6-invoice" aria-label={`Invoice ${inv.invoiceNumber}`}>
    <header className="p6-inv-head">
      <div className="p6-inv-brand"><span className="p6-inv-logo">LN</span><div><b>Lab<span>Nova</span></b><small>Discover. Book. Use. Manage.</small></div></div>
      <div className="p6-inv-title"><small>INVOICE</small><b>{inv.invoiceNumber}</b></div>
    </header>
    {refunded && <div className="p6-inv-refund"><b>Refunded</b><span>{inv.refundedAt ? `Refunded on ${fmtDate(inv.refundedAt)}` : 'This payment was refunded.'}{inv.refundReference ? ` · Refund reference: ${inv.refundReference}` : ''}</span></div>}
    <div className="p6-inv-meta">
      <div><small>Invoice number</small><b>{inv.invoiceNumber}</b></div>
      <div><small>Issued on</small><b>{fmtDate(inv.issuedAt)}</b></div>
      <div><small>Payment status</small><b><Badge value={statusText} /></b></div>
      <div><small>Transaction reference</small><b>{inv.transactionReference || '—'}</b></div>
      <div><small>Payment provider</small><b>{providerLabel(inv.provider)}</b></div>
    </div>
    <div className="p6-inv-parties">
      <div><small>Billed to</small><b>{c.name || 'Customer'}</b><span>{c.email || '—'}</span>{c.phone && <span>{c.phone}</span>}</div>
      <div><small>Computer lab</small><b>{l.name || 'Computer lab'}</b>{l.institutionName && <span>{l.institutionName}</span>}<span>{[l.address, l.city, l.state].filter(Boolean).join(', ') || '—'}</span></div>
    </div>
    <div className="p6-inv-booking">
      <div><small>Booking ID</small><b>{bookingId || '—'}</b></div>
      <div><small>Booking date</small><b>{bd.date || '—'}</b></div>
      <div><small>Time</small><b>{bd.startTime && bd.endTime ? `${bd.startTime}–${bd.endTime}` : '—'}</b></div>
      <div><small>Duration</small><b>{bd.durationHours != null ? `${bd.durationHours} hour${Number(bd.durationHours) === 1 ? '' : 's'}` : '—'}</b></div>
      <div><small>Computers</small><b>{bd.quantity ?? (computers.length || '—')}{computers.length ? ` (${computers.join(', ')})` : ''}</b></div>
    </div>
    <div className="p3-scroll">
      <table className="p6-inv-table">
        <thead><tr><th>Description</th><th className="p6-r">Qty</th><th className="p6-r">Unit price</th><th className="p6-r">Amount</th></tr></thead>
        <tbody>{(inv.lineItems || []).map((li, i) => <tr key={i}>
          <td>{li.description}</td><td className="p6-r">{li.quantity}</td><td className="p6-r">{money(li.unitAmount)}</td><td className="p6-r">{money(li.amount)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="p6-inv-totals">
      <div><span>Subtotal</span><b>{money(inv.subtotal)}</b></div>
      {inv.taxConfigured
        ? <div><span>{inv.taxLabel || 'Tax'} ({inv.taxRate}% included)</span><b>{money(inv.taxAmount)}</b></div>
        : <div><span>Taxes</span><b>Not configured</b></div>}
      <div className="p6-inv-grand"><span>{refunded ? 'Total (refunded)' : 'Total'}</span><b>{money(inv.totalAmount)}</b></div>
    </div>
    <footer className="p6-inv-foot">
      {testMode && <p className="p6-inv-test"><b>Test mode payment:</b> no real money was transferred. This invoice is for testing only.</p>}
      <p>This is a system-generated invoice from LabNova. {inv.taxConfigured ? 'Tax amounts are shown only because a tax rate was configured by the platform.' : 'No tax rate is configured for this invoice.'}</p>
    </footer>
  </article>;
}

// ---------------------------------------------------------------------------
// Invoice list (role-scoped on the server: own invoices / owner labs / all)
// ---------------------------------------------------------------------------
const blankInvoiceFilters = () => ({ status: '', from: '', to: '' });
export function InvoicesPage() {
  const { user } = useAuth();
  const [form, setForm] = useState(blankInvoiceFilters());
  const [applied, setApplied] = useState(blankInvoiceFilters());
  const { data, loading, error, reload } = useFetch(() => api('/invoices', { params: applied }), [applied]);
  const [busyId, setBusyId] = useState(''); const [err, setErr] = useState('');
  const rows = data?.data || [];
  const showCustomer = user.role !== 'user';
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form }); };
  const clear = () => { const b = blankInvoiceFilters(); setForm(b); setApplied({ ...b }); };
  const download = async (inv) => {
    setBusyId(inv._id); setErr('');
    try { const blob = await fetchBlob(`/invoices/${inv._id}/pdf`); saveBlob(blob, `${inv.invoiceNumber}.pdf`); }
    catch (x) { setErr(x.message); } finally { setBusyId(''); }
  };
  return <Shell title="Invoices" subtitle={user.role === 'user' ? 'Invoices for your completed payments' : user.role === 'owner' ? 'Invoices for payments to your labs' : 'All invoices across the platform'}>
    <ErrorBox message={err || error} onRetry={reload} />
    <form className="p3-card p6-no-print" onSubmit={apply}>
      <div className="p5-filters p5-filters-3">
        <Field label="Payment status"><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="">All statuses</option><option value="paid">Paid</option><option value="refunded">Refunded</option></select></Field>
        <Field label="From date"><input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></Field>
        <Field label="To date"><input type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></Field>
      </div>
      <div className="p6-filter-actions"><button className="btn btn-primary" type="submit">Apply filters</button><button className="btn btn-outline" type="button" onClick={clear}>Clear filters</button></div>
    </form>
    {loading && !data ? <Skeleton rows={3} /> : rows.length ? <div className="p3-card p3-scroll"><table className="p3-table">
      <thead><tr><th>Invoice</th><th>Issued</th><th>Computer lab</th>{showCustomer && <th>Customer</th>}<th>Booking date</th><th>Amount</th><th>Status</th><th>Reference</th><th className="p6-no-print">Actions</th></tr></thead>
      <tbody>{rows.map((i) => <tr key={i._id}>
        <td><Link to={`/invoices/${i._id}`}><b>{i.invoiceNumber}</b></Link></td>
        <td>{fmtDate(i.issuedAt)}</td>
        <td>{i.labDetails?.name || '—'}</td>
        {showCustomer && <td>{i.customer?.name || '—'}<small className="p5-meta">{i.customer?.email}</small></td>}
        <td>{i.bookingDetails?.date || '—'}</td>
        <td>{money(i.totalAmount)}</td>
        <td><Badge value={i.paymentStatusLabel || i.paymentStatus} /></td>
        <td>{i.transactionReference}</td>
        <td className="p6-no-print"><div className="p5-table-actions">
          <Link className="btn btn-outline" to={`/invoices/${i._id}`}>View</Link>
          <button className="btn btn-outline" type="button" disabled={busyId === i._id} onClick={() => download(i)}>{busyId === i._id ? 'Preparing…' : 'Download PDF'}</button>
        </div></td>
      </tr>)}</tbody>
    </table></div> : <EmptyState title="No invoices yet" text="An invoice is generated automatically for every completed payment." />}
  </Shell>;
}

// ---------------------------------------------------------------------------
// Single invoice: view, download PDF, print
// ---------------------------------------------------------------------------
export function InvoiceView() {
  const { id } = useParams();
  const { data, loading, error, reload } = useFetch(() => api(`/invoices/${id}`), [id]);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const inv = data?.data;
  const download = async () => {
    if (!inv) return;
    setBusy(true); setErr('');
    try { const blob = await fetchBlob(`/invoices/${inv._id}/pdf`); saveBlob(blob, `${inv.invoiceNumber}.pdf`); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return <Shell title="Invoice" subtitle={inv ? `${inv.invoiceNumber} · ${inv.labDetails?.name || 'Computer lab'}` : 'Invoice details'}>
    <div className="p6-actions p6-no-print">
      <Link className="btn btn-outline" to="/invoices"><ArrowLeft size={15} /> All invoices</Link>
      <button className="btn btn-primary" type="button" onClick={download} disabled={busy || !inv}><Download size={15} /> {busy ? 'Preparing…' : 'Download PDF'}</button>
      <button className="btn btn-outline" type="button" onClick={() => window.print()} disabled={!inv}><Printer size={15} /> Print</button>
    </div>
    <ErrorBox message={err} />
    {loading ? <Skeleton rows={4} /> : error ? <ErrorBox message={error} onRetry={reload} /> : inv ? <InvoiceDocument invoice={inv} /> : null}
  </Shell>;
}

// ---------------------------------------------------------------------------
// Payment management: history, filters, transaction details and admin refunds
// ---------------------------------------------------------------------------
const blankPaymentFilters = () => ({ status: '', from: '', to: '' });
const PAYMENT_STATUS_OPTIONS = [['created', 'Pending'], ['succeeded', 'Successful'], ['failed', 'Failed'], ['refunded', 'Refunded']];

export function PaymentsPage() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const isUser = user.role === 'user';
  const [form, setForm] = useState(blankPaymentFilters());
  const [applied, setApplied] = useState(blankPaymentFilters());
  const { data, loading, error, reload } = useFetch(() => api('/payments/mine', { params: applied }), [applied]);
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const [refund, setRefund] = useState(null); const [busy, setBusy] = useState(false);
  const rows = data?.data || [];
  const succeeded = rows.filter((p) => p.status === 'succeeded');
  const pending = rows.filter((p) => p.status === 'created');
  const refunded = rows.filter((p) => p.status === 'refunded');
  const failed = rows.filter((p) => p.status === 'failed');
  const sum = (list) => list.reduce((a, p) => a + (Number(p.amount) || 0), 0);
  const filtered = Boolean(applied.status || applied.from || applied.to);
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form }); };
  const clear = () => { const b = blankPaymentFilters(); setForm(b); setApplied({ ...b }); };
  const doRefund = async () => {
    setBusy(true); setErr(''); setMsg('');
    try { await api(`/payments/${refund._id}/refund`, { method: 'POST', body: {} }); setMsg('Refund recorded.'); setRefund(null); reload(); }
    catch (x) { setErr(x.message); setRefund(null); } finally { setBusy(false); }
  };
  const title = isUser ? 'My payments' : 'Payments';
  const subtitle = isAdmin ? 'All payment transactions across the platform' : user.role === 'owner' ? 'Payment history for bookings at your labs' : 'Payment history for your bookings';
  return <Shell title={title} subtitle={subtitle}>
    <ErrorBox message={err || error} onRetry={reload} /><Success message={msg} />
    <form className="p3-card p6-no-print" onSubmit={apply}>
      <div className="p5-filters p5-filters-3">
        <Field label="Payment status"><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="">All statuses</option>{PAYMENT_STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="From date"><input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></Field>
        <Field label="To date"><input type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></Field>
      </div>
      <div className="p6-filter-actions"><button className="btn btn-primary" type="submit">Apply filters</button><button className="btn btn-outline" type="button" onClick={clear}>Clear filters</button></div>
    </form>
    {data && <div className="dash-stats p5-stats" style={{ marginTop: 14 }}>
      <div className="dash-stat"><small>Completed payments</small><b>{succeeded.length}</b><span className="p5-stat-note">{money(sum(succeeded))}</span></div>
      <div className="dash-stat"><small>Pending payments</small><b>{pending.length}</b><span className="p5-stat-note">{money(sum(pending))}</span></div>
      <div className="dash-stat"><small>Refunded payments</small><b>{refunded.length}</b><span className="p5-stat-note">{money(sum(refunded))}</span></div>
      <div className="dash-stat"><small>Failed payments</small><b>{failed.length}</b><span className="p5-stat-note">{money(sum(failed))}</span></div>
    </div>}
    {loading && !data ? <Skeleton rows={3} /> : data && (rows.length ? <div className="p3-card p3-scroll" style={{ marginTop: 14 }}><table className="p3-table">
      <thead><tr><th>Date</th><th>Reference</th><th>Booking</th>{!isUser && <th>Customer</th>}<th>Amount</th><th>Status</th><th>Provider</th><th>Invoice</th>{isAdmin && <th>Actions</th>}</tr></thead>
      <tbody>{rows.map((p) => {
        const b = p.booking && typeof p.booking === 'object' ? p.booking : null;
        return <tr key={p._id}>
          <td>{fmtDateTime(p.paidAt || p.createdAt)}</td>
          <td>{p.transactionReference}{p.providerPaymentId && <small className="p5-meta">{p.providerPaymentId}</small>}{p.failureReason && <small className="p5-meta">{p.failureReason}</small>}{p.refundReference && <small className="p5-meta">Refund: {p.refundReference}</small>}</td>
          <td>{b ? <><Link to={`/bookings/${b._id}`}>{b.lab?.name || 'Booking'}</Link><small className="p5-meta">{b.date} · {b.startTime}–{b.endTime}</small></> : '—'}</td>
          {!isUser && <td>{p.user?.name || '—'}<small className="p5-meta">{p.user?.email}</small></td>}
          <td>{money(p.amount)}</td>
          <td><Badge value={p.statusLabel || paymentStatusLabel(p.status)} /></td>
          <td>{p.providerLabel || providerLabel(p.provider)}</td>
          <td>{p.invoice ? <Link to={`/invoices/${p.invoice._id}`}>{p.invoice.invoiceNumber}</Link> : '—'}</td>
          {isAdmin && <td><div className="p5-table-actions">
            {p.status === 'succeeded' && <button className="btn btn-outline" type="button" onClick={() => setRefund(p)}>Refund</button>}
            {b && <Link className="btn btn-outline" to={`/bookings/${b._id}`}>Details</Link>}
          </div></td>}
        </tr>;
      })}</tbody>
    </table></div> : <EmptyState title="No payments found" text={filtered ? 'Try a different status or date range.' : 'Payments appear here once a booking is paid.'} action={filtered ? <button className="btn btn-outline" onClick={clear}>Clear filters</button> : undefined} />)}
    <ConfirmDialog open={!!refund} title="Refund this payment?" text={refund ? (isTestProvider(refund.provider) ? 'This test-mode payment will be marked as refunded. No real money is transferred.' : 'The refund will be sent through Razorpay and the booking will be marked refunded.') : ''} confirmLabel="Refund payment" busy={busy} onConfirm={doRefund} onCancel={() => setRefund(null)} />
  </Shell>;
}

export default PaymentsPage;
