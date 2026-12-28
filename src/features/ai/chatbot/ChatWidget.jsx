import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bot, CalendarPlus, RotateCcw, Send, X } from 'lucide-react';
import { getChatInfo, sendChatMessage } from '../aiApi';
import { useAuth } from '../../../context/AuthContext';
import ChatGptChat from './ChatGptChat';

const WELCOME = { from: 'bot', text: 'Hi! I am the LabNova assistant. I can help you find computer labs, explain booking, pricing and cancellation, and summarise your bookings.' };
const DEFAULT_SUGGESTIONS = ['How do I book a lab?', 'Find labs in Surat', 'How much does a lab cost?', 'What is the cancellation policy?', 'Show my booking summary'];
const KEY = 'labnova_chat_v1';
const load = () => { try { const v = JSON.parse(sessionStorage.getItem(KEY)); return Array.isArray(v) && v.length ? v : [WELCOME]; } catch { return [WELCOME]; } };

/** Classic floating chatbot. Mount once (e.g. in App.jsx). labLink(lab) decides where lab results link to. */
function ClassicChat({ labLink = (l) => `/labs/${l.id}`, defaultOpen = false }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(defaultOpen); const [messages, setMessages] = useState(load); const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false); const [mode, setMode] = useState(null); const [suggestions, setSuggestions] = useState(DEFAULT_SUGGESTIONS);
  const end = useRef(null); const input = useRef(null); const busyRef = useRef(false); const messagesRef = useRef(messages); messagesRef.current = messages;
  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(messages.slice(-40))); } catch { /* storage unavailable */ } }, [messages]);
  useEffect(() => { if (open) { input.current?.focus(); if (!mode) getChatInfo().then((i) => { setMode(i.mode); if (i.suggestions?.length) setSuggestions(i.suggestions); }).catch(() => {}); } }, [open]); // eslint-disable-line
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [messages, busy, open]);
  useEffect(() => { if (!open) return; const onKey = (e) => e.key === 'Escape' && setOpen(false); document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey); }, [open]);

  const send = useCallback(async (raw) => {
    const text = String(raw || '').trim(); if (!text || busyRef.current) return;
    busyRef.current = true; setBusy(true); setValue('');
    const history = messagesRef.current.filter((m) => m !== WELCOME).slice(-6).map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', text: String(m.text).slice(0, 500) }));
    setMessages((m) => [...m, { from: 'me', text }]);
    try {
      const r = await sendChatMessage(text, history); setMode(r.mode);
      setMessages((m) => [...m, { from: 'bot', text: r.reply, labs: r.labs || [], action: r.action || null }]); if (r.suggestions?.length) setSuggestions(r.suggestions);
      if (r.action?.to && r.action.auto) setTimeout(() => { setOpen(false); nav(r.action.to); }, 800);
    } catch (e) { setMessages((m) => [...m, { from: 'bot', error: true, text: `Sorry, I could not answer that: ${e.message}` }]); }
    finally { busyRef.current = false; setBusy(false); }
  }, []);
  // lets any page open the chat with a question: window.dispatchEvent(new CustomEvent('labnova:chat-open',{detail:{question}}))
  useEffect(() => { const h = (e) => { setOpen(true); if (e.detail?.question) send(e.detail.question); }; window.addEventListener('labnova:chat-open', h); return () => window.removeEventListener('labnova:chat-open', h); }, [send]);
  const clear = () => { setMessages([WELCOME]); setSuggestions(DEFAULT_SUGGESTIONS); try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } };

  return <div className="cb-root">
    {open && <section className="cb-window" role="dialog" aria-label="LabNova assistant">
      <header className="cb-head"><span className="cb-avatar"><Bot size={18} /></span><div><b>LabNova Assistant</b><small>{mode === 'ai_provider' ? 'AI-powered answers' : mode === 'rule_based' ? 'Demo assistant · predefined answers' : 'Ask me anything'}</small></div>
        <button className="cb-icon" onClick={clear} aria-label="Clear conversation" title="Clear conversation"><RotateCcw size={15} /></button>
        <button className="cb-icon" onClick={() => setOpen(false)} aria-label="Close chat"><X size={17} /></button></header>
      <div className="cb-body" aria-live="polite">
        {messages.map((m, i) => <div key={i} className={`cb-msg ${m.from === 'me' ? 'cb-me' : 'cb-bot'} ${m.error ? 'cb-err' : ''}`}><p>{m.text}</p>
          {m.labs?.length > 0 && <div className="cb-labs">{m.labs.map((l) => <Link key={l.id} to={labLink(l)} onClick={() => setOpen(false)}><b>{l.name}</b><small>{l.city} · ₹{l.hourlyRate}/hour · {l.availableComputers} computers available</small></Link>)}</div>}
          {m.action?.to && <Link className="cb-action" to={m.action.to} onClick={() => setOpen(false)}><CalendarPlus size={13} /> {m.action.label || 'Open booking form'}</Link>}</div>)}
        {busy && <div className="cb-msg cb-bot cb-typing" role="status"><p>Typing…</p></div>}
        <div ref={end} />
      </div>
      <div className="cb-suggest">{suggestions.slice(0, 5).map((q) => <button key={q} disabled={busy} onClick={() => send(q)}>{q}</button>)}</div>
      <form className="cb-form" onSubmit={(e) => { e.preventDefault(); send(value); }}>
        <input ref={input} aria-label="Type your message" value={value} maxLength={500} onChange={(e) => setValue(e.target.value)} placeholder="Type your question…" disabled={busy} />
        <button aria-label="Send message" disabled={busy || !value.trim()}><Send size={16} /></button></form>
      <p className="cb-note">{mode === 'ai_provider' ? 'AI answers can be wrong. Confirm details on the lab page.' : 'Demo assistant: predefined answers + live lab listings. Not an AI model.'}</p>
    </section>}
  </div>;
}

/** Only the user/company portal gets the ChatGPT-style full-screen assistant; owner and admin panels have no assistant widget; public/guest pages keep the classic widget (no floating button — opened by page events, e.g. smart suggestions). */
export default function ChatWidget(props) {
  const auth = useAuth();
  const { pathname } = useLocation();
  const user = auth?.user;
  if (user && user.role === 'user') {
    // The /assistant route renders the full-page LabNova AI experience itself.
    if (pathname === '/assistant') return null;
    return <ChatGptChat {...props} user={user} />;
  }
  // Owner and admin dashboards do not expose the AI assistant or its floating logo.
  if (user && (user.role === 'owner' || user.role === 'admin')) return null;
  return <ClassicChat {...props} />;
}
