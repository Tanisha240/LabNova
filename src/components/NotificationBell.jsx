import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { api } from '../lib/api';

const timeLabel = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffMin < 1440) return `${Math.floor(diffMin / 60)}h ago`;
  return d.toLocaleDateString();
};

// Shared notification bell + dropdown used by the public navbar and portal topbar.
// Polls the existing /api/notifications endpoint every 30 seconds.
export default function NotificationBell({ className = '' }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ data: [], unread: 0, error: '' });
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const r = await api('/notifications', { params: { limit: 8 } });
      setState({ data: r.data || [], unread: r.unread || 0, error: '' });
    } catch (e) {
      setState((s) => ({ ...s, error: e.message }));
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    load();
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open, load]);

  const mark = async (id) => {
    try { await api(`/notifications/${id}/read`, { method: 'PATCH' }); await load(); }
    catch (e) { setState((s) => ({ ...s, error: e.message })); }
  };
  const markAll = async () => {
    setBusy(true);
    try { await api('/notifications/read-all', { method: 'PATCH' }); await load(); }
    catch (e) { setState((s) => ({ ...s, error: e.message })); }
    finally { setBusy(false); }
  };

  return <div className={`nb-wrap ${className}`} ref={wrapRef}>
    <button type="button" className="nb-btn" aria-label={`Notifications${state.unread ? `, ${state.unread} unread` : ''}`} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <Bell size={18} />
      {state.unread > 0 && <i className="nb-count">{state.unread > 99 ? '99+' : state.unread}</i>}
    </button>
    {open && <div className="nb-panel" role="dialog" aria-label="Notifications">
      <div className="nb-head">
        <b>Notifications</b>
        <button type="button" className="plain-link" onClick={markAll} disabled={busy || !state.unread}><CheckCheck size={13} /> Mark all read</button>
      </div>
      {state.error && <p className="nb-error" role="alert">{state.error}</p>}
      <div className="nb-list">
        {state.data.length ? state.data.map((n) => <div key={n._id} className={'nb-item' + (n.read ? '' : ' unread')}>
          <b>{n.title}</b>
          <p>{n.message}</p>
          <small>
            <span>{timeLabel(n.createdAt)}</span>
            {n.link && <Link to={n.link} onClick={() => { if (!n.read) mark(n._id); setOpen(false); }}>Open</Link>}
            {!n.read && <button type="button" className="plain-link" onClick={() => mark(n._id)}>Mark read</button>}
          </small>
        </div>) : <p className="nb-empty">No notifications yet. You're all caught up.</p>}
      </div>
      <Link className="nb-foot" to="/notifications" onClick={() => setOpen(false)}>View all notifications</Link>
    </div>}
  </div>;
}
