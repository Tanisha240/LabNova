import { useEffect, useState } from 'react';
import { Bot, CheckCircle2, Eye, EyeOff, KeyRound, PlugZap, Save, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import Shell from '../components/Shell';
import { ConfirmDialog, ErrorBox, Field, Success, Skeleton } from '../components/ui';

const PRESETS = {
  openai: { label: 'OpenAI', url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
  groq: { label: 'Groq', url: 'https://api.groq.com/openai/v1/chat/completions', model: 'llama-3.3-70b-versatile' },
  openrouter: { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1/chat/completions', model: 'openai/gpt-4o-mini' },
  gemini: { label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'gemini-2.0-flash' },
  custom: { label: 'Custom / other OpenAI-compatible API', url: '', model: '' }
};
const SOURCE_LABEL = { admin: 'Saved in AI Control', env: 'Server environment (.env)', none: 'Not configured' };

/** Admin panel: paste the LLM API key used by the LabNova chatbot and AI assistant. */
export function AdminAiControl() {
  const [cfg, setCfg] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');
  const [form, setForm] = useState({ provider: 'openai', apiKey: '', apiUrl: PRESETS.openai.url, model: PRESETS.openai.model });
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [askClear, setAskClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const applyCfg = (data) => {
    setCfg(data);
    setForm({ provider: PRESETS[data.provider] ? data.provider : 'custom', apiKey: '', apiUrl: data.apiUrl || PRESETS.openai.url, model: data.model || PRESETS.openai.model });
  };
  const load = () => {
    setLoading(true); setLoadErr('');
    api('/admin/ai-config').then((r) => applyCfg(r.data)).catch((e) => setLoadErr(e.message)).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const set = (key) => (ev) => setForm((f) => ({ ...f, [key]: ev.target.value }));
  const pickProvider = (ev) => {
    const provider = ev.target.value;
    const preset = PRESETS[provider];
    setForm((f) => ({ ...f, provider, ...(preset && provider !== 'custom' && preset.url ? { apiUrl: preset.url, model: preset.model } : {}) }));
  };

  const save = async (ev) => {
    ev.preventDefault(); setErr(''); setOk('');
    if (cfg?.source !== 'admin' && !form.apiKey.trim()) return setErr('Paste your LLM API key to connect the provider.');
    if (!/^https?:\/\//i.test(form.apiUrl.trim())) return setErr('API URL must start with http:// or https://');
    if (!form.model.trim()) return setErr('Enter a model name.');
    setBusy(true);
    try {
      const r = await api('/admin/ai-config', { method: 'PUT', body: { provider: form.provider, apiKey: form.apiKey.trim(), apiUrl: form.apiUrl.trim(), model: form.model.trim() } });
      applyCfg(r.data); setOk(r.message || 'AI settings saved.');
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const test = async () => {
    setErr(''); setOk(''); setTesting(true);
    try {
      const r = await api('/admin/ai-config/test', { method: 'POST' });
      if (r.data?.ok) setOk(r.data.message); else setErr(r.data?.message || 'Connection test failed.');
    } catch (e) { setErr(e.message); } finally { setTesting(false); }
  };

  const clearKey = async () => {
    setClearing(true); setErr(''); setOk('');
    try {
      const r = await api('/admin/ai-config', { method: 'DELETE' });
      applyCfg(r.data); setAskClear(false); setOk(r.message || 'Stored API key removed.');
    } catch (e) { setErr(e.message); } finally { setClearing(false); }
  };

  const configured = Boolean(cfg?.configured);
  const pill = configured ? (cfg.source === 'admin' ? 'Connected · admin key' : 'Connected · server key') : 'Not connected';

  return <Shell title="AI Control" subtitle="Connect your LLM provider — this API key powers the LabNova chatbot for signed-in users">
    <ErrorBox message={loadErr} onRetry={load} />
    {loading && !cfg ? <Skeleton rows={4} /> : cfg && <>
      <div className="ai-ctl-grid">
        <form className="p3-card" onSubmit={save}>
          <div className="p5-section-head"><h3><Sparkles size={16} /> LLM provider</h3><span className={`ai-ctl-pill ${configured ? 'on' : 'off'}`}>{configured && <CheckCircle2 size={12} />}{pill}</span></div>
          <Field label="Provider preset">
            <select value={form.provider} onChange={pickProvider}>
              {Object.entries(PRESETS).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
            </select>
          </Field>
          <Field label="LLM API key">
            <div className="ai-ctl-key">
              <input type={showKey ? 'text' : 'password'} value={form.apiKey} onChange={set('apiKey')} autoComplete="off" spellCheck="false"
                placeholder={cfg.source === 'admin' ? `Saved: ${cfg.maskedKey} — leave blank to keep the current key` : 'Paste your LLM API key (e.g. sk-...)'} />
              <button type="button" className="ai-ctl-eye" onClick={() => setShowKey((v) => !v)} aria-label={showKey ? 'Hide API key' : 'Show API key'}>{showKey ? <EyeOff size={16} /> : <Eye size={16} />}</button>
            </div>
          </Field>
          <div className="p3-grid2">
            <Field label="API endpoint URL"><input value={form.apiUrl} onChange={set('apiUrl')} placeholder="https://api.openai.com/v1/chat/completions" spellCheck="false" /></Field>
            <Field label="Model"><input value={form.model} onChange={set('model')} placeholder="gpt-4o-mini" spellCheck="false" /></Field>
          </div>
          <p className="ai-ctl-hint">The key is encrypted before it is stored and is never shown again in full. Pasting a new key replaces the old one immediately; the chatbot switches to AI answers on the next message.</p>
          <Success message={ok} />
          <ErrorBox message={err} />
          <div className="ai-ctl-actions">
            <button className="btn btn-primary" type="submit" disabled={busy || testing}><Save size={15} /> {busy ? 'Saving…' : 'Save AI settings'}</button>
            <button className="btn btn-outline" type="button" onClick={test} disabled={busy || testing || !configured}><PlugZap size={15} /> {testing ? 'Testing…' : 'Test connection'}</button>
          </div>
        </form>

        <div className="p3-card">
          <div className="p5-section-head"><h3>Active configuration</h3></div>
          <div className="ai-ctl-status">
            <div className="ai-ctl-row"><small>Status</small><b>{configured ? 'Active — chatbot uses LLM' : 'Inactive — demo assistant'}</b></div>
            <div className="ai-ctl-row"><small>Key source</small><b>{SOURCE_LABEL[cfg.source] || SOURCE_LABEL.none}</b></div>
            <div className="ai-ctl-row"><small>API key</small><b>{cfg.maskedKey || 'No key saved'}</b></div>
            <div className="ai-ctl-row"><small>Provider</small><b>{PRESETS[cfg.provider]?.label || 'Custom'}</b></div>
            <div className="ai-ctl-row"><small>Endpoint</small><b>{cfg.apiUrl}</b></div>
            <div className="ai-ctl-row"><small>Model</small><b>{cfg.model}</b></div>
            {cfg.updatedAt && <div className="ai-ctl-row"><small>Last updated</small><b>{new Date(cfg.updatedAt).toLocaleString()}{cfg.updatedByName ? ` · ${cfg.updatedByName}` : ''}</b></div>}
          </div>
          {cfg.source === 'admin' && <div className="ai-ctl-actions" style={{ marginTop: 14 }}>
            <button className="btn btn-outline" type="button" onClick={() => setAskClear(true)}><Trash2 size={15} /> Remove stored key</button>
          </div>}
        </div>
      </div>

      <div className="p3-card" style={{ marginTop: 14 }}>
        <div className="p5-section-head"><h3>Where this key is used</h3></div>
        <div className="ai-ctl-uses">
          <div><span className="ai-ctl-use-icon"><Bot size={17} /></span><div><b>Floating chatbot</b><small>Every signed-in user's chat widget answers with your LLM provider and the live LabNova lab data. Without a key it falls back to the demo assistant.</small></div></div>
          <div><span className="ai-ctl-use-icon"><KeyRound size={17} /></span><div><b>AI assistant page</b><small>The protected assistant page also uses this key when it is configured.</small></div></div>
          <div><span className="ai-ctl-use-icon"><ShieldCheck size={17} /></span><div><b>Server-side only</b><small>Keys stay on the backend and are sent only to your chosen provider. Users never see the key.</small></div></div>
        </div>
      </div>
    </>}
    <ConfirmDialog open={askClear} title="Remove stored API key?" text="The chatbot will fall back to the server .env key (if any) or the rule-based demo assistant. You can paste a new key at any time." confirmLabel="Remove key" busy={clearing} onConfirm={clearKey} onCancel={() => setAskClear(false)} />
  </Shell>;
}
