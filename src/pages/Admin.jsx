import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money } from '../lib/api';
import Shell from '../components/Shell';
import { Skeleton, EmptyState, ErrorBox, Success, Badge, Field, ConfirmDialog, Pagination, StarRating, useFetch } from '../components/ui';
import { MaintenancePage } from './Owner';
import { PaymentsPage } from './Billing';
import { ActivityList } from './Operations';

const BOOKING_STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'rejected'];

export function AdminOverview() {
  const stats = useFetch(() => api('/admin/stats'));
  const activity = useFetch(() => api('/admin/activity'));
  const ops = useFetch(() => api('/ops/activity', { params: { limit: 8 } }));
  const s = stats.data?.data; const a = activity.data?.data;
  const opsTiles = s ? [
    ['Registered labs', s.registeredLabs ?? s.totalLabs],
    ['Registered computers', s.registeredComputers ?? s.computers],
    ['Available computers', s.availableComputers ?? 0],
    ['Booked now', s.bookedComputersNow ?? 0],
    ['Under maintenance', s.maintenanceComputers ?? 0],
    ['Unavailable', s.unavailableComputers ?? 0],
    ['Active bookings now', s.activeNowBookings ?? 0],
    ['Active sessions', s.activeSessions ?? 0],
    ['Check-ins today', s.checkInsToday ?? 0],
    ['Total check-ins', s.checkInsTotal ?? 0]
  ] : [];
  const cards = s ? [
    ['Users', s.totalUsers ?? s.users, `${s.owners} lab owners · ${s.inactiveUsers} inactive`],
    ['Approved labs', s.labs, `${s.pendingLabs} pending · ${s.rejectedLabs} rejected`],
    ['Computers', s.computers, `${s.inactiveLabs} disabled labs`],
    ['Total bookings', s.bookings, `${s.completedBookings} completed · ${s.cancelledBookings} cancelled`],
    ['Pending bookings', s.pendingBookings, `${s.confirmedBookings} confirmed`],
    ['Reviews', s.totalReviews, `${s.hiddenReviews} hidden by moderation`],
    ['Open maintenance', s.maintenance, 'Not yet completed'],
    ['Platform revenue', money(s.revenue ?? s.testRevenue ?? 0), `${s.successfulPayments ?? 0} successful · ${s.pendingPayments ?? 0} pending payments`]
  ] : [];

  return <Shell title="Admin dashboard" subtitle="Platform health, approvals and recent activity">
    <ErrorBox message={stats.error || activity.error || ops.error} onRetry={() => { stats.reload(); activity.reload(); ops.reload(); }} />
    {stats.loading && !s ? <Skeleton rows={3} /> : s && <div className="dash-stats p5-stats">{cards.map(([label, value, note]) => <div className="dash-stat" key={label}>
      <small>{label}</small><b>{value}</b><span className="p5-stat-note">{note}</span>
    </div>)}</div>}
    <div className="p3-card" style={{ marginTop: 14 }}>
      <div className="p5-section-head"><h3>Operations overview</h3><Link to="/verify">QR check-in</Link></div>
      {stats.loading && !s ? <Skeleton rows={1} /> : s && <div className="p7-ov-grid">
        {opsTiles.map(([label, value]) => <div key={label}><small>{label}</small><b>{value}</b></div>)}
      </div>}
    </div>
    <div className="p5-split" style={{ marginTop: 14 }}>
      <div className="p3-card">
        <div className="p5-section-head"><h3>Platform activity</h3></div>
        {activity.loading && !a ? <Skeleton rows={2} /> : a?.timeline?.length ? <div className="p5-activity">{a.timeline.map((t, i) => <div className="p5-activity-row" key={i}>
          <span className={`p5-tag ${t.type}`}>{t.type}</span>
          <div><b>{t.title}</b>{t.detail}<div><Link to={t.link}>Open</Link></div></div>
          <small>{new Date(t.createdAt).toLocaleString()}</small>
        </div>)}</div> : <EmptyState title="No activity yet" />}
      </div>
      <div className="p3-card">
        <div className="p5-section-head"><h3>Admin notifications</h3><Link to="/notifications">View all</Link></div>
        {activity.loading && !a ? <Skeleton rows={1} /> : a?.notifications?.length ? <div className="p5-list">{a.notifications.slice(0, 6).map(n => <div className="p5-list-item" key={n._id}>
          <b>{n.title}</b>{n.message}<small>{new Date(n.createdAt).toLocaleString()}</small>
          {n.link && <Link className="p5-ok-link" to={n.link}>Open</Link>}
        </div>)}</div> : <p className="p5-muted">No admin notifications yet.</p>}
      </div>
    </div>
    <div className="p3-card" style={{ marginTop: 14 }}>
      <div className="p5-section-head"><h3>Operational activity</h3><Link to="/activity">View all</Link></div>
      {ops.loading && !ops.data ? <Skeleton rows={2} /> : <ActivityList items={ops.data?.data || []} />}
    </div>
    <div className="p3-row" style={{ marginTop: 18 }}>
      <Link className="btn btn-primary" to="/admin/labs">Review labs</Link>
      <Link className="btn btn-outline" to="/admin/users">Users &amp; owners</Link>
      <Link className="btn btn-outline" to="/admin/reviews">Moderate reviews</Link>
      <Link className="btn btn-outline" to="/admin/bookings">Booking overview</Link>
      <Link className="btn btn-outline" to="/admin/revenue">Revenue dashboard</Link>
      <Link className="btn btn-outline" to="/reports">Platform reports</Link>
    </div>
  </Shell>;
}

