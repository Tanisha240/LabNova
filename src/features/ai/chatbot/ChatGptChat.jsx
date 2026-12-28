import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bot, CalendarDays, CalendarPlus, IndianRupee, LayoutDashboard, ListChecks, LogOut, MapPin, PanelLeft, Plus, Send, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { getChatInfo, sendChatMessage } from '../aiApi';
import { api, money } from '../../../lib/api';
import { useAuth } from '../../../context/AuthContext';

const DEFAULT_SUGGESTIONS = ['How do I book a lab?', 'Find labs in Surat', 'How much does a lab cost?', 'What is the cancellation policy?', 'Show my booking summary'];
const SUGGESTION_ICONS = [CalendarDays, MapPin, IndianRupee, ShieldCheck, ListChecks];
const MAX_CHATS = 30;
const AUTO_OPEN_KEY = 'labnova_open_chat_after_login';
const WIZARD_OTHER = 'Other — type it below';
const makeId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const storeKey = (user) => `labnova_gpt_chats_v1_${user?.id || user?._id || user?.email || 'user'}`;
const pad = (n) => String(n).padStart(2, '0');
const fmtDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
const addHours = (hhmm, h) => { const [H, M] = String(hhmm).split(':').map(Number); const t = H * 60 + M + h * 60; return t < 1440 ? `${pad(Math.floor(t / 60))}:${pad(t % 60)}` : null; };

/** Start hours still bookable on a date (skips hours already passed when the date is today). */
const futureStartHours = (lab, dateIso) => {
  const openH = lab?.operatingHours?.open ? Number(String(lab.operatingHours.open).slice(0, 2)) : 9;
  const closeH = lab?.operatingHours?.close ? Number(String(lab.operatingHours.close).slice(0, 2)) : 22;
  const now = new Date();
  const isToday = dateIso === `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const out = [];
  for (let h = openH; h < closeH; h++) {
    if (isToday && new Date(`${dateIso}T${pad(h)}:00:00`) <= now) continue;
    out.push(h);
  }
  return out;
};
const closeHour = (lab) => (lab?.operatingHours?.close ? Number(String(lab.operatingHours.close).slice(0, 2)) : 22);

/** Horizontal answer options for the guided booking chat, shown above the typing area. */
const wizardOptions = (w) => {
  if (!w) return [];
  const a = w.answers || {};
  if (w.step === 'lab') return w.labs.map((l) => ({ label: `${l.name} · ${l.city} · ₹${l.hourlyRate}/hr`, value: String(l._id) }));
  if (w.step === 'date') {
    const out = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(); d.setDate(d.getDate() + i);
      out.push({ label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }), value: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` });
    }
    return out;
  }
  if (w.step === 'start') {
    const lab = w.labs.find((l) => String(l._id) === String(a.labId));
    return futureStartHours(lab, a.date).map((h) => ({ label: `${pad(h)}:00`, value: `${pad(h)}:00` }));
  }
  if (w.step === 'duration') {
    const lab = w.labs.find((l) => String(l._id) === String(a.labId));
    const maxH = Math.max(1, Math.min(4, closeHour(lab) - Number(String(a.startTime).slice(0, 2))));
    return Array.from({ length: maxH }, (_, i) => i + 1).map((h) => ({ label: `${h} hour${h > 1 ? 's' : ''}`, value: String(h) }));
  }
  if (w.step === 'computers') {
    const max = Math.max(1, Math.min(w.avail ?? 30, 30));
    return [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30].filter((n) => n <= max).map((n) => ({ label: String(n), value: String(n) }));
  }
  if (w.step === 'purpose') return ['Coding workshop', 'Exam / test', 'Training class', 'Project work', WIZARD_OTHER].map((s) => ({ label: s, value: s }));
  return [];
};

function loadStore(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    if (v && Array.isArray(v.chats)) return { chats: v.chats, activeId: v.activeId || null };
  } catch { /* storage unavailable */ }
  return { chats: [], activeId: null };
}

