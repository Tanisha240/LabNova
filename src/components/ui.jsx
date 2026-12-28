import { useEffect, useState } from 'react';
import { Loader2, Inbox, AlertTriangle, X, Star } from 'lucide-react';
export const Spinner = ({ full, label = 'Loading…' }) => <div className={full ? 'p3-center p3-full' : 'p3-center'} role="status"><Loader2 className="p3-spin" size={22} /><span>{label}</span></div>;
export const Skeleton = ({ rows = 3 }) => <div className="p3-skel">{Array.from({ length: rows }, (_, i) => <div key={i} />)}</div>;
export const EmptyState = ({ title, text, action }) => <div className="empty-state"><Inbox size={28} /><h3>{title}</h3>{text && <p>{text}</p>}{action}</div>;
export const ErrorBox = ({ message, onRetry }) => message ? <div className="p3-alert p3-error" role="alert"><AlertTriangle size={16} /><span>{message}</span>{onRetry && <button className="btn btn-outline" onClick={onRetry}>Retry</button>}</div> : null;
export const Success = ({ message }) => message ? <div className="p3-alert p3-ok" role="status">{message}</div> : null;
const tone = { pending: 'y', confirmed: 'g', completed: 'g', approved: 'g', published: 'g', enabled: 'g', paid: 'g', succeeded: 'g', successful: 'g', active: 'g', available: 'g', open: 'y', in_progress: 'y', new: 'y', in_review: 'y', reserved: 'y', occupied: 'y', unpaid: 'y', created: 'y', rejected: 'r', cancelled: 'r', failed: 'r', inactive: 'r', offline: 'r', maintenance: 'r', unavailable: 'r', hidden: 'r', disabled: 'r', refunded: 'r', closed: 'g', scheduled: 'y', upcoming: 'y', booked: 'y', checked_in: 'g', not_checked_in: 'y', valid: 'g', already_checked_in: 'y', expired: 'r' };
export const Badge = ({ value }) => <span className={`p3-badge p3-${tone[String(value ?? '').toLowerCase()] || 'y'}`}>{String(value ?? '').replace(/_/g, ' ')}</span>;
export function Field({ label, error, children }) { return <label className="p3-field">{label}{children}{error && <small className="p3-ferr">{error}</small>}</label>; }
export function ConfirmDialog({ open, title, text, confirmLabel = 'Confirm', busy, onConfirm, onCancel }) {
  useEffect(() => { if (!open) return; const k = (e) => e.key === 'Escape' && onCancel(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open, onCancel]);
  if (!open) return null;
  return <div className="p3-modal" role="dialog" aria-modal="true" aria-label={title}><div className="p3-modal-card"><button className="p3-x" onClick={onCancel} aria-label="Close"><X size={16} /></button><h3>{title}</h3><p>{text}</p><div className="p3-row"><button className="btn btn-outline" onClick={onCancel} disabled={busy}>Keep it</button><button className="btn btn-dark" onClick={onConfirm} disabled={busy}>{busy ? 'Working…' : confirmLabel}</button></div></div></div>;
}
// Static star rating display and accessible picker.
export function StarRating({ value = 0, onChange, size = 15, label = 'Rating' }) {
  if (!onChange) return <span className="p5-stars" role="img" aria-label={`${value} out of 5 stars`}>{[1, 2, 3, 4, 5].map(n => <Star key={n} size={size} fill={n <= value ? 'currentColor' : 'none'} aria-hidden="true" />)}</span>;
  return <span className="p5-starpick" role="radiogroup" aria-label={label}>{[1, 2, 3, 4, 5].map(n => <button type="button" key={n} className={n <= value ? 'on' : ''} onClick={() => onChange(n)} aria-label={`${n} star${n > 1 ? 's' : ''}`} aria-pressed={n === value}><Star size={size} fill={n <= value ? 'currentColor' : 'none'} /></button>)}</span>;
}
export function Pagination({ page = 1, pages = 1, total, onChange }) {
  if (total === 0) return null;
  if (!pages || pages <= 1) return <p className="p5-pageinfo">{total} result{total === 1 ? '' : 's'}</p>;
  return <div className="p5-pagination">
    <span>Page {page} of {pages} · {total} result{total === 1 ? '' : 's'}</span>
    <div className="p5-page-btns">
      <button type="button" onClick={() => onChange(page - 1)} disabled={page <= 1}>Previous</button>
      <button type="button" onClick={() => onChange(page + 1)} disabled={page >= pages}>Next</button>
    </div>
  </div>;
}
// Generic data hook: loading / error / reload
export function useFetch(fn, deps = []) {
  const [state, set] = useState({ data: null, loading: true, error: '' });
  const [tick, setTick] = useState(0);
  useEffect(() => { let live = true; set(s => ({ ...s, loading: true, error: '' })); fn().then(d => live && set({ data: d, loading: false, error: '' })).catch(e => live && set({ data: null, loading: false, error: e.message })); return () => { live = false; }; /* eslint-disable-next-line */ }, [...deps, tick]);
  return { ...state, reload: () => setTick(t => t + 1) };
}
