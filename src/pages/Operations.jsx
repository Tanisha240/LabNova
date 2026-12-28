import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, ScanLine, Play, CheckCircle, Wrench, Monitor, RefreshCw, QrCode, History } from 'lucide-react';
import { api, money } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import Shell from '../components/Shell';
import { Skeleton, EmptyState, ErrorBox, Success, Field, Badge, useFetch } from '../components/ui';

// Phase 7: smart lab operations — QR check-in, computer allocation, lab sessions,
// maintenance tracking and role-scoped activity history. All rules are enforced on the server.

export const SESSION_LABELS = { scheduled: 'Upcoming', active: 'Active', completed: 'Completed' };
export const RESULT_LABELS = {
  valid: 'Valid booking', already_checked_in: 'Already checked in', expired: 'Expired',
  cancelled: 'Cancelled', completed: 'Completed', invalid: 'Invalid'
};
export const ACTIVITY_OPTIONS = [
  ['booking_confirmed', 'Booking confirmed'], ['booking_rejected', 'Booking rejected'], ['booking_cancelled', 'Booking cancelled'],
  ['qr_verified', 'QR verified'], ['check_in', 'Check-in'], ['session_started', 'Session started'], ['session_completed', 'Session completed'],
  ['computer_assigned', 'Computer assigned'], ['computer_reassigned', 'Computer reallocated'], ['allocation_required', 'Reassignment needed'],
  ['maintenance_created', 'Maintenance opened'], ['maintenance_updated', 'Maintenance updated'], ['maintenance_completed', 'Maintenance completed']
];

const fmt = (v) => { if (!v) return '—'; const d = new Date(v); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(); };
const specLine = (c) => [c.processor, c.ramGB ? `${c.ramGB}GB RAM` : '', c.storageGB ? `${c.storageGB}GB storage` : '', c.operatingSystem].filter(Boolean).join(' · ') || 'Specs not listed';
const computerNames = (list) => (list || []).map((c) => (typeof c === 'string' ? c : c.computerNumber)).filter(Boolean).join(', ');
const canStart = (b) => b && b.status === 'confirmed' && b.paymentStatus === 'paid' && !!b.checkedInAt && (b.sessionStatus || 'scheduled') === 'scheduled';
const canComplete = (b) => b && b.status === 'confirmed' && b.paymentStatus === 'paid' && !!b.checkedInAt && ['active', 'scheduled'].includes(b.sessionStatus || 'scheduled');

// ---------------------------------------------------------------------------
// QR verification result (pure presentational, used by the verify page)
// ---------------------------------------------------------------------------
export function CheckInResult({ data }) {
  if (!data) return null;
  const b = data.booking || {};
  const result = data.result || 'invalid';
  const tone = result === 'valid' ? 'g' : result === 'already_checked_in' ? 'y' : 'r';
  return <div className="p3-card p7-result" aria-live="polite">
    <div className="p7-result-head">
      <span className={`p3-badge p3-${tone}`}>{RESULT_LABELS[result] || result}</span>
      <b>{data.reason}</b>
    </div>
    {data.alreadyCheckedIn && <div className="p7-note">This booking is already checked in — duplicate check-in is blocked.</div>}
    <dl className="p7-kv">
      <div><dt>Lab</dt><dd>{b.lab || '—'}{b.city ? `, ${b.city}` : ''}</dd></div>
      <div><dt>Customer</dt><dd>{b.customer || '—'}</dd></div>
      <div><dt>Date &amp; time</dt><dd>{b.date} · {b.startTime}–{b.endTime}</dd></div>
      <div><dt>Assigned computers</dt><dd>{b.computerDetails?.length
        ? b.computerDetails.map((c) => `${c.computerNumber}${c.processor ? ` — ${specLine(c)}` : ''}`).join('; ')
        : (b.computers?.length ? b.computers.join(', ') : 'Not assigned yet')}</dd></div>
      <div><dt>Booking &amp; payment</dt><dd><Badge value={b.status} /> <Badge value={b.paymentStatus} /></dd></div>
      <div><dt>Check-in status</dt><dd>{data.checkedInAt ? `Checked in at ${fmt(data.checkedInAt)}` : 'Not checked in'}</dd></div>
      <div><dt>Session</dt><dd><Badge value={SESSION_LABELS[b.sessionStatus || 'scheduled'] || b.sessionStatus || 'scheduled'} />{b.sessionStartedAt ? ` · Started ${fmt(b.sessionStartedAt)}` : ''}{b.sessionCompletedAt ? ` · Completed ${fmt(b.sessionCompletedAt)}` : ''}</dd></div>
      {data.checkInWindow && <div><dt>Check-in window</dt><dd>{data.checkInWindow.opensAtLocal} → {data.checkInWindow.closesAtLocal} ({data.checkInWindow.minutesBefore} min before start)</dd></div>}
    </dl>
  </div>;
}

