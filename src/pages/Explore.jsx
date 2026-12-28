import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, MapPin, ArrowUpRight, Monitor } from 'lucide-react';
import { api, money } from '../lib/api';
import { Skeleton, EmptyState, ErrorBox } from '../components/ui';
const init = { q: '', city: '', minPrice: '', maxPrice: '', minCapacity: '', available: '', sort: 'newest' };
export function LabCard({ l }) {
  return <article className="lab-card"><div className="lab-image">{l.images?.[0] ? <img src={l.images[0]} alt={l.name} loading="lazy" /> : <div className="p3-center" style={{ height: '100%' }}><Monitor size={34} /></div>}<span className="verified"><span /> Approved</span></div>
    <div className="lab-content"><span className="eyebrow">{l.institutionName}</span><h3>{l.name}</h3><p className="lab-location"><MapPin size={15} />{l.city}{l.state ? `, ${l.state}` : ''}</p>
      <div className="tag-row"><span>{l.capacity} computers</span><span>{l.availableComputers} free now</span></div>
      <div className="lab-card-bottom"><b>{money(l.hourlyRate)} / hour{l.dailyRate != null ? ` · ${money(l.dailyRate)} / day` : ''}</b><Link to={`/labs/${l._id}`}>View details <ArrowUpRight size={15} /></Link></div></div></article>;
}
export default function Explore() {
  const [f, setF] = useState(init); const [applied, setApplied] = useState(init);
  const [state, set] = useState({ data: [], loading: true, error: '' });
  const load = (p) => { set(s => ({ ...s, loading: true, error: '' })); api('/labs', { params: p }).then(r => set({ data: r.data, loading: false, error: '' })).catch(e => set({ data: [], loading: false, error: e.message })); };
  useEffect(() => { load(applied); }, [applied]);
  const upd = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target.checked ? 'true' : '') : e.target.value });
  return <><section className="page-hero"><div className="container"><span className="eyebrow">BROWSE COMPUTER LABS</span><h1>Find a lab for <em>what's next.</em></h1><p>Search approved computer laboratories by city, price, capacity and availability.</p></div></section>
    <section className="section explore-section"><div className="container">
      <form className="p3-card" onSubmit={e => { e.preventDefault(); setApplied(f); }}>
        <div className="p3-grid3">
          <div className="p3-field">Search<input value={f.q} onChange={upd('q')} placeholder="Lab, college or software" aria-label="Search" /></div>
          <div className="p3-field">City<input value={f.city} onChange={upd('city')} placeholder="e.g. Ahmedabad" aria-label="City" /></div>
          <div className="p3-field">Sort<select value={f.sort} onChange={upd('sort')}><option value="newest">Newest</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select></div>
          <div className="p3-field">Min price (₹/hr)<input type="number" min="0" value={f.minPrice} onChange={upd('minPrice')} /></div>
          <div className="p3-field">Max price (₹/hr)<input type="number" min="0" value={f.maxPrice} onChange={upd('maxPrice')} /></div>
          <div className="p3-field">Min computers<input type="number" min="1" value={f.minCapacity} onChange={upd('minCapacity')} /></div>
        </div>
        <div className="p3-row" style={{ marginTop: 14 }}><label className="p3-row" style={{ fontSize: 12 }}><input type="checkbox" checked={f.available === 'true'} onChange={upd('available')} /> Only labs with free computers</label>
          <button className="btn btn-primary" style={{ marginLeft: 'auto' }}><Search size={16} /> Search</button><button type="button" className="btn btn-outline" onClick={() => { setF(init); setApplied(init); }}>Clear</button></div>
      </form>
      <ErrorBox message={state.error} onRetry={() => load(applied)} />
      {state.loading ? <Skeleton rows={3} /> : !state.error && (state.data.length ? <><div className="results-head"><h2>{state.data.length} lab{state.data.length > 1 ? 's' : ''} found</h2></div><div className="lab-grid">{state.data.map(l => <LabCard key={l._id} l={l} />)}</div></>
        : <EmptyState title="No computer labs found" text="Try a different city or remove some filters." />)}
    </div></section></>;
}
