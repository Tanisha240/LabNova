import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarPlus, MapPin } from 'lucide-react';
import Shell from '../components/Shell';
import { api, money } from '../lib/api';
import { Skeleton, ErrorBox, EmptyState, Field, useFetch } from '../components/ui';

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const fromMin = (m) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;

/** Is the slot already in the past? The server rejects these ("Booking must be in the future"). */
const pastNow = (date, startTime) => new Date(`${date}T${startTime}:00`) < new Date();

/** First bookable slot from now: next full hour, clamped into the lab's operating hours; tomorrow's opening time when the lab is closed. */
function nextSlot(lab) {
  const open = lab?.operatingHours?.open || null;
  const close = lab?.operatingHours?.close || null;
  const clamp = (startMin, date) => {
    let s = startMin; let e = startMin + 120;
    if (open) s = Math.max(s, toMin(open));
    if (close) e = Math.min(e, toMin(close));
    return e > s && s < 1440 ? { date, startTime: fromMin(s), endTime: fromMin(Math.min(e, 1439)) } : null;
  };
  const now = new Date();
  const d = new Date(now.getTime() + 60 * 60 * 1000);
  const todaySlot = clamp(toMin(`${pad(d.getHours())}:00`), localDate(d));
  if (todaySlot) return todaySlot;
  const tm = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return clamp(open ? toMin(open) : 9 * 60, localDate(tm)) || { date: localDate(tm), startTime: '09:00', endTime: '11:00' };
}

/** Keeps the form on a valid future slot: past or out-of-hours selections are bumped to the next bookable time. */
const fixSlot = (s, lab) => {
  const outOfHours = lab?.operatingHours?.open && lab?.operatingHours?.close
    && (toMin(s.startTime) < toMin(lab.operatingHours.open) || toMin(s.endTime) > toMin(lab.operatingHours.close));
  if (!pastNow(s.date, s.startTime) && !outOfHours) return s;
  const n = nextSlot(lab);
  return n && (n.startTime !== s.startTime || n.endTime !== s.endTime) ? { ...s, ...n } : s;
};

/** Turns raw server errors into guidance the user can act on. */
const friendlyError = (msg) => {
  const m = String(msg || '');
  if (/booking must be in the future/i.test(m)) return 'This time slot has already passed. Choose a later time or another date.';
  const open = /lab is open (\d{2}:\d{2})–(\d{2}:\d{2})/i.exec(m);
  if (open) return `This lab is open ${open[1]}–${open[2]}. Choose a start and end time inside those hours.`;
  return m;
};

