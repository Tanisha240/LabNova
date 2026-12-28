import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money } from '../lib/api';
import Shell from '../components/Shell';
import { Skeleton, EmptyState, ErrorBox, Success, Field, Badge, ConfirmDialog, StarRating, useFetch } from '../components/ui';
import { ActivityList } from './Operations';
import { OwnerRevenue } from './Finance';
const BOOKING_STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'rejected'];
const blankBookingFilters = () => ({ status: '', from: '', to: '', lab: '' });

export function OwnerOverview() {
  const [form, setForm] = useState(blankBookingFilters());
  const [applied, setApplied] = useState(blankBookingFilters());
  const { data, loading, error, reload } = useFetch(() => api('/owner/dashboard', { params: applied }), [applied]);
  const d = data?.data; const s = d?.stats || d; const op = d?.operational;
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form }); };
  const clear = () => { const next = blankBookingFilters(); setForm(next); setApplied({ ...next }); };
  const set = (k) => (ev) => setForm({ ...form, [k]: ev.target.value });
  const cards = s ? [
    ['Total bookings', s.totalBookings, `${s.pendingBookings} pending`],
    ['Upcoming bookings', s.upcomingBookings, 'Pending or confirmed, starting later'],
    ['Completed bookings', s.completedBookings, 'Finished bookings'],
    ['Cancelled bookings', s.cancelledBookings, `${s.rejectedBookings} rejected`],
    ['Available computers', s.availableComputers, `${s.totalComputers} total · ${s.capacity} capacity`],
    ['Booked now', s.bookedComputers, `${s.availableNow} available right now`],
    ['Under maintenance', s.maintenanceComputers, `${s.unavailableComputers} unavailable · ${s.offlineComputers} offline`],
    ['Utilization', `${s.utilizationPercent ?? 0}%`, `${s.utilizationWindowDays}-day window · ${s.bookedComputerHours} booked hrs`],
    ['Average rating', s.averageRating ? `${s.averageRating} / 5` : '—', `${s.ratingCount} published review${s.ratingCount === 1 ? '' : 's'}`]
  ] : [];

  return <Shell title="Owner dashboard" subtitle="Operations overview for your computer labs">
    <ErrorBox message={error} onRetry={reload} />
    <form className="p3-card" onSubmit={apply}>
      <div className="p5-filters">
        <Field label="From date"><input type="date" value={form.from} onChange={set('from')} /></Field>
        <Field label="To date"><input type="date" value={form.to} onChange={set('to')} /></Field>
        <Field label="Booking status"><select value={form.status} onChange={set('status')}><option value="">All statuses</option>{BOOKING_STATUSES.map(x => <option key={x} value={x}>{x}</option>)}</select></Field>
        <Field label="Lab"><select value={form.lab} onChange={set('lab')}><option value="">All my labs</option>{(d?.labs || []).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
        <div className="p5-filter-actions" style={{ gridColumn: '1 / -1', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="submit">Apply filters</button>
          <button className="btn btn-outline" type="button" onClick={clear}>Clear filters</button>
        </div>
      </div>
    </form>
    {loading && !d ? <Skeleton rows={3} /> : d && <>
      <div className="dash-stats p5-stats">{cards.map(([label, value, note]) => <div className="dash-stat" key={label}>
        <small>{label}</small><b>{value}</b>
        {label === 'Utilization' && <div className="p5-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, s.utilizationPercent || 0))}%` }} /></div>}
        {note && <span className="p5-stat-note">{note}</span>}
      </div>)}</div>
      {op && <>
        <div className="dash-stats p5-stats">
          <div className="dash-stat"><small>Today's bookings</small><b>{op.todayBookings.length}</b><span className="p5-stat-note">Scheduled for today</span></div>
          <div className="dash-stat"><small>Active sessions</small><b>{op.activeSessions.length}</b><span className="p5-stat-note">Customers using computers now</span></div>
          <div className="dash-stat"><small>Checked-in users</small><b>{op.checkedInUsers.length}</b><span className="p5-stat-note">{op.checkedInToday} QR check-in{op.checkedInToday === 1 ? '' : 's'} today</span></div>
          <div className="dash-stat"><small>Upcoming sessions</small><b>{op.upcomingSessions.length}</b><span className="p5-stat-note">Confirmed and scheduled</span></div>
        </div>
        <div className="p5-split">
          <div className="p3-card">
            <div className="p5-section-head"><h3>Today's bookings</h3><Link to="/owner/sessions">Lab sessions</Link></div>
            {op.todayBookings.length ? <div className="p3-scroll"><table className="p3-table">
              <thead><tr><th>Time</th><th>Lab</th><th>Customer</th><th>Computers</th><th>Check-in</th><th>Session</th></tr></thead>
              <tbody>{op.todayBookings.map((b) => <tr key={b._id}>
                <td>{b.startTime}–{b.endTime}</td>
                <td>{b.lab?.name}</td>
                <td>{b.user?.name || '—'}</td>
                <td>{(b.computers || []).map((c) => c.computerNumber).join(', ') || '—'}</td>
                <td>{b.checkedInAt ? <Badge value="checked_in" /> : <Badge value="not_checked_in" />}</td>
                <td><Badge value={b.sessionStatus || 'scheduled'} /></td>
              </tr>)}</tbody>
            </table></div> : <p className="p5-muted">No bookings scheduled for today.</p>}
          </div>
          <div className="p3-card">
            <div className="p5-section-head"><h3>Active &amp; upcoming sessions</h3><Link to="/verify">QR check-in</Link></div>
            {op.activeSessions.length || op.upcomingSessions.length ? <div className="p7-booking-list">
              {op.activeSessions.map((b) => <div className="p7-booking-item" key={b._id}>
                <div className="p7-booking-head"><b>{b.lab?.name} — active</b><Badge value="active" /></div>
                <div className="p7-booking-meta">{b.date} · {b.startTime}–{b.endTime} · {b.user?.name || 'Customer'}</div>
                <div className="p7-booking-meta">Computers: {(b.computers || []).map((c) => c.computerNumber).join(', ') || 'not assigned'}</div>
              </div>)}
              {op.upcomingSessions.slice(0, 4).map((b) => <div className="p7-booking-item" key={b._id}>
                <div className="p7-booking-head"><b>{b.lab?.name}</b><span className="p5-row-actions"><Badge value="upcoming" />{b.checkedInAt && <Badge value="checked_in" />}</span></div>
                <div className="p7-booking-meta">{b.date} · {b.startTime}–{b.endTime} · {b.user?.name || 'Customer'}</div>
                <div className="p7-booking-meta">Computers: {(b.computers || []).map((c) => c.computerNumber).join(', ') || 'not assigned'}</div>
              </div>)}
            </div> : <p className="p5-muted">No active or upcoming sessions.</p>}
          </div>
        </div>
        <div className="p3-card">
          <div className="p5-section-head"><h3>Recent operational activity</h3><Link to="/activity">Activity history</Link></div>
          <ActivityList items={op.recentActivity || []} />
        </div>
      </>}
      <div className="p3-card">
        <div className="p5-section-head"><h3>Computer availability by lab</h3><Link to="/owner/labs">Manage computers</Link></div>
        {d.labs.length ? <div className="p3-scroll"><table className="p3-table">
          <thead><tr><th>Lab</th><th>Approval</th><th>Capacity</th><th>Available</th><th>Booked now</th><th>Unavailable states</th></tr></thead>
          <tbody>{d.labs.map(l => <tr key={l.id}>
            <td>{l.name}<small className="p5-meta">{l.city}{!l.active ? ' · disabled by admin' : ''}</small></td>
            <td><Badge value={l.verificationStatus} /></td>
            <td>{l.capacity}</td><td>{l.available}</td><td>{l.bookedNow}</td>
            <td><span className="p5-muted">{l.maintenance} maintenance · {l.offline} offline · {l.unavailable} unavailable</span></td>
          </tr>)}</tbody>
        </table></div> : <EmptyState title="No labs yet" text="Add a computer lab to start tracking availability." action={<Link className="btn btn-primary" to="/owner/labs">Add a lab</Link>} />}
      </div>
      <div className="p3-card">
        <div className="p5-section-head"><h3>Bookings {applied.from || applied.to || applied.status || applied.lab ? 'matching filters' : 'recent'}</h3><Link to="/owner/bookings">All booking requests</Link></div>
        {d.bookings.length ? <div className="p3-scroll"><table className="p3-table">
          <thead><tr><th>Lab</th><th>Customer</th><th>When</th><th>Computers</th><th>Amount</th><th>Status</th><th /></tr></thead>
          <tbody>{d.bookings.map(b => <tr key={b._id}>
            <td>{b.lab?.name}<small className="p5-meta">{b.lab?.city}</small></td>
            <td>{b.user?.name}<small className="p5-meta">{b.user?.email}</small></td>
            <td>{b.date}<small className="p5-meta">{b.startTime}–{b.endTime}</small></td>
            <td>{b.quantity}</td>
            <td>{money(b.amount)}<small className="p5-meta"><Badge value={b.paymentStatus} /></small></td>
            <td><Badge value={b.status} /></td>
            <td><Link className="btn btn-outline" to={`/bookings/${b._id}`}>Details</Link></td>
          </tr>)}</tbody>
        </table></div> : <EmptyState title="No bookings found" text="Try a different date range, status or lab." />}
      </div>
      <div className="p5-split">
        <div className="p3-card">
          <div className="p5-section-head"><h3>Recent reviews</h3><Link to="/owner/reviews">All reviews</Link></div>
          {d.recentReviews.length ? <div className="p5-list">{d.recentReviews.map(r => <div className="p5-review" key={r._id}>
            <header>
              <span><b>{r.user?.name || 'User'}</b> <small>on {r.lab?.name}</small></span>
              <StarRating value={r.rating} size={13} label="Rating" />
            </header>
            {r.comment && <p>{r.comment}</p>}
            <small>{new Date(r.createdAt).toLocaleDateString()}</small>
          </div>)}</div> : <p className="p5-muted">No reviews yet. Completed bookings can leave reviews.</p>}
        </div>
        <div className="p3-card">
          <div className="p5-section-head"><h3>Recent notifications</h3><Link to="/notifications">View all</Link></div>
          {d.recentNotifications.length ? <div className="p5-list">{d.recentNotifications.map(n => <div className="p5-list-item" key={n._id}>
            <b>{n.title}</b>{n.message}<small>{new Date(n.createdAt).toLocaleString()}</small>
            {n.link && <Link className="p5-ok-link" to={n.link}>Open</Link>}
          </div>)}</div> : <p className="p5-muted">No notifications yet.</p>}
        </div>
      </div>
    </>}
  </Shell>;
}

const emptyLab = { name: '', institutionName: '', address: '', city: '', hourlyRate: '', description: '', image: '', open: '09:00', close: '18:00' };
const emptyPc = { computerNumber: '', processor: '', ramGB: '', storageGB: '', operatingSystem: '', installedSoftware: '', notes: '' };
const splitList = (value) => String(value || '').split(',').map(x => x.trim()).filter(Boolean);
const pcBody = (pc) => ({
  computerNumber: pc.computerNumber.trim(), processor: pc.processor.trim(), operatingSystem: pc.operatingSystem.trim(),
  ramGB: pc.ramGB ? Number(pc.ramGB) : undefined, storageGB: pc.storageGB ? Number(pc.storageGB) : undefined,
  installedSoftware: splitList(pc.installedSoftware), notes: pc.notes.trim()
});
const EDITABLE_STATUSES = ['available', 'unavailable', 'maintenance', 'offline'];
const pcToForm = (c) => ({
  computerNumber: c.computerNumber || '', processor: c.processor || '', ramGB: c.ramGB != null ? String(c.ramGB) : '',
  storageGB: c.storageGB != null ? String(c.storageGB) : '', operatingSystem: c.operatingSystem || '',
  installedSoftware: (c.installedSoftware || []).join(', '), notes: c.notes || ''
});

export function OwnerLabs() {
  const { data, loading, error, reload } = useFetch(() => api('/labs/mine'));
  const [sel, setSel] = useState(null);
  const comps = useFetch(() => sel ? api(`/computers/lab/${sel}`) : Promise.resolve(null), [sel]);
  const summary = useFetch(() => sel ? api(`/computers/lab/${sel}/summary`) : Promise.resolve(null), [sel]);
  const [f, setF] = useState(emptyLab); const [pc, setPc] = useState(emptyPc);
  const [editId, setEditId] = useState(null); const [editPc, setEditPc] = useState(emptyPc);
  const [del, setDel] = useState(null); const [m, setM] = useState(''); const [e, setE] = useState('');
  const run = async (fn, ok, after) => { setE(''); setM(''); try { await fn(); setM(ok); if (after) after(); } catch (x) { setE(x.message); } };
  const refreshLab = () => { comps.reload(); summary.reload(); reload(); };
  const set = (k) => (ev) => setF({ ...f, [k]: ev.target.value });

  const addLab = (ev) => {
    ev.preventDefault();
    run(async () => {
      await api('/labs', { method: 'POST', body: { name: f.name, institutionName: f.institutionName, address: f.address, city: f.city, hourlyRate: f.hourlyRate, description: f.description, images: f.image ? [f.image] : [], operatingHours: { open: f.open, close: f.close } } });
      setF(emptyLab);
    }, 'Lab submitted for admin approval.', reload);
  };
  const addPc = (ev) => {
    ev.preventDefault();
    if (!pc.computerNumber.trim()) { setE('Computer number is required.'); return; }
    run(async () => { await api('/computers', { method: 'POST', body: { lab: sel, ...pcBody(pc) } }); setPc(emptyPc); }, 'Computer added.', refreshLab);
  };
  const saveEdit = (ev) => {
    ev.preventDefault();
    if (!editPc.computerNumber.trim()) { setE('Computer number is required.'); return; }
    run(async () => { await api(`/computers/${editId}`, { method: 'PATCH', body: pcBody(editPc) }); setEditId(null); }, 'Computer details updated.', refreshLab);
  };
  const changeStatus = (c, status) => run(() => api(`/computers/${c._id}/status`, { method: 'PATCH', body: { status } }), 'Computer status updated.', refreshLab);
  const sm = summary.data?.data;

  return <Shell title="Labs & computers" subtitle="New labs need admin approval before they appear publicly">
    <ErrorBox message={error || e} /><Success message={m} />
    <form className="p3-card" onSubmit={addLab}><h3>Add a computer lab</h3><div className="p3-grid2">
      <Field label="Lab name"><input required value={f.name} onChange={set('name')} /></Field><Field label="Institution"><input required value={f.institutionName} onChange={set('institutionName')} /></Field>
      <Field label="Address"><input required minLength="4" value={f.address} onChange={set('address')} /></Field><Field label="City"><input required value={f.city} onChange={set('city')} /></Field>
      <Field label="Price per computer-hour (₹)"><input required type="number" min="0" value={f.hourlyRate} onChange={set('hourlyRate')} /></Field><Field label="Image URL (optional)"><input type="url" value={f.image} onChange={set('image')} /></Field>
      <Field label="Opens"><input type="time" value={f.open} onChange={set('open')} /></Field><Field label="Closes"><input type="time" value={f.close} onChange={set('close')} /></Field></div>
      <Field label="Description"><textarea rows="2" value={f.description} onChange={set('description')} /></Field><button className="btn btn-primary" style={{ marginTop: 12 }}>Submit lab</button></form>
    {loading ? <Skeleton /> : data?.data.length ? data.data.map(l => <div key={l._id} className="p3-card">
      <div className="p3-row"><b>{l.name}</b> <Badge value={l.verificationStatus} /><span style={{ fontSize: 12 }}>{l.city} · {money(l.hourlyRate)}/hr{l.dailyRate != null ? ` · ${money(l.dailyRate)}/day` : ''} · {l.totalComputers} computers</span>
        <span className="p5-row-actions" style={{ marginLeft: 'auto' }}><Link className="btn btn-outline" to="/owner/pricing">Update pricing</Link><button className="btn btn-outline" onClick={() => { setSel(sel === l._id ? null : l._id); setEditId(null); }}>{sel === l._id ? 'Close' : 'Manage computers'}</button></span></div>
      {sel === l._id && <div style={{ marginTop: 14 }}>
        {summary.loading && !sm ? <Skeleton rows={1} /> : sm && <div className="p5-avail" aria-label="Lab computer availability">
          <div><small>Capacity</small><b>{sm.capacity}</b><span>{sm.labCapacity} registered · {sm.usable} usable for booking</span></div>
          <div><small>Available</small><b>{sm.available}</b><span>Marked available</span></div>
          <div><small>Booked now</small><b>{sm.bookedNow}</b><span>Computers in active sessions</span></div>
          <div><small>Available now</small><b>{sm.availableNow}</b><span>{sm.maintenance} maintenance · {sm.offline} offline · {sm.unavailable} unavailable</span></div>
        </div>}
        <ErrorBox message={comps.error || summary.error} onRetry={() => { comps.reload(); summary.reload(); }} />
        <div className="p5-section-head"><h3 style={{ margin: 0 }}>Computers</h3><span className="p5-muted">Unavailable computers are excluded from booking availability.</span></div>
        {comps.loading && !comps.data ? <Skeleton rows={2} /> : comps.data?.data.length ? <div className="p3-scroll"><table className="p3-table">
          <thead><tr><th>No.</th><th>Specifications</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{comps.data.data.map(c => <tr key={c._id}>
            <td>{c.computerNumber}</td>
            <td>{c.processor || '—'}{c.ramGB ? ` · ${c.ramGB}GB RAM` : ''}{c.storageGB ? ` · ${c.storageGB}GB storage` : ''}{c.operatingSystem ? ` · ${c.operatingSystem}` : ''}
              {c.installedSoftware?.length ? <small className="p5-meta">{c.installedSoftware.join(', ')}</small> : null}</td>
            <td><select value={c.status} onChange={x => changeStatus(c, x.target.value)} aria-label={`Status for computer ${c.computerNumber}`}>
              {!EDITABLE_STATUSES.includes(c.status) && <option value={c.status} disabled>{c.status}</option>}
              <option value="available">available</option><option value="unavailable">unavailable</option><option value="maintenance">maintenance</option><option value="offline">offline</option>
            </select></td>
            <td><div className="p5-row-actions">
              <button className="btn btn-outline" type="button" onClick={() => { setEditId(c._id); setEditPc(pcToForm(c)); }}>Edit specs</button>
              <button className="btn btn-outline" type="button" onClick={() => setDel(c)}>Delete</button>
            </div></td>
          </tr>)}</tbody></table></div> : <EmptyState title="No computers yet" text="Add the first computer to this lab below." />}
        {editId && <form className="p5-inline-form" onSubmit={saveEdit}>
          <h4>Edit computer {editPc.computerNumber || ''}</h4>
          <div className="p3-grid3">
            <Field label="Computer no."><input required value={editPc.computerNumber} onChange={x => setEditPc({ ...editPc, computerNumber: x.target.value })} /></Field>
            <Field label="Processor"><input value={editPc.processor} onChange={x => setEditPc({ ...editPc, processor: x.target.value })} /></Field>
            <Field label="RAM (GB)"><input type="number" min="1" value={editPc.ramGB} onChange={x => setEditPc({ ...editPc, ramGB: x.target.value })} /></Field>
            <Field label="Storage (GB)"><input type="number" min="1" value={editPc.storageGB} onChange={x => setEditPc({ ...editPc, storageGB: x.target.value })} /></Field>
            <Field label="Operating system"><input value={editPc.operatingSystem} onChange={x => setEditPc({ ...editPc, operatingSystem: x.target.value })} /></Field>
            <Field label="Installed software (comma separated)"><input value={editPc.installedSoftware} onChange={x => setEditPc({ ...editPc, installedSoftware: x.target.value })} /></Field>
            <Field label="Notes"><input value={editPc.notes} onChange={x => setEditPc({ ...editPc, notes: x.target.value })} /></Field>
          </div>
          <div className="p3-row" style={{ marginTop: 12 }}><button className="btn btn-primary" type="submit">Save changes</button><button className="btn btn-outline" type="button" onClick={() => setEditId(null)}>Cancel</button></div>
        </form>}
        <form className="p5-inline-form" onSubmit={addPc}>
          <h4>Add a computer</h4>
          <div className="p3-grid3">
            <Field label="Computer no."><input required value={pc.computerNumber} onChange={x => setPc({ ...pc, computerNumber: x.target.value })} /></Field>
            <Field label="Processor"><input value={pc.processor} onChange={x => setPc({ ...pc, processor: x.target.value })} /></Field>
            <Field label="RAM (GB)"><input type="number" min="1" value={pc.ramGB} onChange={x => setPc({ ...pc, ramGB: x.target.value })} /></Field>
            <Field label="Storage (GB)"><input type="number" min="1" value={pc.storageGB} onChange={x => setPc({ ...pc, storageGB: x.target.value })} /></Field>
            <Field label="Operating system"><input value={pc.operatingSystem} onChange={x => setPc({ ...pc, operatingSystem: x.target.value })} /></Field>
            <Field label="Installed software (comma separated)"><input value={pc.installedSoftware} onChange={x => setPc({ ...pc, installedSoftware: x.target.value })} /></Field>
            <Field label="Notes"><input value={pc.notes} onChange={x => setPc({ ...pc, notes: x.target.value })} /></Field>
          </div>
          <div className="p3-row" style={{ marginTop: 12 }}><button className="btn btn-primary" type="submit">Add computer</button></div>
        </form>
      </div>}
    </div>) : <EmptyState title="No labs yet" text="Add your first computer lab above." />}
    <ConfirmDialog open={!!del} title={`Delete computer ${del?.computerNumber || ''}?`} text="This permanently removes it from the lab inventory. Computers with active bookings cannot be deleted." confirmLabel="Delete" onCancel={() => setDel(null)} onConfirm={() => { run(async () => { await api(`/computers/${del._id}`, { method: 'DELETE' }); setDel(null); }, 'Computer deleted.', refreshLab); }} />
  </Shell>;
}

export function OwnerBookings() {
  const labs = useFetch(() => api('/labs/mine'));
  const [form, setForm] = useState(blankBookingFilters());
  const [applied, setApplied] = useState(blankBookingFilters());
  const { data, loading, error, reload } = useFetch(() => api('/bookings/mine', { params: applied }), [applied]);
  const [m, setM] = useState(''); const [e, setE] = useState('');
  const [confirm, setConfirm] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (ev) => setForm({ ...form, [k]: ev.target.value });
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form }); };
  const clear = () => { const next = blankBookingFilters(); setForm(next); setApplied({ ...next }); };
  const ask = (b, status) => setConfirm({
    id: b._id, status,
    title: status === 'confirmed' ? 'Approve this booking request?' : status === 'rejected' ? 'Reject this booking request?' : 'Mark this booking as completed?',
    text: status === 'confirmed' ? `The customer will be notified and can pay for ${b.lab?.name} on ${b.date}.` : status === 'rejected' ? `The customer will be notified that ${b.lab?.name} on ${b.date} was rejected.` : `Confirm usage for ${b.lab?.name} on ${b.date} (${b.startTime}–${b.endTime}).`
  });
  const act = async () => {
    setBusy(true); setE(''); setM('');
    const { id, status } = confirm;
    try { await api(`/bookings/${id}/status`, { method: 'PATCH', body: { status } }); setM(`Booking ${status}.`); setConfirm(null); reload(); }
    catch (x) { setE(x.message); setConfirm(null); }
    finally { setBusy(false); }
  };

  return <Shell title="Booking requests" subtitle="Approve or reject; users pay after approval">
    <ErrorBox message={e || error} onRetry={reload} /><Success message={m} />
    <form className="p3-card" onSubmit={apply}>
      <div className="p5-filters">
        <Field label="Status"><select value={form.status} onChange={set('status')}><option value="">All statuses</option>{BOOKING_STATUSES.map(x => <option key={x} value={x}>{x}</option>)}</select></Field>
        <Field label="From date"><input type="date" value={form.from} onChange={set('from')} /></Field>
        <Field label="To date"><input type="date" value={form.to} onChange={set('to')} /></Field>
        <Field label="Lab"><select value={form.lab} onChange={set('lab')}><option value="">All my labs</option>{(labs.data?.data || []).map(l => <option key={l._id} value={l._id}>{l.name}</option>)}</select></Field>
        <div className="p5-filter-actions" style={{ gridColumn: '1 / -1', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="submit">Apply filters</button>
          <button className="btn btn-outline" type="button" onClick={clear}>Clear filters</button>
        </div>
      </div>
    </form>
    {loading ? <Skeleton /> : data && (data.data.length ? <div className="p3-card p3-scroll"><table className="p3-table">
      <thead><tr><th>Lab</th><th>Customer</th><th>When</th><th>Computers</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>{data.data.map(b => <tr key={b._id}>
        <td>{b.lab?.name}<small className="p5-meta">{b.lab?.city}</small></td>
        <td>{b.user?.name}<small className="p5-meta">{b.user?.email}</small></td>
        <td>{b.date}<small className="p5-meta">{b.startTime}–{b.endTime}</small></td>
        <td>{b.quantity}</td>
        <td>{money(b.amount)}<small className="p5-meta"><Badge value={b.paymentStatus} /></small></td>
        <td><Badge value={b.status} /></td>
        <td><div className="p5-table-actions">
          {b.status === 'pending' && <><button className="btn btn-primary" type="button" onClick={() => ask(b, 'confirmed')}>Approve</button><button className="btn btn-outline" type="button" onClick={() => ask(b, 'rejected')}>Reject</button></>}
          {b.status === 'confirmed' && b.paymentStatus === 'paid' && <button className="btn btn-outline" type="button" onClick={() => ask(b, 'completed')}>Mark completed</button>}
          <Link className="btn btn-outline" to={`/bookings/${b._id}`}>View details</Link>
        </div></td>
      </tr>)}</tbody>
    </table></div> : <EmptyState title="No booking requests" text="Try a different status, date range or lab." action={<button className="btn btn-outline" onClick={clear}>Clear filters</button>} />)}
    <ConfirmDialog open={!!confirm} title={confirm?.title} text={confirm?.text} confirmLabel={confirm?.status === 'rejected' ? 'Reject booking' : confirm?.status === 'confirmed' ? 'Approve booking' : 'Mark completed'} busy={busy} onConfirm={act} onCancel={() => setConfirm(null)} />
  </Shell>;
}

// Phase 7: maintenance tracking (status overview, records, automated reallocation) lives in Operations.jsx.
export { MaintenancePage } from './Operations';

// Phase 6: the legacy route now opens the lab owner revenue dashboard.
export function Earnings() { return <OwnerRevenue />; }

export function OwnerReviews() {
  const labs = useFetch(() => api('/labs/mine'));
  const [lab, setLab] = useState(''); const [applied, setApplied] = useState('');
  const { data, loading, error, reload } = useFetch(() => api('/reviews/owner', { params: applied ? { lab: applied } : {} }), [applied]);
  const summary = data?.summary;
  return <Shell title="Reviews" subtitle="Feedback from completed bookings at your labs">
    <ErrorBox message={error} onRetry={reload} />
    <form className="p3-card" onSubmit={ev => { ev.preventDefault(); setApplied(lab); }}>
      <div className="p5-filters p5-filters-3">
        <Field label="Lab"><select value={lab} onChange={ev => setLab(ev.target.value)}><option value="">All my labs</option>{(labs.data?.data || []).map(l => <option key={l._id} value={l._id}>{l.name}</option>)}</select></Field>
        <div className="p5-filter-actions" style={{ gridColumn: 'span 2', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="submit">Apply</button>
          <button className="btn btn-outline" type="button" onClick={() => { setLab(''); setApplied(''); }}>Clear</button>
        </div>
      </div>
    </form>
    {summary && <div className="dash-stats p5-stats-3">
      <div className="dash-stat"><small>Average rating</small><b>{summary.average ? `${summary.average} / 5` : '—'}</b><span className="p5-stat-note"><StarRating value={Math.round(summary.average)} size={13} label="Average rating" /></span></div>
      <div className="dash-stat"><small>Published reviews</small><b>{summary.count}</b><span className="p5-stat-note">Included in the lab rating</span></div>
      <div className="dash-stat"><small>Total submitted</small><b>{summary.total}</b><span className="p5-stat-note">Includes reviews hidden by admin</span></div>
    </div>}
    {loading ? <Skeleton /> : data && (data.data.length ? <div className="p3-card">{data.data.map(r => <div className="p5-review" key={r._id}>
      <header>
        <span><b>{r.user?.name || 'User'}</b> <small>on {r.lab?.name}</small></span>
        <span className="p5-row-actions"><StarRating value={r.rating} size={13} label="Rating" /><Badge value={r.status || 'published'} /></span>
      </header>
      {r.comment ? <p>{r.comment}</p> : <p className="p5-muted">No written comment.</p>}
      <small>{new Date(r.createdAt).toLocaleString()}</small>
    </div>)}</div> : <EmptyState title="No reviews yet" text="Reviews appear after customers complete bookings." />)}
  </Shell>;
}
