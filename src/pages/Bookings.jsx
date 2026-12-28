import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, money, paymentStatusLabel, providerLabel } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import Shell from '../components/Shell';
import { Skeleton, EmptyState, ErrorBox, Success, Badge, ConfirmDialog, StarRating, Field, useFetch } from '../components/ui';

const TABS = [['all', 'All'], ['upcoming', 'Upcoming'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['pending', 'Pending']];
const tabParams = (applied) => {
  const params = {};
  if (applied.tab === 'upcoming') params.scope = 'upcoming';
  else if (applied.tab === 'completed') params.scope = 'completed';
  else if (applied.tab === 'cancelled') params.scope = 'cancelled';
  else if (applied.tab === 'pending') params.status = 'pending';
  if (applied.from) params.from = applied.from;
  if (applied.to) params.to = applied.to;
  return params;
};

export function Bookings() {
  const loc = useLocation();
  const [tab, setTab] = useState('all');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [applied, setApplied] = useState({ tab: 'all', from: '', to: '' });
  const { data, loading, error, reload } = useFetch(() => api('/bookings/mine', { params: tabParams(applied) }), [applied.tab, applied.from, applied.to]);
  const summary = useFetch(() => api('/bookings/summary'), []);
  const [cancelId, setCancelId] = useState(null); const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(loc.state?.flash || ''); const [err, setErr] = useState('');

  const selectTab = (next) => { setTab(next); setApplied({ tab: next, from, to }); };
  const applyDates = (e) => { e.preventDefault(); setApplied({ tab, from, to }); };
  const clearFilters = () => { setTab('all'); setFrom(''); setTo(''); setApplied({ tab: 'all', from: '', to: '' }); };
  const cancel = async () => {
    setBusy(true); setErr('');
    try { await api(`/bookings/${cancelId}/cancel`, { method: 'PATCH' }); setMsg('Booking cancelled.'); setCancelId(null); reload(); summary.reload(); }
    catch (e) { setErr(e.message); setCancelId(null); }
    finally { setBusy(false); }
  };

  const counts = summary.data?.data;
  const tabCount = (key) => {
    if (!counts) return '';
    if (key === 'all') return counts.total;
    if (key === 'upcoming') return counts.upcoming;
    return counts.counts?.[key] ?? 0;
  };

  return <Shell title="My bookings" subtitle="Upcoming, completed and cancelled bookings in one place">
    <Success message={msg} /><ErrorBox message={err || error} onRetry={reload} />
    <div className="p3-tabs p5-tabs" role="tablist" aria-label="Booking filters">
      {TABS.map(([key, label]) => <button type="button" role="tab" aria-selected={applied.tab === key} key={key} className={applied.tab === key ? 'on' : ''} onClick={() => selectTab(key)}>{label}{summary.data ? ` (${tabCount(key)})` : ''}</button>)}
    </div>
    <form className="p3-card" onSubmit={applyDates}>
      <div className="p5-filters">
        <Field label="From date"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field>
        <Field label="To date"><input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field>
        <div className="p5-filter-actions" style={{ gridColumn: 'span 2', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="submit">Apply dates</button>
          <button className="btn btn-outline" type="button" onClick={clearFilters}>Clear filters</button>
        </div>
      </div>
    </form>
    {loading ? <Skeleton /> : data && (data.data.length ? <div className="p3-card p3-scroll"><table className="p3-table"><thead><tr><th>Lab</th><th>When</th><th>Amount</th><th>Status</th><th>Payment</th><th>Actions</th></tr></thead><tbody>
      {data.data.map(b => <tr key={b._id}><td>{b.lab?.name}<small className="p5-meta">{b.lab?.city}</small></td><td>{b.date}<small className="p5-meta">{b.startTime}–{b.endTime}</small></td><td>{money(b.amount)}</td><td><Badge value={b.status} /></td><td><Badge value={b.paymentStatus} /></td>
        <td><div className="p5-row-actions"><Link className="btn btn-outline" to={`/bookings/${b._id}`}>View details</Link>
          {b.status === 'confirmed' && b.paymentStatus === 'unpaid' && <Link className="btn btn-primary" to={`/payment/${b._id}`}>Pay</Link>}
          {['pending', 'confirmed'].includes(b.status) && <button className="btn btn-outline" type="button" onClick={() => setCancelId(b._id)}>Cancel</button>}
        </div></td></tr>)}</tbody></table></div>
      : <EmptyState title={applied.tab === 'all' ? 'No bookings yet' : `No ${applied.tab} bookings`} text={applied.tab === 'all' ? 'Browse labs and send your first booking request.' : 'Try a different filter or date range.'} action={applied.tab === 'all' ? <Link className="btn btn-primary" to="/explore">Browse labs</Link> : <button className="btn btn-outline" onClick={clearFilters}>Clear filters</button>} />)}
    <ConfirmDialog open={!!cancelId} title="Cancel this booking?" text="This cannot be undone. Cancellation is not allowed within 2 hours of the start time for customers. If the booking was paid, the payment is refunded: gateway payments are refunded through Razorpay, and test-mode payments are only marked refunded." confirmLabel="Cancel booking" busy={busy} onConfirm={cancel} onCancel={() => setCancelId(null)} />
  </Shell>;
}

const charge = (b, payment) => payment?.transactionReference;
const checkInAtLine = (v) => (v ? `Checked in: ${new Date(v).toLocaleString()}` : '');

// Booking details, status tracking, QR and review submission.
export function BookingDetail() {
  const { id } = useParams(); const { user } = useAuth();
  const { data, loading, error, reload } = useFetch(() => api(`/bookings/${id}`), [id]);
  const b = data?.data; const existingReview = data?.review;
  const session = data?.session || {};
  const sessStatus = b ? (session.sessionStatus || b.sessionStatus || 'scheduled') : 'scheduled';
  const checkedInAt = session.checkedInAt || b?.checkedInAt || null;
  const windowInfo = session.checkInWindow || null;
  const sessionLabels = { scheduled: 'Upcoming', active: 'Active', completed: 'Completed' };
  const showQr = b && b.status === 'confirmed' && b.paymentStatus === 'paid' && user.role === 'user';
  const qr = useFetch(() => showQr ? api(`/bookings/${id}/qr`) : Promise.resolve(null), [id, showQr]);
  const [rev, setRev] = useState({ rating: 5, comment: '' });
  const [m, setM] = useState(''); const [e, setE] = useState('');
  const [rvM, setRvM] = useState(''); const [rvE, setRvE] = useState(''); const [rvBusy, setRvBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false); const [cancelBusy, setCancelBusy] = useState(false);

  const submitReview = async (ev) => {
    ev.preventDefault(); setRvE(''); setRvM(''); setRvBusy(true);
    try { await api('/reviews', { method: 'POST', body: { bookingId: id, rating: Number(rev.rating), comment: rev.comment } }); setRvM('Thanks! Your review was submitted.'); reload(); }
    catch (x) { setRvE(x.message); } finally { setRvBusy(false); }
  };
  const cancelBooking = async () => {
    setCancelBusy(true); setE(''); setM('');
    try { await api(`/bookings/${id}/cancel`, { method: 'PATCH' }); setM('Booking cancelled.'); setCancelOpen(false); reload(); }
    catch (x) { setE(x.message); setCancelOpen(false); } finally { setCancelBusy(false); }
  };

  const timeline = b ? [
    { label: 'Request submitted', text: new Date(b.createdAt).toLocaleString(), done: true },
    { label: b.status === 'rejected' ? 'Rejected by lab owner' : (['confirmed', 'completed'].includes(b.status) || b.paymentStatus === 'paid') ? 'Approved by lab owner' : 'Awaiting lab owner approval', done: b.status !== 'pending', text: b.status === 'pending' ? 'The lab owner will review your request.' : '' },
    ...(b.status !== 'rejected' && b.status !== 'cancelled' ? [{ label: b.paymentStatus === 'paid' ? 'Payment completed' : b.paymentStatus === 'refunded' ? 'Payment refunded' : 'Payment pending', done: ['paid', 'refunded'].includes(b.paymentStatus), text: charge(b, data.payment) ? `${providerLabel(data.payment.provider)} · Reference: ${data.payment.transactionReference}` : (b.paymentStatus === 'unpaid' && b.status === 'confirmed' ? 'Pay after approval to unlock your check-in QR.' : '') }] : []),
    ...(['confirmed', 'completed'].includes(b.status) ? [{ label: sessStatus === 'completed' ? 'Session completed' : sessStatus === 'active' ? 'Session in progress' : checkedInAt ? 'Checked in — session upcoming' : 'Lab session', done: sessStatus === 'completed' || sessStatus === 'active' || !!checkedInAt, text: [checkInAtLine(checkedInAt), session.sessionStartedAt ? `Started: ${new Date(session.sessionStartedAt).toLocaleString()}` : '', session.sessionCompletedAt ? `Completed: ${new Date(session.sessionCompletedAt).toLocaleString()}` : ''].filter(Boolean).join(' · ') }] : []),
    { label: b.status === 'cancelled' ? 'Booking cancelled' : b.status === 'rejected' ? 'Booking rejected' : b.status === 'completed' ? 'Booking completed' : 'Usage & completion', done: ['completed', 'cancelled', 'rejected'].includes(b.status), text: b.checkedInAt ? `Checked in: ${new Date(b.checkedInAt).toLocaleString()}` : '' }
  ] : [];

  return <Shell title="Booking details" subtitle="Status tracking, payment and check-in">
    {loading ? <Skeleton /> : <><ErrorBox message={error} onRetry={reload} /><Success message={m} /><ErrorBox message={e} />{b && <div className="p3-detail">
      <div>
        <div className="p3-card">
          <div className="p5-row-actions" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>{b.lab?.name}</h3>
            <span className="p5-row-actions"><Badge value={b.status} /><Badge value={b.paymentStatus} /></span>
          </div>
          <p className="p5-muted">{b.lab?.address}, {b.lab?.city}</p>
          <p><b>{b.date}</b>, {b.startTime}–{b.endTime} · {b.quantity} computer(s): {b.computers?.map(c => (typeof c === 'string' ? c : c.computerNumber)).join(', ') || 'Not assigned yet'}</p>
          {!!b.computers?.length && b.computers.some(c => typeof c === 'object') && <ul className="p5-muted" style={{ margin: '0 0 10px', paddingLeft: 18, lineHeight: 1.7 }}>
            {b.computers.filter(c => typeof c === 'object').map(c => <li key={c._id || c.computerNumber}><b>{c.computerNumber}</b> — {[c.processor, c.ramGB ? `${c.ramGB}GB RAM` : '', c.storageGB ? `${c.storageGB}GB storage` : '', c.operatingSystem].filter(Boolean).join(' · ') || 'Specs not listed'}</li>)}
          </ul>}
          <p>Purpose: {b.purpose}</p>
          <p>Amount: <b>{money(b.amount)}</b></p>
          {data.payment && <p className="p5-muted">Payment ({providerLabel(data.payment.provider)}): Reference {data.payment.transactionReference}</p>}
          {data.invoice && <p className="p5-muted">Invoice: <Link to={`/invoices/${data.invoice._id}`}><b>{data.invoice.invoiceNumber}</b></Link> · {data.invoice.paymentStatus === 'refunded' ? 'Refunded' : 'Paid'} · {money(data.invoice.totalAmount)}</p>}
          <div className="p3-row">
            <button className="btn btn-outline" type="button" onClick={() => window.print()}>Print / save as PDF</button>
            {data.invoice && <Link className="btn btn-outline" to={`/invoices/${data.invoice._id}`}>View invoice</Link>}
            {b.status === 'confirmed' && b.paymentStatus === 'unpaid' && user.role === 'user' && <Link className="btn btn-primary" to={`/payment/${b._id}`}>Pay now</Link>}
            {['pending', 'confirmed'].includes(b.status) && <button className="btn btn-outline" type="button" onClick={() => setCancelOpen(true)}>Cancel booking</button>}
          </div>
        </div>
        <div className="p3-card">
          <h3>Status tracking</h3>
          <ul className="p5-timeline">{timeline.map((s, i) => <li key={i} className={s.done ? 'done' : ''}><i /><div><b>{s.label}</b>{s.text && <small>{s.text}</small>}</div></li>)}</ul>
        </div>
        {!!data.payments?.length && <div className="p3-card">
          <h3>Payment history</h3>
          <div className="p3-scroll"><table className="p3-table">
            <thead><tr><th>Date</th><th>Reference</th><th>Amount</th><th>Status</th><th>Provider</th></tr></thead>
            <tbody>{data.payments.map(p => <tr key={p._id}>
              <td>{new Date(p.paidAt || p.createdAt).toLocaleDateString()}</td>
              <td>{p.transactionReference}{p.failureReason && <small className="p5-meta">{p.failureReason}</small>}{p.refundReference && <small className="p5-meta">Refund: {p.refundReference}</small>}</td>
              <td>{money(p.amount)}</td>
              <td><Badge value={paymentStatusLabel(p.status)} /></td>
              <td>{providerLabel(p.provider)}</td>
            </tr>)}</tbody>
          </table></div>
        </div>}
        {b.status === 'completed' && user.role === 'user' && (existingReview ? <div className="p3-card">
          <h3>Your review</h3>
          <StarRating value={existingReview.rating} label="Your rating" />
          {existingReview.comment && <p className="p5-muted" style={{ marginTop: 8 }}>{existingReview.comment}</p>}
          {existingReview.status === 'hidden' && <p className="p5-muted">This review is hidden by moderation.</p>}
        </div> : <form className="p3-card" onSubmit={submitReview} style={{ display: 'grid', gap: 10 }}>
          <h3>Leave a review</h3>
          <div className="p3-field">Star rating<StarRating value={rev.rating} onChange={(rating) => setRev({ ...rev, rating })} label="Star rating" /></div>
          <Field label="Written review"><textarea className="p3-input" rows="3" maxLength="1000" value={rev.comment} onChange={x => setRev({ ...rev, comment: x.target.value })} placeholder="How was your experience?" /></Field>
          <ErrorBox message={rvE} /><Success message={rvM} />
          <button className="btn btn-primary" disabled={rvBusy}>{rvBusy ? 'Submitting…' : 'Submit review'}</button>
        </form>)}
      </div>
      <div>
        {showQr && <div className="p3-card p3-qr"><h3>Check-in QR</h3>{qr.loading ? <Skeleton rows={1} /> : qr.data ? <><img src={qr.data.data.qrImage} alt="Booking QR code" /><div className="p5-row-actions" style={{ margin: '10px 0 6px' }}><Badge value={checkedInAt ? 'checked_in' : 'not_checked_in'} /></div><p className="p5-muted">Show this to the lab owner. It contains no personal data.</p>{checkedInAt ? <p className="p5-muted">Checked in on {new Date(checkedInAt).toLocaleString()}.</p> : windowInfo && <p className="p5-muted">Check-in opens {windowInfo.opensAtLocal} and closes {windowInfo.closesAtLocal}.</p>}</> : <ErrorBox message={qr.error} />}</div>}
        {b && <div className="p3-card"><h3>Check-in &amp; session</h3>
          <div className="p5-row-actions" style={{ marginBottom: 4 }}><Badge value={checkedInAt ? 'checked_in' : 'not_checked_in'} /><Badge value={sessStatus} /></div>
          <div className="p7-detail-kv">
            <div><span>Check-in status</span><b>{checkedInAt ? new Date(checkedInAt).toLocaleString() : 'Not checked in yet'}</b></div>
            <div><span>Session</span><b>{sessionLabels[sessStatus] || sessStatus}</b></div>
            <div><span>Session started</span><b>{session.sessionStartedAt ? new Date(session.sessionStartedAt).toLocaleString() : '—'}</b></div>
            <div><span>Session completed</span><b>{session.sessionCompletedAt ? new Date(session.sessionCompletedAt).toLocaleString() : '—'}</b></div>
            {windowInfo && <div><span>Check-in window</span><b>{windowInfo.opensAtLocal} → {windowInfo.closesAtLocal}</b></div>}
            <div><span>Assigned computers</span><b>{b.computers?.map(c => (typeof c === 'string' ? c : c.computerNumber)).join(', ') || 'Not assigned yet'}</b></div>
          </div>
        </div>}
        <div className="p3-card"><h3>Booking information</h3>
          <p className="p5-muted">Created: {new Date(b.createdAt).toLocaleString()}</p>
          {b.owner && <p className="p5-muted">Lab owner: {typeof b.owner === 'object' ? (b.owner.name || '—') : '—'}</p>}
          {user.role === 'user' && ['pending', 'confirmed'].includes(b.status) && <p className="p5-muted">Cancellation rule: bookings cannot be cancelled within 2 hours of the start time.</p>}
          <p className="p5-muted"><Link to="/payments">Payment history</Link> · <Link to="/invoices">Invoices</Link> · <Link to="/reports?type=bookings">Reports</Link></p>
        </div>
      </div>
    </div>}</>}
    <ConfirmDialog open={cancelOpen} title="Cancel this booking?" text="This cannot be undone. Cancellation is not allowed within 2 hours of the start time for customers. If the booking was paid, the payment is refunded: gateway payments are refunded through Razorpay, and test-mode payments are only marked refunded." confirmLabel="Cancel booking" busy={cancelBusy} onConfirm={cancelBooking} onCancel={() => setCancelOpen(false)} />
  </Shell>;
}

let razorpayLoader = null;
const loadRazorpay = () => {
  if (typeof window !== 'undefined' && window.Razorpay) return Promise.resolve();
  if (razorpayLoader) return razorpayLoader;
  razorpayLoader = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.async = true;
    s.onload = () => { razorpayLoader = null; resolve(); };
    s.onerror = () => { razorpayLoader = null; reject(new Error('Could not load the payment gateway. Check your internet connection and try again.')); };
    document.body.appendChild(s);
  });
  return razorpayLoader;
};

export function Payment() {
  const { id } = useParams(); const { user } = useAuth();
  const { data, loading, error, reload } = useFetch(() => api(`/bookings/${id}`), [id]);
  const cfg = useFetch(() => api('/payments/config'), []);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [note, setNote] = useState(''); const [result, setResult] = useState(null);
  const b = data?.data; const config = cfg.data?.data;
  const resultPayment = result?.data || null;
  const invoice = result?.invoice || data?.invoice || null;
  const paid = b?.paymentStatus === 'paid' || resultPayment?.status === 'succeeded';
  const refunded = b?.paymentStatus === 'refunded';
  const reference = resultPayment?.transactionReference || data?.payment?.transactionReference || '';

  const payTest = async () => {
    setBusy(true); setErr(''); setNote('');
    try { const r = await api('/payments/simulate-success', { method: 'POST', body: { bookingId: id } }); setResult(r); reload(); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  };

  // Real gateway checkout: the order is created on the server and the result is
  // verified on the server (signature + payment status/amount) before it is recorded.
  const startGateway = async () => {
    setBusy(true); setErr(''); setNote('');
    try {
      const order = await api('/payments/order', { method: 'POST', body: { bookingId: id } });
      const o = order.data;
      if (!o?.gatewayConfigured) {
        setBusy(false);
        if (o?.testMode) setNote('The payment gateway is not configured yet. Test mode is available below.');
        else setErr('Online payments are not configured yet.');
        return;
      }
      await loadRazorpay();
      const rzp = new window.Razorpay({
        key: o.publicKey, amount: o.amount, currency: o.currency || 'INR', name: 'LabNova',
        description: `${b?.lab?.name || 'Computer lab'} · ${b?.date || ''} ${b?.startTime || ''}–${b?.endTime || ''}`,
        order_id: o.orderId,
        prefill: { name: user?.name || '', email: user?.email || '', contact: user?.phone || '' },
        notes: { bookingId: id }, theme: { color: '#6d1a2e' },
        handler: async (resp) => {
          setNote('');
          try {
            const v = await api('/payments/verify', { method: 'POST', body: { bookingId: id, razorpay_order_id: resp.razorpay_order_id, razorpay_payment_id: resp.razorpay_payment_id, razorpay_signature: resp.razorpay_signature } });
            setResult(v); reload();
          } catch (x) { setErr(x.message); } finally { setBusy(false); }
        },
        modal: { ondismiss: () => { setBusy(false); setNote('Payment window closed. No payment was recorded — you can try again.'); } }
      });
      rzp.on('payment.failed', (r) => { setErr(r?.error?.description || 'Payment failed. No money was recorded. You can try again.'); setBusy(false); });
      rzp.open();
    } catch (x) { setErr(x.message); setBusy(false); }
  };

  return <Shell title="Payment" subtitle={config?.gatewayConfigured ? 'Secure checkout' : 'Complete payment for your booking'}>
    <ErrorBox message={error} onRetry={reload} />
    {loading && !b ? <Skeleton rows={2} /> : b && <div className="p3-card p6-pay-card">
      <h3>{b.lab?.name}</h3>
      <p className="p5-muted">{b.date} · {b.startTime}–{b.endTime} · {b.quantity} computer(s)</p>
      <p className="p6-pay-amount">{money(b.amount)}</p>
      <div className="p5-row-actions" style={{ marginBottom: 10 }}><Badge value={b.status} /><Badge value={b.paymentStatus} /></div>
      <ErrorBox message={err} />
      {refunded ? <div className="p6-note">This booking payment was refunded. Contact the lab owner if you have questions.</div>
        : paid ? <>
          <Success message="Payment successful — your booking is confirmed." />
          {reference && <p className="p5-muted">Payment reference: <b>{reference}</b></p>}
          {invoice && <p className="p5-muted">Invoice: {invoice._id ? <Link to={`/invoices/${invoice._id}`}><b>{invoice.invoiceNumber || 'View invoice'}</b></Link> : <b>{invoice.invoiceNumber}</b>}</p>}
          <div className="p3-row">
            <Link className="btn btn-primary" to={`/bookings/${id}`}>View booking confirmation &amp; QR</Link>
            {invoice?._id && <Link className="btn btn-outline" to={`/invoices/${invoice._id}`}>View invoice</Link>}
            <Link className="btn btn-outline" to="/payments">Payment history</Link>
          </div>
        </>
        : b.status !== 'confirmed' ? <div className="p6-note">{['cancelled', 'rejected'].includes(b.status) ? 'This booking is no longer active, so payment is not available.' : 'Waiting for the lab owner to approve this booking. You can pay once it is approved.'}</div>
        : !config ? <Skeleton rows={1} />
        : config.gatewayConfigured ? <>
          <p className="p5-muted">You will complete payment on Razorpay&apos;s secure checkout. Card, UPI and bank details are entered only on the payment provider&apos;s page and are never stored by LabNova.</p>
          {config.provider === 'razorpay_test' && <div className="p6-note">Razorpay is in test mode — no real money is charged.</div>}
          {note && <div className="p6-note" role="status">{note}</div>}
          <button className="btn btn-primary p6-pay-btn" type="button" onClick={startGateway} disabled={busy}>{busy ? 'Opening secure checkout…' : `Pay ${money(b.amount)} securely`}</button>
          <p className="p5-muted" style={{ marginTop: 10 }}>Payment is verified on the LabNova server before it is recorded. If verification fails, no payment is marked successful.</p>
        </>
        : config.testMode ? <>
          <div className="p6-note">The payment gateway is not configured. <b>Test mode</b> is enabled: no real money is charged and no live payment is simulated as a real transaction.</div>
          {note && <div className="p6-note" role="status">{note}</div>}
          <button className="btn btn-primary p6-pay-btn" type="button" onClick={payTest} disabled={busy}>{busy ? 'Processing…' : `Pay ${money(b.amount)} (test mode)`}</button>
        </>
        : <>
          <div className="p6-note">Online payments are not configured yet. No payment has been recorded — please follow up with the lab owner.</div>
          {note && <div className="p6-note" role="status">{note}</div>}
        </>}
    </div>}
  </Shell>;
}
