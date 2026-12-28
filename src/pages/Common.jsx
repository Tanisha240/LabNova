import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Send, CheckCheck } from 'lucide-react';
import { api, money } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import Shell from '../components/Shell';
import { Skeleton, EmptyState, ErrorBox, Success, Field, Badge, StarRating, useFetch } from '../components/ui';
import { ActivityList } from './Operations';
import ChatGptChat from '../features/ai/chatbot/ChatGptChat';

export function Notifications() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data, loading, error, reload } = useFetch(() => api('/notifications', { params: { unread: unreadOnly ? 'true' : '' } }), [unreadOnly]);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  useEffect(() => { const t = setInterval(reload, 30000); return () => clearInterval(t); }, []); // polling (no Socket.IO)
  const markAll = async () => {
    setBusy(true); setErr(''); setMsg('');
    try { await api('/notifications/read-all', { method: 'PATCH' }); setMsg('All notifications marked as read.'); reload(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const mark = async (id) => { setErr(''); try { await api(`/notifications/${id}/read`, { method: 'PATCH' }); reload(); } catch (e) { setErr(e.message); } };
  return <Shell title="Notifications" subtitle="Booking, payment, review and platform updates · refreshes every 30 seconds">
    <ErrorBox message={error || err} onRetry={reload} /><Success message={msg} />
    <div className="p3-row" style={{ marginBottom: 12 }}>
      <div className="p3-tabs" style={{ marginBottom: 0 }}>
        <button type="button" className={!unreadOnly ? 'on' : ''} onClick={() => setUnreadOnly(false)}>All</button>
        <button type="button" className={unreadOnly ? 'on' : ''} onClick={() => setUnreadOnly(true)}>Unread{data?.unread ? ` (${data.unread})` : ''}</button>
      </div>
      <button className="btn btn-outline" type="button" onClick={markAll} disabled={busy || !data?.unread} style={{ marginLeft: 'auto' }}><CheckCheck size={15} /> {busy ? 'Working…' : 'Mark all read'}</button>
    </div>
    {loading && !data ? <Skeleton /> : data && (data.data.length ? <div className="p3-card">
      {data.data.map(n => <div key={n._id} className="p5-list-item" style={{ opacity: n.read ? .65 : 1 }}>
        <div className="p5-row-actions" style={{ justifyContent: 'space-between' }}>
          <b>{n.title}</b>
          <span className="p5-row-actions">{!n.read && <Badge value="new" />}<small>{new Date(n.createdAt).toLocaleString()}</small></span>
        </div>
        <p style={{ margin: '4px 0' }}>{n.message}</p>
        <div className="p5-row-actions" style={{ marginTop: 6 }}>
          {n.link && <Link className="p5-ok-link" to={n.link}>Open</Link>}
          {!n.read && <button className="plain-link" type="button" onClick={() => mark(n._id)}>Mark read</button>}
        </div>
      </div>)}
    </div> : <EmptyState title={unreadOnly ? 'No unread notifications' : 'No notifications'} text={unreadOnly ? 'You have read everything.' : "You're all caught up."} />)}
  </Shell>;
}

// Phase 7: QR verification now lives in Operations.jsx (camera scanner + manual code + session actions).
export { VerifyPage as Verify } from './Operations';

// User/company portal gets the full-page LabNova AI assistant; owner and admin keep the classic page.
export function Assistant() {
  const auth = useAuth();
  if (auth?.user?.role === 'user') return <ChatGptChat user={auth.user} page />;
  return <AssistantClassic />;
}

function AssistantClassic() {
  const [msgs, setMsgs] = useState([{ me: false, text: 'Hi! Ask me about finding a lab, e.g. "computer lab in Ahmedabad".' }]);
  const [v, setV] = useState(''); const [busy, setBusy] = useState(false); const end = useRef();
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs]);
  const send = async (e) => { e.preventDefault(); const text = v.trim(); if (!text || busy) return; setV(''); setBusy(true); setMsgs(m => [...m, { me: true, text }]);
    try { const r = (await api('/ai/chat', { method: 'POST', body: { message: text } })).data; setMsgs(m => [...m, { me: false, text: r.reply, labs: r.labs, note: r.mode === 'database_assistant' ? 'Basic mode: answers come from the LabNova database, not a generative AI.' : '' }]); }
    catch (x) { setMsgs(m => [...m, { me: false, text: x.message, err: true }]); } finally { setBusy(false); } };
  return <Shell title="AI assistant" subtitle="Lab search help">
    <div className="p3-card" style={{ maxWidth: 680 }}><div className="p3-chat" aria-live="polite">{msgs.map((m, i) => <div key={i} className={'p3-msg' + (m.me ? ' me' : '')}>{m.text}
      {m.labs?.map(l => <div key={l.id} className="mini-result"><b>{l.name}</b><small>{l.city} · {money(l.hourlyRate)}/hr · {l.availableComputers} computers available now</small><Link to={`/labs/${l.id}`}>Open lab</Link></div>)}
      {m.note && <small style={{ display: 'block', marginTop: 6, opacity: .7 }}>{m.note}</small>}</div>)}{busy && <div className="p3-msg">Thinking…</div>}<div ref={end} /></div>
      <form className="chat-input" onSubmit={send}><input value={v} onChange={e => setV(e.target.value)} maxLength="1000" placeholder="Ask about labs or booking…" aria-label="Message" /><button aria-label="Send" disabled={busy}><Send size={17} /></button></form></div>
  </Shell>;
}