// ---------------------------------------------------------------------------
// QR check-in page: camera scanner + manual code verification (server validated)
// ---------------------------------------------------------------------------
export function VerifyPage() {
  const [token, setToken] = useState('');
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [actBusy, setActBusy] = useState(false);
  const [cam, setCam] = useState({ on: false, starting: false, err: '' });
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);

  const stopCamera = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (streamRef.current) { streamRef.current.getTracks().forEach((t) => t.stop()); streamRef.current = null; }
    if (videoRef.current) videoRef.current.srcObject = null;
    setCam((c) => (c.on || c.starting ? { ...c, on: false, starting: false } : c));
  };
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
  }, []);

  const verifyToken = async (code, checkIn) => {
    const value = String(code ?? token).trim();
    if (!value) { setErr('Enter the booking code from the QR.'); return; }
    setErr(''); setMsg(''); setBusy(true);
    try {
      const r = await api('/ops/checkin/verify', { method: 'POST', body: { code: value, checkIn } });
      setRes(r.data);
      if (checkIn && r.data?.checkedIn) setMsg('Check-in completed on the server.');
    } catch (e) { setRes(null); setErr(e.message); } finally { setBusy(false); }
  };

  const startCamera = async () => {
    setCam({ on: false, starting: true, err: '' });
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCam({ on: false, starting: false, err: 'Camera is not available in this browser. Use manual booking code verification below.' });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play().catch(() => {}); }
      setCam({ on: true, starting: false, err: '' });
      if (typeof window === 'undefined' || typeof window.BarcodeDetector === 'undefined') {
        setCam({ on: true, starting: false, err: 'Live QR detection is not supported in this browser. Scan the QR with any camera app and paste the booking code below.' });
        return;
      }
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const tick = async () => {
        if (!streamRef.current) return;
        try {
          const codes = await detector.detect(videoRef.current);
          const raw = codes?.[0]?.rawValue;
          if (raw) {
            const found = String(raw).trim();
            stopCamera();
            setToken(found);
            setMsg('QR code read from camera — verifying on the server…');
            await verifyToken(found, false);
            return;
          }
        } catch (e) { /* keep scanning */ }
        timerRef.current = setTimeout(tick, 350);
      };
      timerRef.current = setTimeout(tick, 350);
    } catch (e) {
      setCam({ on: false, starting: false, err: 'Camera access was denied or is unavailable. Use manual booking code verification below.' });
    }
  };

  const sessionAct = async (kind) => {
    const id = res?.booking?.id;
    if (!id) return;
    setActBusy(true); setErr(''); setMsg('');
    try {
      const updated = (await api(`/ops/sessions/${id}/${kind}`, { method: 'POST' })).data;
      setRes((prev) => prev ? {
        ...prev, canStartSession: false,
        booking: { ...prev.booking, status: updated.status, sessionStatus: updated.sessionStatus, sessionStartedAt: updated.sessionStartedAt, sessionCompletedAt: updated.sessionCompletedAt }
      } : prev);
      setMsg(kind === 'start' ? 'Session started.' : 'Session completed. The customer was notified.');
    } catch (e) { setErr(e.message); } finally { setActBusy(false); }
  };

  const b = res?.booking;
  const showStart = res?.checkedIn && canStart(b);
  const showComplete = res?.checkedIn && b?.status === 'confirmed' && (b?.sessionStatus || 'scheduled') === 'active';

  return <Shell title="QR check-in" subtitle="Verify the customer's booking QR on the server, then check in and manage the session">
    <div className="p7-scan-grid">
      <div className="p3-card">
        <div className="p5-section-head"><h3><ScanLine size={16} /> Scan booking QR</h3>
          {cam.on && <button type="button" className="btn btn-outline" onClick={stopCamera}>Stop camera</button>}
        </div>
        <div className="p7-camera">
          <video ref={videoRef} muted playsInline className={cam.on ? 'on' : ''} aria-label="QR scanner camera preview" />
          {!cam.on && <div className="p7-camera-empty"><Camera size={26} /><p>Point the camera at the customer&apos;s booking QR code.</p></div>}
        </div>
        {cam.err && <div className="p7-note p7-warn" role="status">{cam.err}</div>}
        <div className="p3-row" style={{ marginTop: 12 }}>
          <button type="button" className="btn btn-dark" onClick={startCamera} disabled={cam.starting || cam.on}><Camera size={15} /> {cam.starting ? 'Opening camera…' : 'Start camera'}</button>
        </div>
        <p className="p5-muted p7-small">The QR contains only a random, single-booking token — never personal information. Check-in rules (status, payment, time window, duplicates) are validated by the server.</p>
      </div>
      <div className="p3-card">
        <div className="p5-section-head"><h3><QrCode size={16} /> Manual booking code</h3></div>
        <Field label="Booking code (48-character token from the QR)">
          <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste or type the code" autoComplete="off" spellCheck="false" />
        </Field>
        <div className="p3-row" style={{ marginTop: 12 }}>
          <button type="button" className="btn btn-primary" onClick={() => verifyToken(token, false)} disabled={busy || !token.trim()}>{busy ? 'Verifying…' : 'Verify booking'}</button>
          <button type="button" className="btn btn-outline" onClick={() => verifyToken(token, true)} disabled={busy || !token.trim()}>Verify &amp; check in</button>
        </div>
        <ErrorBox message={err} /><Success message={msg} />
        <p className="p5-muted p7-small">If the camera is unavailable or the QR cannot be read, enter the booking code manually. Check-in opens shortly before the session starts and closes when the booking ends.</p>
      </div>
    </div>
    {res && <>
      <CheckInResult data={res} />
      {(showStart || showComplete) && <div className="p3-card p7-actions-card">
        <h3>Session actions</h3>
        <div className="p3-row">
          {showStart && <button type="button" className="btn btn-primary" onClick={() => sessionAct('start')} disabled={actBusy}><Play size={15} /> {actBusy ? 'Working…' : 'Start session'}</button>}
          {showComplete && <button type="button" className="btn btn-dark" onClick={() => sessionAct('complete')} disabled={actBusy}><CheckCircle size={15} /> {actBusy ? 'Working…' : 'Complete session'}</button>}
        </div>
        <p className="p5-muted p7-small">Session changes are applied on the server and the customer is notified.</p>
      </div>}
    </>}
  </Shell>;
}

