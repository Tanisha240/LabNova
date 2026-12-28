import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { MapPin, Star } from 'lucide-react';
import { api, money } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Skeleton, ErrorBox, Success, Field, Badge, useFetch } from '../components/ui';
const today = () => new Date().toISOString().slice(0, 10);
export default function LabDetails() {
  const { id } = useParams(); const { user } = useAuth(); const nav = useNavigate();
  const lab = useFetch(async () => { const [d, r] = await Promise.all([api(`/labs/${id}`), api(`/reviews/lab/${id}`)]); return { ...d, reviews: r.data }; }, [id]);
  const [f, setF] = useState({ date: today(), startTime: '10:00', endTime: '12:00', quantity: 1, purpose: '' });
  const [avail, setAvail] = useState(null); const [aErr, setAErr] = useState(''); const [quote, setQuote] = useState(null); const [qErr, setQErr] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  // Informational checks only; the server re-validates availability and price on booking.
  useEffect(() => { setAErr(''); setQErr(''); setAvail(null); setQuote(null); if (!f.date || !f.startTime || !f.endTime) return;
    const t = setTimeout(() => {
      api('/bookings/availability', { params: { labId: id, date: f.date, startTime: f.startTime, endTime: f.endTime } }).then(r => setAvail(r.data.available)).catch(e => setAErr(e.message));
      if (Number(f.quantity) >= 1) api('/bookings/quote', { params: { labId: id, date: f.date, startTime: f.startTime, endTime: f.endTime, quantity: Number(f.quantity) } }).then(r => setQuote(r.data)).catch(e => setQErr(e.message));
    }, 350);
    return () => clearTimeout(t); }, [id, f.date, f.startTime, f.endTime, f.quantity]);
  if (lab.loading) return <div className="container section"><Skeleton rows={4} /></div>;
  if (lab.error) return <div className="container section"><ErrorBox message={lab.error} onRetry={lab.reload} /></div>;
  const { data: l, computers, rating, reviews } = lab.data;
  const rate = quote?.hourlyRate ?? l.hourlyRate;
  const tooMany = avail !== null && Number(f.quantity) > avail;
  const book = async (e) => { e.preventDefault(); setErr(''); if (!f.purpose.trim()) return setErr('Please describe the purpose of the booking'); setBusy(true);
    try { await api('/bookings', { method: 'POST', body: { labId: id, ...f, quantity: Number(f.quantity) } }); nav('/bookings', { state: { flash: 'Booking request sent. You can pay once the owner approves it.' } }); }
    catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return <section className="section"><div className="container p3-detail">
    <div>
      {l.images?.[0] && <img src={l.images[0]} alt={l.name} style={{ width: '100%', borderRadius: 14, maxHeight: 320, objectFit: 'cover' }} />}
      <span className="eyebrow" style={{ marginTop: 16 }}>{l.institutionName}</span><h1 style={{ font: '800 32px Manrope', margin: '8px 0' }}>{l.name}</h1>
      <p className="lab-location"><MapPin size={15} />{l.address}, {l.city}</p>
      <p><Star size={14} /> {rating.count ? `${rating.average} (${rating.count} reviews)` : 'No reviews yet'} · {money(l.hourlyRate)}/hour{l.dailyRate != null ? ` · ${money(l.dailyRate)}/day` : ''}{l.operatingHours?.open && ` · Open ${l.operatingHours.open}–${l.operatingHours.close}`}</p>
      {l.description && <p style={{ lineHeight: 1.7 }}>{l.description}</p>}
      {!!l.facilities?.length && <div className="tag-row">{l.facilities.map(x => <span key={x}>{x}</span>)}</div>}
      <div className="p3-card" style={{ marginTop: 20 }}><h3>Computer inventory ({computers.length})</h3><div className="p3-scroll"><table className="p3-table"><thead><tr><th>No.</th><th>Processor</th><th>RAM</th><th>Storage</th><th>OS</th><th>Status</th></tr></thead><tbody>
        {computers.map(c => <tr key={c._id}><td>{c.computerNumber}</td><td>{c.processor || '—'}</td><td>{c.ramGB ? `${c.ramGB} GB` : '—'}</td><td>{c.storageGB ? `${c.storageGB} GB` : '—'}</td><td>{c.operatingSystem || '—'}</td><td><Badge value={c.status} /></td></tr>)}</tbody></table></div>{!computers.length && <p className="muted">No computers listed yet.</p>}</div>
      <div className="p3-card"><h3>Reviews</h3>{reviews.length ? reviews.map(r => <p key={r._id} style={{ fontSize: 13 }}><b>{r.user?.name}</b> · {'★'.repeat(r.rating)} <br />{r.comment}</p>) : <p className="muted">No reviews yet.</p>}</div>
    </div>
    <aside className="p3-card" style={{ position: 'sticky', top: 96 }}><h3>Book this lab</h3>
      {!user ? <p style={{ fontSize: 13 }}>Please <Link to="/login" state={{ from: `/labs/${id}` }}><b>log in</b></Link> as a user to book.</p> : user.role !== 'user' ? <p className="muted">Only user accounts can create bookings.</p> :
      <form onSubmit={book} style={{ display: 'grid', gap: 12 }} noValidate>
        <Field label="Date"><input type="date" min={today()} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} required /></Field>
        <div className="p3-grid2"><Field label="Start"><input type="time" value={f.startTime} onChange={e => setF({ ...f, startTime: e.target.value })} required /></Field><Field label="End"><input type="time" value={f.endTime} onChange={e => setF({ ...f, endTime: e.target.value })} required /></Field></div>
        <Field label="Computers needed"><input type="number" min="1" max={Math.max(1, avail ?? 100)} value={f.quantity} onChange={e => setF({ ...f, quantity: e.target.value })} /></Field>
        <Field label="Purpose"><textarea rows="3" maxLength="500" value={f.purpose} onChange={e => setF({ ...f, purpose: e.target.value })} placeholder="e.g. Coding workshop for 20 students" /></Field>
        {aErr ? <ErrorBox message={aErr} /> : avail !== null && <p className={avail > 0 ? 'p6-avail' : 'p6-avail p6-avail-none'}>{avail > 0 ? `${avail} computer(s) free for this slot` : 'No computers free for this slot'}</p>}
        {tooMany && <p className="p6-warn" role="alert">Only {avail} computer(s) available for this slot. Reduce the number of computers.</p>}
        <div className="p6-quote" aria-live="polite">
          <div><span>Rate</span><b>{money(rate)} / computer-hour</b></div>
          <div><span>Duration</span><b>{quote ? `${quote.hours} hour${quote.hours === 1 ? '' : 's'} · ${f.startTime}–${f.endTime}` : (f.startTime && f.endTime ? `${f.startTime}–${f.endTime}` : '—')}</b></div>
          <div><span>Computers</span><b>{quote ? quote.quantity : (Number(f.quantity) || 0)}</b></div>
          <div className="p6-quote-total"><span>Final amount</span><b>{qErr ? '—' : quote ? money(quote.amount) : 'Calculating…'}</b></div>
        </div>
        {qErr && <p className="p6-warn" role="alert">{qErr}</p>}
        <p className="p5-muted" style={{ margin: 0 }}>Final amount = hourly rate × billable hours × computers. The server confirms this price again when you send the booking request.</p>
        <ErrorBox message={err} />
        <button className="btn btn-primary" disabled={busy || !!aErr || !!qErr || !quote || avail === 0 || tooMany}>{busy ? 'Sending…' : 'Request booking'}</button>
      </form>}
    </aside></div></section>;
}