export function InsuranceEnquiry() {
  const mine = useFetch(() => api('/insurance/mine')); const [f, setF] = useState({ subject: '', details: '' }); const [err, setErr] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e) => { e.preventDefault(); setErr(''); setOk(''); setBusy(true); try { await api('/insurance', { method: 'POST', body: f }); setOk('Enquiry submitted.'); setF({ subject: '', details: '' }); mine.reload(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return <Shell title="Insurance enquiry" subtitle="Informational only. LabNova does not issue insurance policies.">
    <form className="p3-card" onSubmit={submit} style={{ maxWidth: 560, display: 'grid', gap: 12 }}><Field label="Subject"><input required minLength="3" value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })} /></Field><Field label="Details"><textarea required minLength="10" rows="4" value={f.details} onChange={e => setF({ ...f, details: e.target.value })} /></Field><ErrorBox message={err} /><Success message={ok} /><button className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Submit enquiry'}</button></form>
    <div className="p3-card"><h3>Your enquiries</h3>{mine.data?.data.length ? mine.data.data.map(i => <p key={i._id} style={{ fontSize: 13 }}><b>{i.subject}</b> <Badge value={i.status} /></p>) : <p className="muted">None yet.</p>}</div>
  </Shell>;
}

export function Profile() {
  const { user, setUser } = useAuth(); const [f, setF] = useState({ name: user.name, phone: user.phone || '', institutionName: user.institutionName || '' }); const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [m, setM] = useState(''); const [e, setE] = useState('');
  const save = async (ev) => { ev.preventDefault(); setE(''); setM(''); try { const r = await api('/auth/me', { method: 'PATCH', body: f }); setUser(r.data); setM('Profile updated.'); } catch (x) { setE(x.message); } };
  const chg = async (ev) => { ev.preventDefault(); setE(''); setM(''); try { await api('/auth/password', { method: 'PATCH', body: pw }); setPw({ currentPassword: '', newPassword: '' }); setM('Password changed.'); } catch (x) { setE(x.message); } };
  return <Shell title="Profile & settings"><ErrorBox message={e} /><Success message={m} />
    <form className="p3-card" onSubmit={save} style={{ maxWidth: 520, display: 'grid', gap: 12 }}><h3>Details</h3><p style={{ fontSize: 12 }}>{user.email} · {user.role}</p>
      <Field label="Name"><input required minLength="2" value={f.name} onChange={x => setF({ ...f, name: x.target.value })} /></Field><Field label="Phone"><input value={f.phone} onChange={x => setF({ ...f, phone: x.target.value })} /></Field><Field label="Organisation"><input value={f.institutionName} onChange={x => setF({ ...f, institutionName: x.target.value })} /></Field><button className="btn btn-primary">Save</button></form>
    <form className="p3-card" onSubmit={chg} style={{ maxWidth: 520, display: 'grid', gap: 12 }}><h3>Change password</h3><Field label="Current password"><input type="password" required autoComplete="current-password" value={pw.currentPassword} onChange={x => setPw({ ...pw, currentPassword: x.target.value })} /></Field><Field label="New password (8+ chars)"><input type="password" required minLength="8" autoComplete="new-password" value={pw.newPassword} onChange={x => setPw({ ...pw, newPassword: x.target.value })} /></Field><button className="btn btn-primary">Update password</button></form>
  </Shell>;
}