const blankUserFilters = () => ({ q: '', role: '', active: '' });
export function AdminUsers() {
  const [tab, setTab] = useState('users');
  const [form, setForm] = useState(blankUserFilters());
  const [applied, setApplied] = useState({ ...blankUserFilters(), page: 1 });
  const [m, setM] = useState(''); const [e, setE] = useState('');
  const [confirm, setConfirm] = useState(null); const [busy, setBusy] = useState(false);
  const isUsers = tab === 'users';
  const { data, loading, error, reload } = useFetch(() => api(isUsers ? '/admin/users' : '/admin/owners', {
    params: { q: applied.q, active: applied.active, ...(isUsers ? { role: applied.role } : {}), page: applied.page, limit: 20 }
  }), [tab, applied]);
  const rows = data?.data || []; const pg = data?.pagination;
  const selectTab = (next) => { const blank = blankUserFilters(); setTab(next); setForm(blank); setApplied({ ...blank, page: 1 }); setM(''); setE(''); };
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form, page: 1 }); };
  const clear = () => { const blank = blankUserFilters(); setForm(blank); setApplied({ ...blank, page: 1 }); };
  const toggle = async () => {
    setBusy(true); setE(''); setM('');
    const { user, active } = confirm;
    try { await api(`/admin/users/${user._id}/active`, { method: 'PATCH', body: { active } }); setM(`${user.name} ${active ? 'activated' : 'deactivated'}.`); setConfirm(null); reload(); }
    catch (x) { setE(x.message); setConfirm(null); }
    finally { setBusy(false); }
  };
  const actionLabel = confirm ? (confirm.active ? 'Activate account' : 'Deactivate account') : '';

  return <Shell title="Users & lab owners" subtitle="Search, review and manage platform accounts">
    <ErrorBox message={e || error} onRetry={reload} /><Success message={m} />
    <div className="p3-tabs p5-tabs" role="tablist" aria-label="Account type">
      <button type="button" role="tab" aria-selected={isUsers} className={isUsers ? 'on' : ''} onClick={() => selectTab('users')}>Users</button>
      <button type="button" role="tab" aria-selected={!isUsers} className={!isUsers ? 'on' : ''} onClick={() => selectTab('owners')}>Lab owners</button>
    </div>
    <form className="p3-card" onSubmit={apply}>
      <div className="p5-filters">
        <Field label="Search name or email"><input value={form.q} onChange={ev => setForm({ ...form, q: ev.target.value })} placeholder="e.g. Aarav or @gmail.com" /></Field>
        {isUsers && <Field label="Role"><select value={form.role} onChange={ev => setForm({ ...form, role: ev.target.value })}><option value="">All roles</option><option value="user">User</option><option value="owner">Lab owner</option><option value="admin">Admin</option></select></Field>}
        <Field label="Account status"><select value={form.active} onChange={ev => setForm({ ...form, active: ev.target.value })}><option value="">All</option><option value="true">Active</option><option value="false">Inactive</option></select></Field>
        <div className="p5-filter-actions" style={{ gridColumn: isUsers ? undefined : 'span 2', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="submit">Search</button>
          <button className="btn btn-outline" type="button" onClick={clear}>Clear</button>
        </div>
      </div>
    </form>
    {loading && !data ? <Skeleton /> : data && (rows.length ? <>
      <div className="p3-card p3-scroll"><table className="p3-table">
        {isUsers ? <>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Joined</th><th>Actions</th></tr></thead>
          <tbody>{rows.map(u => <tr key={u._id}>
            <td>{u.name}{u.institutionName && <small className="p5-meta">{u.institutionName}</small>}</td>
            <td>{u.email}</td>
            <td><Badge value={u.role} /></td>
            <td><Badge value={u.active ? 'enabled' : 'disabled'} /></td>
            <td>{new Date(u.createdAt).toLocaleDateString()}</td>
            <td>{u.role === 'admin' ? <span className="p5-muted">Protected admin</span> : <button type="button" className={u.active ? 'p5-danger-link' : 'p5-ok-link'} onClick={() => setConfirm({ user: u, active: !u.active })}>{u.active ? 'Deactivate' : 'Activate'}</button>}</td>
          </tr>)}</tbody>
        </> : <>
          <thead><tr><th>Lab owner</th><th>Email</th><th>Labs</th><th>Status</th><th>Joined</th><th>Actions</th></tr></thead>
          <tbody>{rows.map(o => <tr key={o._id}>
            <td>{o.name}{o.institutionName && <small className="p5-meta">{o.institutionName}</small>}</td>
            <td>{o.email}</td>
            <td>{o.labsCount} lab{o.labsCount === 1 ? '' : 's'}<small className="p5-meta">{o.approvedLabs} approved · {o.pendingLabs} pending</small></td>
            <td><Badge value={o.active ? 'enabled' : 'disabled'} /></td>
            <td>{new Date(o.createdAt).toLocaleDateString()}</td>
            <td><button type="button" className={o.active ? 'p5-danger-link' : 'p5-ok-link'} onClick={() => setConfirm({ user: o, active: !o.active })}>{o.active ? 'Deactivate' : 'Activate'}</button></td>
          </tr>)}</tbody>
        </>}
      </table></div>
      <Pagination page={pg?.page || 1} pages={pg?.pages || 1} total={pg?.total || 0} onChange={(page) => setApplied(x => ({ ...x, page }))} />
    </> : <EmptyState title={isUsers ? 'No users found' : 'No lab owners found'} text="Try a different search or clear the filters." action={<button className="btn btn-outline" onClick={clear}>Clear filters</button>} />)}
    <ConfirmDialog open={!!confirm} title={`${confirm?.active ? 'Activate' : 'Deactivate'} this account?`}
      text={confirm ? (confirm.active ? `Restore ${confirm.user.role} access for ${confirm.user.name} (${confirm.user.email}).` : `Block ${confirm.user.name} (${confirm.user.email}) from signing in and using their ${confirm.user.role} portal.`) : ''}
      confirmLabel={actionLabel} busy={busy} onConfirm={toggle} onCancel={() => setConfirm(null)} />
  </Shell>;
}

const blankLabFilters = () => ({ status: '', active: '', q: '' });
export function AdminLabs() {
  const [form, setForm] = useState(blankLabFilters());
  const [applied, setApplied] = useState({ ...blankLabFilters(), page: 1 });
  const [m, setM] = useState(''); const [e, setE] = useState('');
  const [confirm, setConfirm] = useState(null); const [busy, setBusy] = useState(false);
  const { data, loading, error, reload } = useFetch(() => api('/admin/labs', { params: { ...applied, limit: 20 } }), [applied]);
  const rows = data?.data || []; const pg = data?.pagination;
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form, page: 1 }); };
  const clear = () => { const blank = blankLabFilters(); setForm(blank); setApplied({ ...blank, page: 1 }); };
  const runConfirm = async () => {
    setBusy(true); setE(''); setM('');
    const { lab, kind } = confirm;
    try {
      if (kind === 'toggle') { await api(`/admin/labs/${lab._id}/active`, { method: 'PATCH', body: { active: !lab.active } }); setM(`${lab.name} ${lab.active ? 'disabled' : 'enabled'}.`); }
      else { const status = kind === 'approve' ? 'approved' : 'rejected'; await api(`/labs/${lab._id}/approval`, { method: 'PATCH', body: { status } }); setM(`${lab.name} ${status}.`); }
      setConfirm(null); reload();
    } catch (x) { setE(x.message); setConfirm(null); }
    finally { setBusy(false); }
  };
  const dialog = confirm ? {
    approve: { title: 'Approve this lab?', text: `${confirm.lab.name} will become visible to users (if it is enabled) and the owner will be notified.`, label: 'Approve lab' },
    reject: { title: 'Reject this lab?', text: `${confirm.lab.name} will not be shown publicly. The owner is notified and can edit and resubmit it.`, label: 'Reject lab' },
    toggle: { title: confirm.lab.active ? 'Disable this lab?' : 'Enable this lab?', text: confirm.lab.active ? `${confirm.lab.name} will be hidden from discovery and booking. The owner will be notified.` : `${confirm.lab.name} will be visible again if it is approved.`, label: confirm.lab.active ? 'Disable lab' : 'Enable lab' }
  }[confirm.kind] : null;

  return <Shell title="Computer labs" subtitle="Approve new labs and control platform visibility">
    <ErrorBox message={e || error} onRetry={reload} /><Success message={m} />
    <form className="p3-card" onSubmit={apply}>
      <div className="p5-filters">
        <Field label="Search"><input value={form.q} onChange={ev => setForm({ ...form, q: ev.target.value })} placeholder="Lab, institution or city" /></Field>
        <Field label="Approval"><select value={form.status} onChange={ev => setForm({ ...form, status: ev.target.value })}><option value="">All approvals</option><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></Field>
        <Field label="Visibility"><select value={form.active} onChange={ev => setForm({ ...form, active: ev.target.value })}><option value="">All</option><option value="true">Enabled</option><option value="false">Disabled</option></select></Field>
        <div className="p5-filter-actions" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="submit">Search</button>
          <button className="btn btn-outline" type="button" onClick={clear}>Clear</button>
        </div>
      </div>
    </form>
    {loading && !data ? <Skeleton /> : data && (rows.length ? <>
      <div className="p3-card p3-scroll"><table className="p3-table">
        <thead><tr><th>Lab</th><th>Owner</th><th>City</th><th>Approval</th><th>Visibility</th><th>Actions</th></tr></thead>
        <tbody>{rows.map(l => <tr key={l._id}>
          <td>{l.name}<small className="p5-meta">{l.institutionName}</small></td>
          <td>{l.owner?.name || '—'}<small className="p5-meta">{l.owner?.email}</small></td>
          <td>{l.city}</td>
          <td><Badge value={l.verificationStatus} /></td>
          <td><Badge value={l.active ? 'enabled' : 'disabled'} /></td>
          <td><div className="p5-table-actions">
            {l.verificationStatus !== 'approved' && <button className="btn btn-primary" type="button" onClick={() => setConfirm({ lab: l, kind: 'approve' })}>Approve</button>}
            {l.verificationStatus !== 'rejected' && <button className="btn btn-outline" type="button" onClick={() => setConfirm({ lab: l, kind: 'reject' })}>Reject</button>}
            <button className="btn btn-outline" type="button" onClick={() => setConfirm({ lab: l, kind: 'toggle' })}>{l.active ? 'Disable' : 'Enable'}</button>
          </div></td>
        </tr>)}</tbody>
      </table></div>
      <Pagination page={pg?.page || 1} pages={pg?.pages || 1} total={pg?.total || 0} onChange={(page) => setApplied(x => ({ ...x, page }))} />
    </> : <EmptyState title="No labs found" text="Try a different search or filter." action={<button className="btn btn-outline" onClick={clear}>Clear filters</button>} />)}
    <ConfirmDialog open={!!confirm} title={dialog?.title} text={dialog?.text} confirmLabel={dialog?.label} busy={busy} onConfirm={runConfirm} onCancel={() => setConfirm(null)} />
  </Shell>;
}