/** LabNova AI — full-page / full-screen assistant in the LabNova warm style for the user/company portal only. Owner and admin panels hide the assistant; guests keep the classic widget. Branding stays "LabNova AI". */
export default function ChatGptChat({ user, labLink = (l) => `/labs/${l.id}`, defaultOpen = false, page = false }) {
  const auth = useAuth();
  const nav = useNavigate();
  const key = storeKey(user);
  const [store, setStore] = useState(() => loadStore(key));
  const { chats, activeId } = store;
  const [open, setOpen] = useState(defaultOpen);
  const [sidebar, setSidebar] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyChatId, setBusyChatId] = useState(null);
  const [mode, setMode] = useState(null);
  const [suggestions, setSuggestions] = useState(DEFAULT_SUGGESTIONS);
  const [wizard, setWizard] = useState(null); // guided booking chat: { step, answers, labs, chatId, avail, quote }
  const busyRef = useRef(false); const endRef = useRef(null); const inputRef = useRef(null);
  const visible = page || open;

  // Each account keeps its own conversation history on this device.
  useEffect(() => { setStore(loadStore(key)); setValue(''); }, [key]);
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify({ chats: chats.slice(0, MAX_CHATS), activeId })); } catch { /* storage unavailable */ } }, [chats, activeId, key]);
  useEffect(() => {
    if (!visible || mode) return;
    getChatInfo().then((i) => { setMode(i.mode); if (i.suggestions?.length) setSuggestions(i.suggestions); }).catch(() => {});
  }, [visible, mode]);
  useEffect(() => {
    if (!open || page) return;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, page]);
  useEffect(() => { if (visible) inputRef.current?.focus(); }, [visible, activeId]);

  const active = chats.find((c) => c.id === activeId) || null;
  const messages = active?.messages || [];
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [messages.length, busyChatId, activeId, visible]);

  const appendMessage = (chatId, msg) => setStore((s) => ({
    ...s,
    chats: s.chats.map((c) => (c.id === chatId ? { ...c, messages: [...c.messages, msg], updatedAt: Date.now() } : c))
  }));
  const pushBot = (chatId, text) => appendMessage(chatId, { from: 'bot', text });

  // Guided booking chat: asks the booking questions one by one with option chips above the typing area,
  // then opens the /book form pre-filled so the user only confirms the final booking.
  const startWizard = async (action, chatId) => {
    let labs = [];
    try { labs = (await api('/labs')).data || []; } catch { /* labs unavailable */ }
    const answers = action?.labId ? { labId: String(action.labId) } : {};
    if (!labs.length) {
      setWizard({ step: 'done', answers, labs, chatId, avail: null, quote: null });
      pushBot(chatId, 'There are no approved labs to book right now. Please try again later or check the Explore page.');
      return;
    }
    const preset = answers.labId ? labs.find((l) => String(l._id) === answers.labId) : null;
    if (preset) {
      Object.assign(answers, { labName: preset.name, labCity: preset.city });
      setWizard({ step: 'date', answers, labs, chatId, avail: null, quote: null });
      pushBot(chatId, `Lab selected: ${preset.name} (${preset.city}, ₹${preset.hourlyRate}/hour). Which date works for you?`);
    } else {
      setWizard({ step: 'lab', answers, labs, chatId, avail: null, quote: null });
      pushBot(chatId, 'Great! Which lab would you like to book? Pick one from the options below.');
    }
  };

  const finishWizard = async (w, a, chatId) => {
    setWizard({ ...w, step: 'quote', answers: a });
    busyRef.current = true; setBusy(true); setBusyChatId(chatId);
    try {
      let quote = null;
      try { const r = await api('/bookings/quote', { params: { labId: a.labId, date: a.date, startTime: a.startTime, endTime: a.endTime, quantity: a.quantity } }); quote = r.data || null; } catch { /* quote unavailable */ }
      const lines = [
        'Here is your booking summary:',
        `Lab: ${a.labName} (${a.labCity})`,
        `Date: ${fmtDate(a.date)}`,
        `Time: ${a.startTime}–${a.endTime}`,
        `Computers: ${a.quantity}`,
        `Purpose: ${a.purpose || '(not set)'}`,
      ];
      if (quote) lines.push(`Final amount: ${money(quote.amount)} (${quote.hours} hour(s) × ₹${quote.hourlyRate} × ${quote.quantity} computer(s))`);
      lines.push('Opening the booking form with these details for final confirmation…');
      setWizard({ ...w, step: 'done', answers: a, quote });
      pushBot(chatId, lines.join('\n'));
      // Last step: open the filled booking form directly for the final confirmation.
      const q = new URLSearchParams({ lab: a.labId, date: a.date, start: a.startTime, end: a.endTime, qty: String(a.quantity) });
      if (a.purpose) q.set('purpose', a.purpose);
      setTimeout(() => { setOpen(false); setSidebar(false); nav(`/book?${q.toString()}`); }, 900);
    } finally { busyRef.current = false; setBusy(false); setBusyChatId(null); }
  };

  const answerWizard = async (raw) => {
    const w = wizard; if (!w) return;
    const text = String(raw || '').trim();
    if (!text) return;
    const chatId = w.chatId;
    const a = { ...w.answers };
    const opt = wizardOptions(w).find((o) => o.value === text || o.label.toLowerCase() === text.toLowerCase());
    const value = opt ? opt.value : text;
    if (w.step === 'lab') {
      const lab = w.labs.find((l) => String(l._id) === String(value));
      if (!lab) { pushBot(chatId, 'Please pick one of the labs listed above.'); return; }
      Object.assign(a, { labId: String(lab._id), labName: lab.name, labCity: lab.city });
      setWizard({ ...w, step: 'date', answers: a });
      pushBot(chatId, `Lab selected: ${lab.name} (${lab.city}, ₹${lab.hourlyRate}/hour). Which date works for you?`);
      return;
    }
    if (w.step === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) { pushBot(chatId, 'Please pick a date from the options above.'); return; }
      const lab = w.labs.find((l) => String(l._id) === String(a.labId));
      if (!futureStartHours(lab, value).length) {
        pushBot(chatId, `The lab is closed for the rest of ${fmtDate(value)}${lab?.operatingHours?.open ? ` (open ${lab.operatingHours.open}–${lab.operatingHours.close})` : ''}. Please pick another date.`);
        return;
      }
      a.date = value;
      setWizard({ ...w, step: 'start', answers: a });
      pushBot(chatId, `What start time do you need on ${fmtDate(value)}?`);
      return;
    }
    if (w.step === 'start') {
      if (!/^\d{2}:\d{2}$/.test(value)) { pushBot(chatId, 'Please pick a start time from the options above.'); return; }
      if (new Date(`${a.date}T${value}:00`) <= new Date()) { pushBot(chatId, 'That start time has already passed today. Please pick a later time from the options above.'); return; }
      a.startTime = value;
      setWizard({ ...w, step: 'duration', answers: a });
      pushBot(chatId, 'How long do you need the lab?');
      return;
    }
    if (w.step === 'duration') {
      const h = Number(value);
      const end = addHours(a.startTime, h);
      const lab = w.labs.find((l) => String(l._id) === String(a.labId));
      if (!Number.isInteger(h) || h < 1 || h > 8 || !end) { pushBot(chatId, 'Please pick a duration from the options above.'); return; }
      if (end > `${pad(closeHour(lab))}:00` && closeHour(lab) < 24) { pushBot(chatId, `That would run past the lab closing time (${lab?.operatingHours?.close || '22:00'}). Pick a shorter duration or an earlier start time.`); return; }
      Object.assign(a, { durationHours: h, endTime: end });
      setWizard({ ...w, step: 'checking', answers: a });
      busyRef.current = true; setBusy(true); setBusyChatId(chatId);
      try {
        let avail = null;
        try { const r = await api('/bookings/availability', { params: { labId: a.labId, date: a.date, startTime: a.startTime, endTime: a.endTime } }); avail = r.data?.available ?? null; } catch { /* availability unavailable */ }
        if (avail === 0) {
          delete a.startTime; delete a.endTime; delete a.durationHours;
          setWizard({ ...w, step: 'start', answers: a, avail });
          pushBot(chatId, `Hmm, no computers are free on ${fmtDate(a.date)} for that slot. Let's pick another start time.`);
          return;
        }
        setWizard({ ...w, step: 'computers', answers: a, avail });
        pushBot(chatId, avail != null ? `${avail} computer(s) are free for ${fmtDate(a.date)} ${a.startTime}–${a.endTime}. How many computers do you need?` : 'How many computers do you need?');
      } finally { busyRef.current = false; setBusy(false); setBusyChatId(null); }
      return;
    }
    if (w.step === 'computers') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || (w.avail != null && n > w.avail)) { pushBot(chatId, `Please pick a number from the options above${w.avail != null ? ` (max ${w.avail})` : ''}.`); return; }
      a.quantity = n;
      setWizard({ ...w, step: 'purpose', answers: a });
      pushBot(chatId, 'What is the purpose of the booking? Pick an option or type your own.');
      return;
    }
    if (w.step === 'purpose') {
      if (value === WIZARD_OTHER) { setWizard({ ...w, step: 'purpose-text' }); pushBot(chatId, 'Sure — type the purpose of the booking below.'); return; }
      a.purpose = value;
      await finishWizard(w, a, chatId);
      return;
    }
    if (w.step === 'purpose-text') {
      a.purpose = text.slice(0, 500);
      await finishWizard(w, a, chatId);
      return;
    }
  };

  const send = async (raw) => {
    const text = String(raw || '').trim();
    if (!text || busyRef.current) return;
    if (wizard && wizard.step !== 'done') { await answerWizard(text); return; }
    busyRef.current = true; setBusy(true); setValue('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
    const current = chats.find((c) => c.id === activeId);
    const chatId = current ? current.id : makeId();
    const history = (current?.messages || []).filter((m) => !m.error && m.text).slice(-6).map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', text: String(m.text).slice(0, 500) }));
    if (current) {
      appendMessage(chatId, { from: 'me', text });
    } else {
      setStore((s) => ({ ...s, activeId: chatId, chats: [{ id: chatId, title: text.slice(0, 48), messages: [{ from: 'me', text }], updatedAt: Date.now() }, ...s.chats].slice(0, MAX_CHATS) }));
    }
    setBusyChatId(chatId);
    try {
      const r = await sendChatMessage(text, history);
      setMode(r.mode);
      appendMessage(chatId, { from: 'bot', text: r.reply, labs: r.labs || [], action: r.action || null });
      if (r.suggestions?.length) setSuggestions(r.suggestions);
      if (r.action?.type === 'book' && r.action.auto) {
        // Booking intent: run the guided booking chat, then open the pre-filled form for confirmation.
        setTimeout(() => { startWizard(r.action, chatId); }, 400);
      }
    } catch (e) {
      appendMessage(chatId, { from: 'bot', error: true, text: `Sorry, I could not answer that: ${e.message}` });
    } finally { busyRef.current = false; setBusy(false); setBusyChatId(null); }
  };

  // Open automatically once right after a user/company portal login, and let any page open the chat with a question:
  // window.dispatchEvent(new CustomEvent('labnova:chat-open', { detail: { question } }))
  useEffect(() => {
    try {
      if (sessionStorage.getItem(AUTO_OPEN_KEY)) {
        sessionStorage.removeItem(AUTO_OPEN_KEY);
        // Fresh login starts on the new chat screen; older chats stay in the sidebar.
        setStore((s) => ({ ...s, activeId: null }));
        // Do not cover the booking form when the user landed on /book to book a lab.
        if (!page && window.location.pathname !== '/book') setOpen(true);
      }
    } catch { /* storage unavailable */ }
    if (page) return undefined;
    const h = (e) => { setOpen(true); if (e.detail?.question) send(e.detail.question); };
    window.addEventListener('labnova:chat-open', h);
    return () => window.removeEventListener('labnova:chat-open', h);
  });

  const leave = () => { if (!page) setOpen(false); setSidebar(false); };
  const newChat = () => { setStore((s) => ({ ...s, activeId: null })); setValue(''); setSidebar(false); setWizard(null); if (!page) setOpen(true); };
  const openChat = (id) => { setStore((s) => ({ ...s, activeId: id })); setSidebar(false); };
  const deleteChat = (id, e) => {
    e.stopPropagation();
    setStore((s) => ({ ...s, chats: s.chats.filter((c) => c.id !== id), activeId: s.activeId === id ? null : s.activeId }));
  };
  const handleLogout = () => { leave(); auth?.logout?.(); };

  // No floating assistant button anywhere: the user portal opens the assistant from the sidebar ("AI assistant") or automatically after login.
  if (!visible) return null;

  const firstName = String(user?.name || '').trim().split(/\s+/)[0] || 'there';
  const initials = String(user?.name || 'U').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || 'U';
  const modeSub = mode === 'ai_provider' ? 'AI-powered' : mode === 'rule_based' ? 'Demo assistant' : 'AI assistant';
  const orderedChats = [...chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const note = mode === 'ai_provider' ? 'LabNova AI can make mistakes. Confirm important details on the lab page.' : 'Demo assistant: predefined answers + live lab listings. Confirm important details on the lab page.';
  const composer = <form className="lai-composer" onSubmit={(e) => { e.preventDefault(); send(value); }}>
    <textarea ref={inputRef} rows={1} aria-label="Type your message" placeholder="Message LabNova AI..." value={value} maxLength={500}
      onChange={(e) => { setValue(e.target.value); const el = e.target; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 160)}px`; }}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(value); } }} />
    <button type="submit" aria-label="Send message" disabled={busy || !value.trim()}><Send size={18} /></button>
  </form>;

  return <div className="lai-shell" role="dialog" aria-modal="true" aria-label="LabNova AI assistant">
    <aside className={sidebar ? 'lai-side show' : 'lai-side'}>
      <div className="lai-brand">
        <Link to="/dashboard" className="lai-logo" onClick={leave}><span className="lai-logo-mark"><Sparkles size={17} /></span><span className="lai-logo-text"><b>LabNova AI</b><small>Assistant</small></span></Link>
        <button className="lai-side-x" onClick={() => setSidebar(false)} aria-label="Close chat history"><X size={16} /></button>
      </div>
      <button className="lai-new" onClick={newChat}><Plus size={16} /> New chat</button>
      <small className="lai-label">Recent chats</small>
      <div className="lai-chats">
        {orderedChats.length === 0 && <p className="lai-side-empty">No conversations yet. Start a new chat.</p>}
        {orderedChats.map((c) => <button key={c.id} className={'lai-chat-item' + (c.id === activeId ? ' active' : '')} onClick={() => openChat(c.id)} title={c.title}>
          <span>{c.title || 'New chat'}</span>
          <i role="button" tabIndex={0} aria-label={`Delete chat ${c.title || 'New chat'}`} onClick={(e) => deleteChat(c.id, e)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); deleteChat(c.id, e); } }}><Trash2 size={14} /></i>
        </button>)}
      </div>
      <nav className="lai-nav" aria-label="User portal shortcuts">
        <Link to="/dashboard" onClick={leave}><LayoutDashboard size={17} /> Dashboard</Link>
        <Link to="/bookings" onClick={leave}><CalendarDays size={17} /> My bookings</Link>
      </nav>
      <div className="lai-user">
        <span className="lai-avatar">{initials}</span>
        <div><b>{user?.name || 'LabNova user'}</b><small>{user?.email || ''}</small></div>
        <button className="lai-logout" onClick={handleLogout} aria-label="Log out" title="Log out"><LogOut size={17} /></button>
      </div>
    </aside>
    {sidebar && <div className="lai-backdrop" onClick={() => setSidebar(false)} />}

    <section className="lai-main">
      <header className="lai-top">
        <button className="lai-menu" onClick={() => setSidebar(true)} aria-label="Toggle chat history"><PanelLeft size={18} /></button>
        <span className="lai-bot"><Bot size={19} /></span>
        <div className="lai-top-title"><b>LabNova AI</b><small>{modeSub}</small></div>
        <Link className="lai-dash-btn" to="/dashboard" onClick={leave}><LayoutDashboard size={15} /> Dashboard</Link>
        {!page && <button className="lai-close" onClick={() => setOpen(false)} aria-label="Close chat"><X size={19} /></button>}
      </header>

      {messages.length === 0 ? <div className="lai-welcome">
        <span className="lai-welcome-icon"><Bot size={27} /></span>
        <h2>Hi {firstName}, what can I help with?</h2>
        <p>Ask about computer labs, bookings, pricing, cancellations or your booking summary.</p>
        <div className="lai-welcome-composer">{composer}</div>
        <div className="lai-prompts">
          {suggestions.slice(0, 5).map((q, i) => { const I = SUGGESTION_ICONS[i % SUGGESTION_ICONS.length]; return <button key={q} disabled={busy} onClick={() => send(q)}><I size={14} /><span>{q}</span></button>; })}
        </div>
        <p className="lai-note">{note}</p>
      </div> : <div className="lai-thread" aria-live="polite">
        {messages.map((m, i) => m.from === 'me'
          ? <div key={i} className="lai-row me"><div className="lai-bubble me">{m.text}</div></div>
          : <div key={i} className="lai-row"><div className={'lai-bubble' + (m.error ? ' err' : '')}>{m.text}
              {m.labs?.length > 0 && <div className="lai-labs">{m.labs.map((l) => <Link key={l.id} to={labLink(l)} onClick={leave}><b>{l.name}</b><small>{l.city} · ₹{l.hourlyRate}/hour · {l.availableComputers} computers available</small></Link>)}</div>}
              {m.action?.to && <Link className="lai-action" to={m.action.to} onClick={leave}><CalendarPlus size={15} /> {m.action.label || 'Open booking form'}</Link>}
            </div></div>)}
        {busyChatId && busyChatId === activeId && <div className="lai-row"><div className="lai-bubble lai-typing" role="status"><i /><i /><i /><span>Thinking…</span></div></div>}
        <div ref={endRef} />
      </div>}

      {messages.length > 0 && <div className="lai-bottom">
        {wizard && wizard.step !== 'done' && wizardOptions(wizard).length > 0 && <div className="lai-opts" role="listbox" aria-label="Booking answer options">
          {wizardOptions(wizard).map((o) => <button key={`${o.value}-${o.label}`} type="button" disabled={busy} onClick={() => answerWizard(o.value)}>{o.label}</button>)}
        </div>}
        {composer}
        <p className="lai-note">{note}</p>
      </div>}
    </section>
  </div>;
}
