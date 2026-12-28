import { Link } from 'react-router-dom';
import DemandDashboard from '../features/ai/analytics/DemandDashboard';
import SmartSuggestions from '../features/ai/SmartSuggestions';
import { getStoredRole } from '../features/ai/aiApi';

/** One page, three portals: owner → own demand dashboard, admin → platform analytics, user → suggestions + FAQ.
 *  Pass role={...} if your Phase 3 keeps the logged-in user somewhere else; otherwise it is read from localStorage. */
export default function AiInsights({ role = getStoredRole() }) {
  const copy = { owner: ['LAB OWNER', 'Demand prediction', 'Booking trends, peak hours, utilization and expected demand for your labs.'], admin: ['ADMIN', 'Platform analytics', 'Booking demand and popular labs across LabNova.'], user: ['USER', 'Smart lab suggestions', 'Lab ideas and quick answers to common questions.'] }[role];
  return <div className="ai-page">
    <div className="dash-welcome"><div><span className="eyebrow">{copy ? copy[0] : 'AI INSIGHTS'}</span><h1>{copy ? copy[1] : 'AI insights'}</h1><p>{copy ? copy[2] : 'Please log in to see insights.'}</p></div></div>
    {!role ? <p className="ai-empty">Please <Link to="/login">log in</Link> to see AI insights.</p> : role === 'user' ? <SmartSuggestions /> : <DemandDashboard scope={role === 'admin' ? 'admin' : 'owner'} />}
  </div>;
}