/** Single booking form for user/company accounts. The chatbot redirects here when a user wants to book a lab. */
export default function BookLab() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const labsQ = useFetch(() => api('/labs'), []);
  const labs = labsQ.data?.data || [];
  const [labId, setLabId] = useState(sp.get('lab') || '');
  // Pre-fill from the guided booking chat (?lab=&date=&start=&end=&qty=&purpose=), else the next bookable slot.
  const [f, setF] = useState(() => {
    const base = { date: '', startTime: '', endTime: '', quantity: 1, purpose: '' };
    const d = sp.get('date'); const s = sp.get('start'); const e = sp.get('end');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) base.date = d;
    if (s && /^\d{2}:\d{2}$/.test(s)) base.startTime = s;
    if (e && /^\d{2}:\d{2}$/.test(e)) base.endTime = e;
    const q = Number(sp.get('qty')); if (Number.isFinite(q) && q >= 1) base.quantity = Math.min(q, 100);
    base.purpose = (sp.get('purpose') || '').slice(0, 500);
    const valid = base.date && base.startTime && base.endTime && !pastNow(base.date, base.startTime);
    return valid ? base : { ...nextSlot(null), quantity: base.quantity, purpose: base.purpose };
  });
  const [avail, setAvail] = useState(null); const [aErr, setAErr] = useState('');
  const [quote, setQuote] = useState(null); const [qErr, setQErr] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');

  // Preselect the lab requested in the chat link, otherwise the first approved lab.
  useEffect(() => {
    if (!labs.length) return;
    if (labId && labs.some((l) => String(l._id) === String(labId))) return;
    setLabId(String(labs[0]._id));
  }, [labs, labId]);

  const lab = labs.find((l) => String(l._id) === String(labId)) || null;

  // Keep the slot in the future when the lab (and its operating hours) becomes known.
  useEffect(() => { setF((prev) => fixSlot(prev, lab)); }, [lab]);

  const upd = (k) => (e) => setF((prev) => fixSlot({ ...prev, [k]: e.target.value }, lab));

  // Informational checks only; the server re-validates availability and price on booking.
  useEffect(() => {
    setAErr(''); setQErr(''); setAvail(null); setQuote(null);
    if (!labId || !f.date || !f.startTime || !f.endTime) return;
    const t = setTimeout(() => {
      api('/bookings/availability', { params: { labId, date: f.date, startTime: f.startTime, endTime: f.endTime } }).then((r) => setAvail(r.data.available)).catch((e) => setAErr(e.message));
      if (Number(f.quantity) >= 1) api('/bookings/quote', { params: { labId, date: f.date, startTime: f.startTime, endTime: f.endTime, quantity: Number(f.quantity) } }).then((r) => setQuote(r.data)).catch((e) => setQErr(e.message));
    }, 350);
    return () => clearTimeout(t);
  }, [labId, f.date, f.startTime, f.endTime, f.quantity]);

  const tooMany = avail !== null && Number(f.quantity) > avail;
  const rate = quote?.hourlyRate ?? lab?.hourlyRate ?? 0;

  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (!labId) return setErr('Please choose a lab');
    if (!f.purpose.trim()) return setErr('Please describe the purpose of the booking');
    setBusy(true);
    try {
      await api('/bookings', { method: 'POST', body: { labId, ...f, quantity: Number(f.quantity) } });
      nav('/bookings', { state: { flash: 'Booking request sent. You can pay once the owner approves it.' } });
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };

  return <Shell title="Book a lab" subtitle="Choose a lab, pick a date and time slot, and send your booking request">
    {labsQ.loading ? <Skeleton rows={4} />
      : labsQ.error ? <ErrorBox message={labsQ.error} onRetry={labsQ.reload} />
      : !labs.length ? <EmptyState title="No approved labs yet" text="There are no approved computer labs available to book right now. Please check back soon." action={<Link className="btn btn-outline" to="/explore">Browse labs</Link>} />
      : <form className="p3-card" onSubmit={submit} noValidate style={{ maxWidth: 680, margin: '0 auto', display: 'grid', gap: 12 }}>
        <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}><CalendarPlus size={18} /> Booking form</h3>
        <Field label="Choose a lab">
          <select value={labId} onChange={(e) => setLabId(e.target.value)} aria-label="Choose a lab">
            {labs.map((l) => <option key={l._id} value={String(l._id)}>{l.name} — {l.city} ({money(l.hourlyRate)}/hour)</option>)}
          </select>
        </Field>
        {lab && <p className="p5-muted" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <MapPin size={13} /> {lab.institutionName ? `${lab.institutionName} · ` : ''}{lab.city} · {lab.availableComputers} computer(s) free now · {money(lab.hourlyRate)}/hour{lab.dailyRate != null ? ` · ${money(lab.dailyRate)}/day` : ''}
        </p>}
        <Field label="Date"><input type="date" min={localDate(new Date())} value={f.date} onChange={upd('date')} required /></Field>
        <div className="p3-grid2">
          <Field label="Start time"><input type="time" value={f.startTime} onChange={upd('startTime')} required /></Field>
          <Field label="End time"><input type="time" value={f.endTime} onChange={upd('endTime')} required /></Field>
        </div>
        <Field label="Computers needed"><input type="number" min="1" max={Math.max(1, avail ?? 100)} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></Field>
        <Field label="Purpose"><textarea rows="3" maxLength="500" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} placeholder="e.g. Coding workshop for 20 students" /></Field>
        {aErr ? <ErrorBox message={friendlyError(aErr)} /> : avail !== null && <p className={avail > 0 ? 'p6-avail' : 'p6-avail p6-avail-none'}>{avail > 0 ? `${avail} computer(s) free for this slot` : 'No computers free for this slot'}</p>}
        {tooMany && <p className="p6-warn" role="alert">Only {avail} computer(s) available for this slot. Reduce the number of computers.</p>}
        <div className="p6-quote" aria-live="polite">
          <div><span>Rate</span><b>{money(rate)} / computer-hour</b></div>
          <div><span>Duration</span><b>{quote ? `${quote.hours} hour${quote.hours === 1 ? '' : 's'} · ${f.startTime}–${f.endTime}` : (f.startTime && f.endTime ? `${f.startTime}–${f.endTime}` : '—')}</b></div>
          <div><span>Computers</span><b>{quote ? quote.quantity : (Number(f.quantity) || 0)}</b></div>
          <div className="p6-quote-total"><span>Final amount</span><b>{qErr ? '—' : quote ? money(quote.amount) : 'Calculating…'}</b></div>
        </div>
        {qErr && <div className="p5-row" style={{ display: 'grid', gap: 8 }}>
          <p className="p6-warn" role="alert">{friendlyError(qErr)}</p>
          {/booking must be in the future/i.test(qErr) && <button type="button" className="btn btn-outline" style={{ justifySelf: 'start' }} onClick={() => setF(fixSlot(f, lab))}>Use next available time</button>}
        </div>}
        <p className="p5-muted" style={{ margin: 0 }}>Final amount = hourly rate × billable hours × computers. The server confirms this price again when you send the booking request.</p>
        <ErrorBox message={err} />
        <button className="btn btn-primary" disabled={busy || !!aErr || !!qErr || !quote || avail === 0 || tooMany}>{busy ? 'Sending…' : 'Send booking request'}</button>
      </form>}
  </Shell>;
}
