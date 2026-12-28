import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { getDemand } from '../aiApi';
import DemandView from './DemandView';

/** scope: 'owner' (own labs only) or 'admin' (whole platform). The backend enforces the role; this only picks the endpoint. */
export default function DemandDashboard({ scope = 'owner' }) {
  const [mode, setMode] = useState('auto'); const [state, setState] = useState({ loading: true, error: '', data: null });
  const load = useCallback(() => { setState((s) => ({ ...s, loading: true, error: '' })); getDemand(scope, mode).then((data) => setState({ loading: false, error: '', data })).catch((e) => setState({ loading: false, error: e.message, data: null })); }, [scope, mode]);
  useEffect(() => { load(); }, [load]);
  return <div className="ai-dashboard">
    <div className="ai-toolbar"><label className="ai-check"><input type="checkbox" checked={mode === 'sample'} onChange={(e) => setMode(e.target.checked ? 'sample' : 'auto')} /> Show demo data</label>
      <button className="btn btn-outline ai-refresh" onClick={load} disabled={state.loading}><RefreshCw size={14} /> Refresh</button></div>
    {state.loading && !state.data && <p className="ai-empty" aria-busy="true">Loading analytics…</p>}
    {state.error && <div className="ai-banner ai-banner-error" role="alert"><b>Could not load analytics</b><span>{state.error}</span></div>}
    {state.data && <DemandView data={state.data} scope={scope} />}
  </div>;
}
