import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowUpRight, Mail, Lock, ShieldCheck, ShieldAlert } from 'lucide-react';
import Logo from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { ErrorBox, Success, Spinner } from '../components/ui';
import { api } from '../lib/api';

const Side = () => <div className="auth-side"><Logo light /><div className="auth-side-content"><span className="admin-auth-badge"><ShieldCheck size={12} /> ADMIN PORTAL</span><h1>Administrator <em>access.</em></h1><p>Sign in with your administrator credentials to review labs, manage users and oversee platform operations.</p><div className="auth-side-note"><ShieldCheck /><span>Restricted area. Actions are recorded in the activity log.</span></div></div><small>© 2026 LabNova</small></div>;

/** Admin portal. When no admin exists, shows the secure first-time setup screen; otherwise admin-only sign in. */
export default function AdminLogin() {
  const { login, logout, setupAdmin } = useAuth(); const nav = useNavigate(); const loc = useLocation();
  const [mode, setMode] = useState('checking'); // checking | signin | setup | unreachable
  const [f, setF] = useState({ name: '', email: '', password: '', setupKey: '' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [ok, setOk] = useState('');
  const check = useCallback(() => { setErr(''); setMode('checking');
    api('/auth/admin/status').then(r => setMode(r.data?.adminExists ? 'signin' : 'setup')).catch(x => { setErr(x.message); setMode('unreachable'); }); }, []);
  useEffect(() => { check(); }, [check]);

  const submitSignIn = async (e) => { e.preventDefault(); setErr(''); setOk(''); setBusy(true);
    try {
      const u = await login(f.email.trim(), f.password);
      if (u.role !== 'admin') { logout(); setErr('This portal is for LabNova administrators only. Sign in with an administrator account, or use the standard login for user and lab owner accounts.'); return; }
      nav(loc.state?.from || '/admin', { replace: true });
    } catch (x) { setErr(x.message); } finally { setBusy(false); } };

  // First-time setup: creates the admin account only, then asks the new admin to sign in.
  const submitSetup = async (e) => { e.preventDefault(); setErr(''); setOk('');
    if (f.name.trim().length < 2) return setErr('Enter your full name.');
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return setErr('Enter a valid email address.');
    if (f.password.length < 8) return setErr('Password must be at least 8 characters.');
    if (!f.setupKey.trim()) return setErr('Enter the one-time setup key.');
    setBusy(true);
    try {
      const email = f.email.trim().toLowerCase();
      await setupAdmin({ name: f.name.trim(), email, password: f.password, setupKey: f.setupKey.trim() });
      setF({ name: '', email, password: '', setupKey: '' });
      setMode('signin');
      setOk('Administrator account created. Sign in with your new admin credentials.');
    } catch (x) {
      setErr(x.message);
      // Setup closed in the meantime (another admin was created): switch to sign in.
      if (/already exists/i.test(x.message)) setMode('signin');
    } finally { setBusy(false); } };

  if (mode === 'checking' || mode === 'setup') return <div className="admin-setup-page"><div className="admin-setup-card">
    <span className="admin-setup-eyebrow">SECURE ADMIN SETUP</span>
    <h1>Create admin account</h1>
    <p className="admin-setup-lead">This setup closes after the first administrator is created.</p>
    {mode === 'checking' && <Spinner label="Checking admin setup…" />}
    {mode === 'setup' && <form onSubmit={submitSetup} noValidate>
      <label>Full name<input required autoComplete="name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
      <label>Email address<input required type="email" autoComplete="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></label>
      <label>Password<input required type="password" autoComplete="new-password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} placeholder="At least 8 characters" /></label>
      <label>One-time setup key<input required type="password" autoComplete="off" value={f.setupKey} onChange={e => setF({ ...f, setupKey: e.target.value })} /></label>
      <ErrorBox message={err} />
      <button type="submit" className="admin-setup-submit" disabled={busy || !f.name || !f.email || !f.password || !f.setupKey}>{busy ? 'Creating admin account…' : 'Create first admin'} <ArrowUpRight size={17} /></button>
    </form>}
  </div></div>;

  return <div className="auth-page"><Side />
    <div className="auth-main"><div className="auth-mobile-logo"><Logo /></div><div className="auth-form-wrap">
      <Link to="/" className="back-link"><ArrowLeft size={16} /> Back to home</Link>
      <span className="eyebrow">LABNOVA ADMINISTRATION</span>
      <h2>Admin sign in</h2>
      <p className="muted">Only authorized administrators can enter the admin portal.</p>
      {mode === 'checking' && <Spinner label="Checking admin setup…" />}
      {mode === 'unreachable' && <><ErrorBox message={err} /><button type="button" className="btn btn-primary auth-submit" onClick={check}>Retry</button></>}
      {mode === 'signin' && <>
        <form onSubmit={submitSignIn} noValidate>
          <Success message={ok} />
          <label>Admin email<div className="input-icon"><Mail /><input required type="email" autoComplete="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} placeholder="admin@LabNova.com" /></div></label>
          <label>Password<div className="input-icon"><Lock /><input required type="password" autoComplete="current-password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} placeholder="Enter your admin password" /></div></label>
          <ErrorBox message={err} />
          <button className="btn btn-primary auth-submit" disabled={busy || !f.email || !f.password}>{busy ? 'Verifying…' : 'Enter admin portal'} <ArrowUpRight size={17} /></button>
        </form>
        <div className="admin-auth-note"><ShieldAlert size={15} /><span>Admin accounts are provisioned privately, not through public sign-up. If you are a user or lab owner, use the standard login instead.</span></div>
        <p className="auth-switch">Not an administrator? <Link to="/login">Standard login</Link></p>
      </>}
    </div></div></div>;
}