export function MyReviews() {
  const { data, loading, error } = useFetch(() => api('/reviews/mine'));
  return <Shell title="My reviews" subtitle="Reviews are written from a completed booking">{loading ? <Skeleton /> : <><ErrorBox message={error} /><Success message={data?.data.length ? undefined : undefined} />{data?.data.length ? data.data.map(r => <div className="p3-card" key={r._id}>
    <div className="p5-row-actions" style={{ justifyContent: 'space-between' }}><b>{r.lab?.name}</b><Badge value={r.status || 'published'} /></div>
    <div style={{ marginTop: 6 }}><StarRating value={r.rating} label="Rating" /></div>
    {r.comment && <p className="p5-muted" style={{ marginTop: 6 }}>{r.comment}</p>}
    <small className="p5-meta">{new Date(r.createdAt).toLocaleDateString()}</small>
  </div>) : <EmptyState title="No reviews yet" text="Complete a booking to leave one." />}</>}</Shell>;
}

function BookingQr({ id, checkedIn }) {
  const qr = useFetch(() => api(`/bookings/${id}/qr`), [id]);
  if (qr.loading) return <Skeleton rows={1} />;
  if (qr.error) return <p className="p5-muted p7-small">{qr.error}</p>;
  if (!qr.data?.data?.qrImage) return null;
  return <div className="p7-qr-row">
    <img className="p7-qr-mini" src={qr.data.data.qrImage} alt={`Booking QR code for booking ${id}`} />
    <div><p className="p7-qr-caption">{checkedIn || qr.data.data.checkedInAt ? 'Checked in — this QR was already verified.' : 'Show this QR to the lab owner to check in. It contains only a random token, no personal data.'}</p></div>
  </div>;
}