// ---------------------------------------------------------------------------
// Computer allocation panel
// ---------------------------------------------------------------------------
function ComputerAllocator({ bookingId, onClose, onSaved }) {
  const { data, loading, error, reload } = useFetch(() => api(`/ops/bookings/${bookingId}/computers`), [bookingId]);
  const [sel, setSel] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data?.data?.selected) setSel(data.data.selected.map(String)); }, [data]);
  const info = data?.data?.booking;
  const options = data?.data?.options || [];
  const need = info?.quantity || 0;
  const toggle = (id) => setSel((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const save = async () => {
    setErr(''); setMsg(''); setBusy(true);
    try {
      await api(`/ops/bookings/${bookingId}/computers`, { method: 'PATCH', body: { computerIds: sel } });
      setMsg('Computers assigned. The customer has been notified.');
      reload();
      if (onSaved) onSaved();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return <div className="p3-card p7-alloc" role="region" aria-label="Computer allocation">
    <div className="p5-section-head">
      <h3>Assign computers{info ? ` · ${info.lab?.name || ''} · ${info.date} ${info.startTime}–${info.endTime}` : ''}</h3>
      <button type="button" className="btn btn-outline" onClick={onClose}>Close</button>
    </div>
    {loading && !data ? <Skeleton rows={2} /> : data && <>
      <p className="p5-muted p7-small">Select exactly {need} computer{need === 1 ? '' : 's'} ({sel.length} selected). Computers under maintenance, unavailable, or already booked in this time slot cannot be selected.</p>
      <ErrorBox message={error || err} /><Success message={msg} />
      {options.length ? <div className="p7-options">{options.map((c) => {
        const id = String(c._id);
        const checked = sel.includes(id);
        const disabled = !c.availableForSlot && !c.assignedToThis;
        return <label key={id} className={'p7-option' + (checked ? ' on' : '') + (disabled ? ' off' : '')}>
          <input type="checkbox" checked={checked} disabled={disabled} onChange={() => toggle(id)} />
          <span className="p7-option-body">
            <b>{c.computerNumber}</b>
            <small>{specLine(c)}</small>
            <span className="p7-option-meta"><Badge value={c.operationalStatus} />{c.reason && <small>{c.reason}</small>}</span>
          </span>
        </label>;
      })}</div> : <EmptyState title="No computers in this lab" text="Add computers from Labs & computers first." />}
      <div className="p3-row" style={{ marginTop: 12 }}>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy || sel.length !== need}>{busy ? 'Saving…' : 'Save assignment'}</button>
        <span className="p5-muted p7-small">{sel.length !== need ? `Select ${need} computer${need === 1 ? '' : 's'} to save.` : 'Ready to save.'}</span>
      </div>
    </>}
  </div>;
}

// ---------------------------------------------------------------------------
// Lab session management (owner/admin)
// ---------------------------------------------------------------------------
export function OwnerSessions() {
  const [scope, setScope] = useState('upcoming');
  const [lab, setLab] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applied, setApplied] = useState({ scope: 'upcoming', lab: '', from: '', to: '' });
  const labs = useFetch(() => api('/labs/mine'));
  const { data, loading, error, reload } = useFetch(() => api('/ops/sessions', {
    params: {
      scope: applied.scope,
      ...(applied.lab ? { lab: applied.lab } : {}),
      ...(applied.from ? { from: applied.from } : {}),
      ...(applied.to ? { to: applied.to } : {})
    }
  }), [applied]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busyId, setBusyId] = useState('');
  const [allocId, setAllocId] = useState('');
  const rows = data?.data || [];
  const counts = data?.counts || { upcoming: 0, active: 0, completed: 0 };
  const tabs = [['upcoming', 'Upcoming', counts.upcoming], ['active', 'Active', counts.active], ['completed', 'Completed', counts.completed], ['all', 'All', null]];

  const pickScope = (next) => { setScope(next); setApplied({ scope: next, lab, from, to }); };
  const applyFilters = (ev) => { ev.preventDefault(); setApplied({ scope, lab, from, to }); };
  const clearFilters = () => { setScope('upcoming'); setLab(''); setFrom(''); setTo(''); setApplied({ scope: 'upcoming', lab: '', from: '', to: '' }); };
  const sessionAct = async (booking, kind) => {
    setBusyId(booking._id); setErr(''); setMsg('');
    try {
      await api(`/ops/sessions/${booking._id}/${kind}`, { method: 'POST' });
      setMsg(kind === 'start' ? 'Session started. The customer was notified.' : 'Session completed. The customer was notified.');
      reload();
    } catch (x) { setErr(x.message); } finally { setBusyId(''); }
  };

  return <Shell title="Lab sessions" subtitle="Upcoming, active and completed sessions · check-in and computer allocation for your labs">
    <ErrorBox message={err || error} onRetry={reload} /><Success message={msg} />
    <div className="p3-tabs p5-tabs" role="tablist" aria-label="Session scope">
      {tabs.map(([key, label, count]) => <button type="button" role="tab" aria-selected={applied.scope === key} key={key} className={applied.scope === key ? 'on' : ''} onClick={() => pickScope(key)}>{label}{count != null ? ` (${count})` : ''}</button>)}
    </div>
    <form className="p3-card" onSubmit={applyFilters}>
      <div className="p5-filters p5-filters-3">
        <Field label="Lab"><select value={lab} onChange={(e) => setLab(e.target.value)}><option value="">All my labs</option>{(labs.data?.data || []).map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}</select></Field>
        <Field label="From date"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To date"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <div className="p5-filter-actions" style={{ gridColumn: '1 / -1', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="submit">Apply filters</button>
          <button className="btn btn-outline" type="button" onClick={clearFilters}>Clear filters</button>
        </div>
      </div>
    </form>
    {loading && !data ? <Skeleton rows={3} /> : data && (rows.length ? <div className="p3-card p3-scroll"><table className="p3-table">
      <thead><tr><th>Session</th><th>Customer</th><th>Computers</th><th>Check-in</th><th>Session status</th><th>Actions</th></tr></thead>
      <tbody>{rows.map((b) => <tr key={b._id}>
        <td><b>{b.lab?.name || '—'}</b><small className="p5-meta">{b.date} · {b.startTime}–{b.endTime}{b.lab?.city ? ` · ${b.lab.city}` : ''}</small></td>
        <td>{b.user?.name || '—'}<small className="p5-meta">{b.status === 'pending' ? 'Awaiting approval' : b.status}</small></td>
        <td>{computerNames(b.computers) || <span className="p5-muted">Not assigned</span>}
          {['pending', 'confirmed'].includes(b.status) && <div style={{ marginTop: 6 }}><button type="button" className="btn btn-outline" onClick={() => setAllocId(allocId === b._id ? '' : b._id)}>{b.computers?.length ? 'Change computers' : 'Assign computers'}</button></div>}
        </td>
        <td>{b.checkedInAt ? <><Badge value="checked_in" /><small className="p5-meta">{fmt(b.checkedInAt)}</small></> : <Badge value="not_checked_in" />}</td>
        <td><Badge value={b.sessionStatus || 'scheduled'} />{b.sessionStartedAt && <small className="p5-meta">Started {fmt(b.sessionStartedAt)}</small>}{b.sessionCompletedAt && <small className="p5-meta">Completed {fmt(b.sessionCompletedAt)}</small>}</td>
        <td><div className="p5-table-actions">
          {canStart(b) && <button type="button" className="btn btn-primary" onClick={() => sessionAct(b, 'start')} disabled={busyId === b._id}><Play size={14} /> {busyId === b._id ? 'Working…' : 'Start session'}</button>}
          {canComplete(b) && (b.sessionStatus || 'scheduled') === 'active' && <button type="button" className="btn btn-dark" onClick={() => sessionAct(b, 'complete')} disabled={busyId === b._id}><CheckCircle size={14} /> {busyId === b._id ? 'Working…' : 'Complete session'}</button>}
          {b.status === 'confirmed' && b.paymentStatus === 'paid' && !b.checkedInAt && <span className="p5-muted p7-small">Awaiting QR check-in</span>}
          {b.status === 'confirmed' && b.paymentStatus !== 'paid' && <span className="p5-muted p7-small">Awaiting payment</span>}
          {b.status === 'pending' && <span className="p5-muted p7-small">Approve in booking requests</span>}
          <Link className="btn btn-outline" to="/verify">QR check-in</Link>
          <Link className="btn btn-outline" to={`/bookings/${b._id}`}>Details</Link>
        </div></td>
      </tr>)}</tbody>
    </table></div> : <EmptyState title="No sessions in this view" text="Try another tab, lab or date range." action={<button className="btn btn-outline" onClick={clearFilters}>Clear filters</button>} />)}
    {allocId && <ComputerAllocator bookingId={allocId} onClose={() => setAllocId('')} onSaved={reload} />}
  </Shell>;
}

// ---------------------------------------------------------------------------
// Maintenance & computer status overview (owner/admin)
// ---------------------------------------------------------------------------
const blankMaint = () => ({ computer: '', issue: '', maintenanceDate: '', technician: '', repairCost: '', notes: '' });

export function MaintenancePage() {
  const { user } = useAuth();
  const isOwner = user.role === 'owner';
  const [lab, setLab] = useState('');
  const [f, setF] = useState(blankMaint());
  const [refreshKey, setRefreshKey] = useState(0);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const labs = useFetch(() => isOwner ? api('/labs/mine') : api('/admin/labs', { params: { limit: 100 } }), [isOwner]);
  const overview = useFetch(() => lab ? api(`/ops/labs/${lab}/computers/overview`) : Promise.resolve(null), [lab, refreshKey]);
  const records = useFetch(() => api('/maintenance', { params: lab ? { lab } : {} }), [lab, refreshKey]);
  const refresh = () => setRefreshKey((k) => k + 1);
  const ov = overview.data?.data;
  const labRows = labs.data?.data || [];

  const pickLab = (value) => { setLab(value); setF((prev) => ({ ...prev, computer: '' })); };
  const submit = async (ev) => {
    ev.preventDefault(); setErr(''); setMsg(''); setBusy(true);
    try {
      const body = { computer: f.computer, issue: f.issue };
      if (f.maintenanceDate) body.maintenanceDate = f.maintenanceDate;
      if (f.technician.trim()) body.technician = f.technician.trim();
      if (f.repairCost !== '') body.repairCost = Number(f.repairCost);
      if (f.notes.trim()) body.notes = f.notes.trim();
      const r = await api('/maintenance', { method: 'POST', body });
      const a = r.affected || {};
      setMsg(`Maintenance opened for computer ${r.data?.computer?.computerNumber || ''}. ${a.reassigned?.length || 0} booking(s) reallocated automatically, ${a.needsAttention?.length || 0} need attention.`);
      setF(blankMaint());
      refresh();
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  const updateStatus = async (record, status) => {
    setErr(''); setMsg('');
    try {
      await api(`/maintenance/${record._id}`, { method: 'PATCH', body: { status } });
      setMsg(status === 'completed' ? 'Maintenance completed. The computer is available when no other open record exists.' : 'Maintenance status updated.');
      refresh();
    } catch (x) { setErr(x.message); }
  };

  return <Shell title="Maintenance" subtitle="Track computer maintenance, keep statuses accurate and protect existing bookings">
    <ErrorBox message={err || records.error || overview.error} /><Success message={msg} />
    <div className="p3-card">
      <div className="p5-section-head"><h3><Monitor size={16} /> Computer status overview</h3>
        {lab && ov && <span className="p5-muted p7-small">{ov.lab?.name}</span>}
      </div>
      <Field label="Lab"><select value={lab} onChange={(e) => pickLab(e.target.value)}><option value="">Select a lab</option>{labRows.map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}</select></Field>
      {!lab && <p className="p5-muted p7-small">Select a lab to see available, booked, under-maintenance and unavailable computers.</p>}
      {overview.loading && lab && !ov ? <Skeleton rows={2} /> : ov && <>
        <div className="p7-ov-grid">
          <div><small>Total</small><b>{ov.counts.total}</b></div>
          <div><small>Available</small><b>{ov.counts.available}</b></div>
          <div><small>Booked</small><b>{ov.counts.booked}</b></div>
          <div><small>Under maintenance</small><b>{ov.counts.maintenance}</b></div>
          <div><small>Unavailable</small><b>{ov.counts.unavailable}</b></div>
        </div>
        {ov.computers.length ? <div className="p3-scroll"><table className="p3-table">
          <thead><tr><th>Computer</th><th>Specifications</th><th>Status</th><th>Open maintenance</th></tr></thead>
          <tbody>{ov.computers.map((c) => <tr key={c._id}>
            <td><b>{c.computerNumber}</b></td>
            <td>{specLine(c)}</td>
            <td><Badge value={c.operationalStatus} /></td>
            <td>{c.openMaintenance ? <>{c.openMaintenance.issue}<small className="p5-meta">{c.openMaintenance.status} · {fmt(c.openMaintenance.maintenanceDate || c.openMaintenance.createdAt)}</small></> : <span className="p5-muted">—</span>}</td>
          </tr>)}</tbody>
        </table></div> : <EmptyState title="No computers in this lab" text="Add computers from Labs & computers first." />}
      </>}
    </div>
    {isOwner && <form className="p3-card" onSubmit={submit}>
      <div className="p5-section-head"><h3><Wrench size={16} /> Add maintenance record</h3></div>
      <div className="p3-grid3">
        <Field label="Computer"><select required value={f.computer} onChange={(e) => setF({ ...f, computer: e.target.value })} disabled={!lab}><option value="">{lab ? 'Select computer' : 'Select a lab first'}</option>{(ov?.computers || []).map((c) => <option key={c._id} value={c._id}>{c.computerNumber} · {c.operationalStatus}</option>)}</select></Field>
        <Field label="Maintenance reason"><input required value={f.issue} onChange={(e) => setF({ ...f, issue: e.target.value })} placeholder="e.g. Keyboard not working" /></Field>
        <Field label="Maintenance date"><input type="date" value={f.maintenanceDate} onChange={(e) => setF({ ...f, maintenanceDate: e.target.value })} /></Field>
        <Field label="Technician (optional)"><input value={f.technician} onChange={(e) => setF({ ...f, technician: e.target.value })} /></Field>
        <Field label="Repair cost (₹, optional)"><input type="number" min="0" step="0.01" value={f.repairCost} onChange={(e) => setF({ ...f, repairCost: e.target.value })} /></Field>
        <Field label="Notes (optional)"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <div className="p3-row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" type="submit" disabled={busy || !lab || !f.computer}><Wrench size={15} /> {busy ? 'Saving…' : 'Mark under maintenance'}</button>
        <span className="p5-muted p7-small">The computer cannot be booked while under maintenance. Affected bookings are reallocated safely when possible.</span>
      </div>
    </form>}
    <div className="p3-card">
      <div className="p5-section-head"><h3><History size={16} /> Maintenance history</h3><button type="button" className="btn btn-outline" onClick={() => { records.reload(); overview.reload(); }}><RefreshCw size={14} /> Refresh</button></div>
      {records.loading && !records.data ? <Skeleton rows={2} /> : records.data?.data?.length ? <div className="p3-scroll"><table className="p3-table">
        <thead><tr><th>Lab</th><th>Computer</th><th>Reason</th><th>Maintenance date</th><th>Technician</th><th>Cost</th><th>Status</th></tr></thead>
        <tbody>{records.data.data.map((r) => <tr key={r._id}>
          <td>{r.lab?.name || '—'}</td>
          <td><b>{r.computer?.computerNumber || '—'}</b></td>
          <td>{r.issue}{r.notes && <small className="p5-meta">{r.notes}</small>}</td>
          <td>{fmt(r.maintenanceDate || r.createdAt)}</td>
          <td>{r.technician || <span className="p5-muted">—</span>}</td>
          <td>{money(r.repairCost || 0)}</td>
          <td><select value={r.status} onChange={(e) => updateStatus(r, e.target.value)} aria-label={`Maintenance status for ${r.computer?.computerNumber || 'computer'}`}>
            <option value="open">open</option><option value="in_progress">in progress</option><option value="completed">completed</option>
          </select>{r.completedAt && <small className="p5-meta">Completed {fmt(r.completedAt)}</small>}</td>
        </tr>)}</tbody>
      </table></div> : <EmptyState title="No maintenance records" text={lab ? 'No records for this lab yet.' : 'Open a record to mark a computer under maintenance.'} />}
    </div>
  </Shell>;
}

// ---------------------------------------------------------------------------
// Activity history (role scoped)
// ---------------------------------------------------------------------------
export function ActivityList({ items }) {
  if (!items || !items.length) return <EmptyState title="No activity yet" text="Operational events appear here as bookings, check-ins, sessions and maintenance are handled." />;
  return <div className="p7-activity">{items.map((a) => <div className="p7-activity-row" key={a._id}>
    <span className="p7-tag">{a.typeLabel || a.type || 'Activity'}</span>
    <div className="p7-activity-body">
      <p>{a.message}</p>
      <small>{[
        a.lab?.name,
        a.actor?.name ? `by ${a.actor.name}${a.actor.role ? ` (${a.actor.role})` : ''}` : '',
        a.createdAt ? fmt(a.createdAt) : ''
      ].filter(Boolean).join(' · ')}</small>
    </div>
  </div>)}</div>;
}

export function ActivityPage() {
  const { user } = useAuth();
  const [type, setType] = useState('');
  const { data, loading, error, reload } = useFetch(() => api('/ops/activity', { params: { limit: 60, ...(type ? { type } : {}) } }), [type]);
  const items = data?.data || [];
  const subtitle = user.role === 'admin' ? 'Platform-wide operational events' : user.role === 'owner' ? 'Operational events for your labs' : 'Your booking, check-in and session events';
  return <Shell title="Activity history" subtitle={subtitle}>
    <ErrorBox message={error} onRetry={reload} />
    <div className="p3-card p7-activity-filter">
      <Field label="Event type"><select value={type} onChange={(e) => setType(e.target.value)}>
        <option value="">All event types</option>
        {ACTIVITY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></Field>
      <button type="button" className="btn btn-outline" onClick={reload}><RefreshCw size={14} /> Refresh</button>
    </div>
    {loading && !data ? <Skeleton rows={3} /> : <div className="p3-card"><ActivityList items={items} /></div>}
  </Shell>;
}