const blankReviewFilters = () => ({ status: '', q: '' });
export function AdminReviews() {
  const [form, setForm] = useState(blankReviewFilters());
  const [applied, setApplied] = useState({ ...blankReviewFilters(), page: 1 });
  const [m, setM] = useState(''); const [e, setE] = useState('');
  const [confirm, setConfirm] = useState(null); const [busy, setBusy] = useState(false);
  const { data, loading, error, reload } = useFetch(() => api('/admin/reviews', { params: { ...applied, limit: 20 } }), [applied]);
  const rows = data?.data || []; const pg = data?.pagination;
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form, page: 1 }); };
  const clear = () => { const blank = blankReviewFilters(); setForm(blank); setApplied({ ...blank, page: 1 }); };
  const nextStatus = confirm?.status === 'hidden' ? 'published' : 'hidden';
  const moderate = async () => {
    setBusy(true); setE(''); setM('');
    try { await api(`/admin/reviews/${confirm._id}/status`, { method: 'PATCH', body: { status: nextStatus } }); setM(`Review ${nextStatus}.`); setConfirm(null); reload(); }
    catch (x) { setE(x.message); setConfirm(null); }
    finally { setBusy(false); }
  };

  return <Shell title="Review moderation" subtitle="Hide inappropriate reviews or restore them">
    <ErrorBox message={e || error} onRetry={reload} /><Success message={m} />
    <form className="p3-card" onSubmit={apply}>
      <div className="p5-filters">
        <Field label="Search review text"><input value={form.q} onChange={ev => setForm({ ...form, q: ev.target.value })} placeholder="Keyword" /></Field>
        <Field label="Status"><select value={form.status} onChange={ev => setForm({ ...form, status: ev.target.value })}><option value="">All</option><option value="published">Published</option><option value="hidden">Hidden</option></select></Field>
        <div className="p5-filter-actions" style={{ gridColumn: 'span 2', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="submit">Search</button>
          <button className="btn btn-outline" type="button" onClick={clear}>Clear</button>
        </div>
      </div>
    </form>
    {loading && !data ? <Skeleton /> : data && (rows.length ? <>
      <div className="p3-card">{rows.map(r => <div className="p5-review" key={r._id}>
        <header>
          <span><b>{r.user?.name || 'User'}</b> <small>{r.user?.email}</small></span>
          <span className="p5-row-actions"><StarRating value={r.rating} size={13} label="Rating" /><Badge value={r.status || 'published'} /></span>
        </header>
        <p className="p5-muted" style={{ margin: '0 0 4px' }}>{r.lab?.name}{r.booking ? ` · ${r.booking.date} ${r.booking.startTime}–${r.booking.endTime}` : ''}</p>
        {r.comment ? <p>{r.comment}</p> : <p className="p5-muted">No written comment.</p>}
        <div className="p5-row-actions" style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <small>{new Date(r.createdAt).toLocaleString()}</small>
          <button type="button" className={r.status === 'hidden' ? 'p5-ok-link' : 'p5-danger-link'} onClick={() => setConfirm(r)}>{r.status === 'hidden' ? 'Publish review' : 'Hide review'}</button>
        </div>
      </div>)}</div>
      <Pagination page={pg?.page || 1} pages={pg?.pages || 1} total={pg?.total || 0} onChange={(page) => setApplied(x => ({ ...x, page }))} />
    </> : <EmptyState title="No reviews found" text="Try a different keyword or status." action={<button className="btn btn-outline" onClick={clear}>Clear filters</button>} />)}
    <ConfirmDialog open={!!confirm} title={confirm?.status === 'hidden' ? 'Publish this review?' : 'Hide this review?'}
      text={confirm?.status === 'hidden' ? 'The review will appear publicly again on the lab page and count toward the rating. The lab owner is notified.' : 'The review will be removed from the lab page and the average rating. The lab owner is notified.'}
      confirmLabel={confirm?.status === 'hidden' ? 'Publish review' : 'Hide review'} busy={busy} onConfirm={moderate} onCancel={() => setConfirm(null)} />
  </Shell>;
}

const blankAdminBookingFilters = () => ({ status: '', from: '', to: '', q: '' });
export function AdminBookings() {
  const [form, setForm] = useState(blankAdminBookingFilters());
  const [applied, setApplied] = useState({ ...blankAdminBookingFilters(), page: 1 });
  const { data, loading, error, reload } = useFetch(() => api('/admin/bookings', { params: { ...applied, limit: 20 } }), [applied]);
  const rows = data?.data || []; const pg = data?.pagination;
  const apply = (ev) => { ev.preventDefault(); setApplied({ ...form, page: 1 }); };
  const clear = () => { const blank = blankAdminBookingFilters(); setForm(blank); setApplied({ ...blank, page: 1 }); };

  return <Shell title="Booking overview" subtitle="All booking activity across the platform">
    <ErrorBox message={error} onRetry={reload} />
    <form className="p3-card" onSubmit={apply}>
      <div className="p5-filters">
        <Field label="Search lab"><input value={form.q} onChange={ev => setForm({ ...form, q: ev.target.value })} placeholder="Lab name" /></Field>
        <Field label="Status"><select value={form.status} onChange={ev => setForm({ ...form, status: ev.target.value })}><option value="">All statuses</option>{BOOKING_STATUSES.map(x => <option key={x} value={x}>{x}</option>)}</select></Field>
        <Field label="From date"><input type="date" value={form.from} onChange={ev => setForm({ ...form, from: ev.target.value })} /></Field>
        <Field label="To date"><input type="date" value={form.to} onChange={ev => setForm({ ...form, to: ev.target.value })} /></Field>
        <div className="p5-filter-actions" style={{ gridColumn: '1 / -1', justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" type="submit">Apply filters</button>
          <button className="btn btn-outline" type="button" onClick={clear}>Clear filters</button>
        </div>
      </div>
    </form>
    {loading && !data ? <Skeleton /> : data && (rows.length ? <>
      <div className="p3-card p3-scroll"><table className="p3-table">
        <thead><tr><th>Lab</th><th>User</th><th>Owner</th><th>When</th><th>Amount</th><th>Status</th><th>Payment</th><th /></tr></thead>
        <tbody>{rows.map(b => <tr key={b._id}>
          <td>{b.lab?.name}<small className="p5-meta">{b.lab?.city}</small></td>
          <td>{b.user?.name}<small className="p5-meta">{b.user?.email}</small></td>
          <td>{b.owner?.name || '—'}</td>
          <td>{b.date}<small className="p5-meta">{b.startTime}–{b.endTime}</small></td>
          <td>{money(b.amount)}</td>
          <td><Badge value={b.status} /></td>
          <td><Badge value={b.paymentStatus} /></td>
          <td><Link className="btn btn-outline" to={`/bookings/${b._id}`}>Details</Link></td>
        </tr>)}</tbody>
      </table></div>
      <Pagination page={pg?.page || 1} pages={pg?.pages || 1} total={pg?.total || 0} onChange={(page) => setApplied(x => ({ ...x, page }))} />
    </> : <EmptyState title="No bookings found" text="Try a different status, date range or lab." action={<button className="btn btn-outline" onClick={clear}>Clear filters</button>} />)}
  </Shell>;
}

// Phase 6: full payment management (filters, invoice links and refunds) for admins.
export function AdminPayments() { return <PaymentsPage />; }

export function AdminInsurance() {
  const { data, loading, error, reload } = useFetch(() => api('/admin/insurance'));
  const [e, setE] = useState(''); const [m, setM] = useState('');
  const update = async (id, status) => {
    setE(''); setM('');
    try { await api(`/admin/insurance/${id}`, { method: 'PATCH', body: { status } }); setM('Enquiry status updated.'); reload(); }
    catch (x) { setE(x.message); }
  };
  return <Shell title="Insurance enquiries" subtitle="Informational only — LabNova does not issue policies">
    <ErrorBox message={e || error} onRetry={reload} /><Success message={m} />
    {loading ? <Skeleton /> : data && (data.data.length ? <div className="p3-card p3-scroll"><table className="p3-table">
      <thead><tr><th>From</th><th>Subject</th><th>Details</th><th>Status</th></tr></thead>
      <tbody>{data.data.map(i => <tr key={i._id}>
        <td>{i.user?.name}<small className="p5-meta">{i.user?.email}</small></td><td>{i.subject}</td><td>{i.details}</td>
        <td><select value={i.status} aria-label={`Status for ${i.subject}`} onChange={x => update(i._id, x.target.value)}><option value="new">new</option><option value="in_review">in review</option><option value="closed">closed</option></select></td>
      </tr>)}</tbody>
    </table></div> : <EmptyState title="No enquiries" />)}
  </Shell>;
}

export { MaintenancePage as AdminMaintenance };