export function UserDashboard() {
  const { user } = useAuth();
  const ops = useFetch(() => api('/ops/dashboard/user'));
  const notif = useFetch(() => api('/notifications', { params: { limit: 5 } }));
  const d = ops.data?.data; const c = d?.counts;
  const cards = [
    ['Total bookings', c?.total ?? 0, `${c?.completed ?? 0} completed`],
    ['Upcoming', c?.upcoming ?? 0, 'Pending or confirmed, not finished'],
    ['Checked in', c?.checkedIn ?? 0, 'Verified with booking QR'],
    ['Cancelled', c?.cancelled ?? 0, 'Cancelled or rejected']
  ];
  const upcoming = d?.upcoming || [];
  const history = d?.history || [];
  const qrIds = upcoming.filter((b) => b.qrEligible).slice(0, 2).map((b) => b._id);
  return <Shell title={`Hello, ${user.name.split(' ')[0]}`} subtitle="Your bookings, QR check-in, sessions and notifications">
    <ErrorBox message={ops.error} onRetry={ops.reload} />
    {ops.loading && !d ? <Skeleton rows={2} /> : <div className="dash-stats p5-stats">{cards.map(([a, b, note]) => <div className="dash-stat" key={a}><small>{a}</small><b>{b}</b>{note && <span className="p5-stat-note">{note}</span>}</div>)}</div>}
    <div className="p3-card">
      <div className="p5-section-head"><h3>Upcoming bookings &amp; check-in</h3><Link to="/bookings">All bookings</Link></div>
      {ops.loading && !d ? <Skeleton rows={2} /> : upcoming.length ? <div className="p7-booking-list">{upcoming.map((b) => <div className="p7-booking-item" key={b._id}>
        <div className="p7-booking-head">
          <b>{b.lab?.name || 'Computer lab'}</b>
          <span className="p5-row-actions"><Badge value={b.status} /><Badge value={b.paymentStatus} /><Badge value={b.checkedInAt ? 'checked_in' : 'not_checked_in'} />{b.sessionStatus && <Badge value={b.sessionStatus} />}</span>
        </div>
        <div className="p7-booking-meta"><b>{b.date}</b> · {b.startTime}–{b.endTime}{b.lab?.city ? ` · ${b.lab.city}` : ''}</div>
        <div className="p7-booking-meta">Assigned computer{(b.computers || []).length === 1 ? '' : 's'}: {(b.computers || []).length ? b.computers.map((x) => `${x.computerNumber}${x.processor ? ` (${x.processor}${x.ramGB ? `, ${x.ramGB}GB RAM` : ''})` : ''}`).join(', ') : 'not assigned yet'}</div>
        {b.checkInWindow && <div className="p7-booking-meta">Check-in window: {b.checkInWindow.opensAtLocal} → {b.checkInWindow.closesAtLocal}{b.checkInWindow.open ? ' · open now' : ''}</div>}
        {b.checkedInAt && <div className="p7-booking-meta">Checked in: {new Date(b.checkedInAt).toLocaleString()}</div>}
        {b.sessionStartedAt && <div className="p7-booking-meta">Session started: {new Date(b.sessionStartedAt).toLocaleString()}</div>}
        {b.sessionCompletedAt && <div className="p7-booking-meta">Session completed: {new Date(b.sessionCompletedAt).toLocaleString()}</div>}
        <div className="p3-row" style={{ marginTop: 4 }}>
          <Link className="btn btn-primary" to={`/bookings/${b._id}`}>View details &amp; QR</Link>
          {b.status === 'confirmed' && b.paymentStatus === 'unpaid' && <Link className="btn btn-outline" to={`/payment/${b._id}`}>Pay now</Link>}
        </div>
        {qrIds.includes(b._id) && <BookingQr id={b._id} checkedIn={!!b.checkedInAt} />}
      </div>)}</div> : <EmptyState title="No upcoming bookings" text="Find a computer lab and send a booking request." action={<Link className="btn btn-primary" to="/explore">Browse labs</Link>} />}
    </div>
    <div className="p5-split" style={{ marginTop: 14 }}>
      <div className="p3-card">
        <div className="p5-section-head"><h3>Booking history</h3><Link to="/bookings">All bookings</Link></div>
        {history.length ? <div className="p3-scroll"><table className="p3-table">
          <thead><tr><th>Lab</th><th>When</th><th>Status</th><th>Session</th><th /></tr></thead>
          <tbody>{history.map((b) => <tr key={b._id}>
            <td>{b.lab?.name}<small className="p5-meta">{b.lab?.city}</small></td>
            <td>{b.date}<small className="p5-meta">{b.startTime}–{b.endTime}</small></td>
            <td><Badge value={b.status} /></td>
            <td><Badge value={b.sessionStatus || 'scheduled'} /></td>
            <td><Link className="btn btn-outline" to={`/bookings/${b._id}`}>Details</Link></td>
          </tr>)}</tbody>
        </table></div> : <p className="p5-muted">Completed, cancelled and rejected bookings appear here.</p>}
      </div>
      <div className="p3-card">
        <div className="p5-section-head"><h3>Recent notifications</h3><Link to="/notifications">View all</Link></div>
        {notif.loading ? <Skeleton rows={1} /> : notif.data?.data?.length ? <div className="p5-list">{notif.data.data.slice(0, 4).map((n) => <div className="p5-list-item" key={n._id}><b>{n.title}</b>{n.message}<small>{new Date(n.createdAt).toLocaleString()}</small></div>)}</div> : <p className="p5-muted">No notifications yet.</p>}
      </div>
    </div>
    <div className="p3-card">
      <div className="p5-section-head"><h3>Recent activity</h3><Link to="/activity">Activity history</Link></div>
      <ActivityList items={d?.recentActivity || []} />
    </div>
    <div className="p3-row" style={{ marginTop: 18 }}><Link className="btn btn-primary" to="/explore">Browse labs</Link><Link className="btn btn-outline" to="/bookings">All bookings</Link><Link className="btn btn-outline" to="/reviews">My reviews</Link></div>
  </Shell>;
}
