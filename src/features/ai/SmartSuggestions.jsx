import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, MessageCircle } from 'lucide-react';
import { getSuggestions, openChat } from './aiApi';
const FAQS = ['How do I book a lab?', 'How much does a lab cost?', 'What is the cancellation policy?', 'How do payments work?', 'What facilities do labs have?'];

/** User portal: suggestions from the user's booking cities + recent popularity, plus FAQ shortcuts that open the chatbot. */
export default function SmartSuggestions({ labLink = (l) => `/labs/${l.id}` }) {
  const [s, setS] = useState({ loading: true, error: '', data: [] });
  useEffect(() => { getSuggestions().then((data) => setS({ loading: false, error: '', data })).catch((e) => setS({ loading: false, error: e.message, data: [] })); }, []);
  return <div className="ai-suggest">
    <section className="dash-panel"><div className="panel-heading"><div><h3>Suggested labs for you</h3><p>Based on cities you booked in and what is popular lately. Rule-based, not an AI model.</p></div></div>
      {s.loading ? <p className="ai-empty">Loading…</p> : s.error ? <p className="ai-empty" role="alert">{s.error}</p> : s.data.length === 0 ? <p className="ai-empty">No approved labs to suggest yet.</p> :
        <div className="ai-suggest-grid">{s.data.map((l) => <Link key={l.id} to={labLink(l)} className="ai-suggest-card"><b>{l.name}</b><small className="ai-loc"><MapPin size={12} /> {l.city} · {l.institutionName}</small><span>₹{l.hourlyRate}/hour · {l.totalComputers} computers</span><em>{l.reason}</em></Link>)}</div>}</section>
    <section className="dash-panel"><div className="panel-heading"><div><h3>Frequently asked questions</h3><p>Tap a question to ask the assistant.</p></div></div>
      <div className="ai-faq">{FAQS.map((q) => <button key={q} onClick={() => openChat(q)}><MessageCircle size={14} /> {q}</button>)}</div></section>
  </div>;
}
