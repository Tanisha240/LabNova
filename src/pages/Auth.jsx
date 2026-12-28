import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowUpRight, Mail, Lock, ShieldCheck, Building2, UserRound, Check } from 'lucide-react';
import Logo from '../components/Logo';
import { useAuth, homeFor } from '../context/AuthContext';
import { ErrorBox, Success } from '../components/ui';

const Side = ({ eyebrow, h1, p }) => <div className="auth-side"><Logo light /><div className="auth-side-content"><span className="eyebrow eyebrow-light">{eyebrow}</span><h1>{h1}</h1><p>{p}</p><div className="auth-side-note"><ShieldCheck /><span>Smart Spaces. Smarter Lab Access.</span></div></div><small>© 2026 LabNova</small></div>;

export function Login() {
  const { login } = useAuth(); const nav = useNavigate(); const loc = useLocation();
  const [f, setF] = useState({ email: '', password: '' }); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const submit = async (e) => { e.preventDefault(); setErr(''); setBusy(true);
    try { const u = await login(f.email.trim(), f.password); nav(loc.state?.from || homeFor(u.role), { replace: true }); }
    catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return <div className="auth-page"><Side eyebrow="WELCOME TO LABNOVA" h1={<>Book smarter <em>computer labs.</em></>} p="Find, book and manage computer laboratories in one place." />
    <div className="auth-main"><div className="auth-mobile-logo"><Logo /></div><div className="auth-form-wrap">
      <Link to="/" className="back-link"><ArrowLeft size={16} /> Back to home</Link><span className="eyebrow">YOUR LABNOVA ACCOUNT</span><h2>Welcome back</h2><p className="muted">Log in to continue.</p>
      {loc.state?.expired && <ErrorBox message="Your session expired. Please log in again." />}
      <form onSubmit={submit} noValidate>
        <label>Email address<div className="input-icon"><Mail /><input required type="email" autoComplete="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} placeholder="you@example.com" /></div></label>
        <label>Password<div className="input-icon"><Lock /><input required type="password" autoComplete="current-password" value={f.password} onChange={e => setF({ ...f, password: e.target.value })} placeholder="Enter your password" /></div></label>
        <ErrorBox message={err} />
        <button className="btn btn-primary auth-submit" disabled={busy || !f.email || !f.password}>{busy ? 'Signing in…' : 'Log in'} <ArrowUpRight size={17} /></button>
      </form>
      <p className="auth-switch">New to LabNova? <Link to="/register">Create an account</Link></p>
      <p className="auth-switch">Administrator? <Link to="/admin/login">Open admin login portal</Link></p></div></div></div>;
}

export function Register() {
  const { register } = useAuth(); const nav = useNavigate();
  const [role, setRole] = useState('user');
  const [f, setF] = useState({ name: '', institutionName: '', email: '', phone: '', password: '' });
  const [errs, setErrs] = useState({}); const [err, setErr] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const roles = [['user', 'User / Company', 'Find and book computer labs', UserRound], ['owner', 'Lab Owner / College', 'List and manage computer labs', Building2]];
  const validate = () => { const e = {};
    if (f.name.trim().length < 2) e.name = 'Enter your full name';
    if (!/^\S+@\S+\.\S+$/.test(f.email)) e.email = 'Enter a valid email';
    if (f.password.length < 8) e.password = 'Use at least 8 characters';
    if (role === 'owner' && !f.institutionName.trim()) e.institutionName = 'Institution name is required for owners';
    setErrs(e); return !Object.keys(e).length; };
  const submit = async (e) => { e.preventDefault(); setErr(''); if (!validate()) return; setBusy(true);
    try { await register({ ...f, role, name: f.name.trim(), email: f.email.trim() }); setOk('Account created. Redirecting to login…'); setTimeout(() => nav('/login'), 1200); }
    catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const F = (k, label, props = {}) => <label>{label}<input value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} aria-invalid={!!errs[k]} {...props} />{errs[k] && <small className="p3-ferr">{errs[k]}</small>}</label>;
  return <div className="auth-page register-page"><Side eyebrow="GET STARTED" h1={<>Your next project deserves the <em>right lab.</em></>} p="Join LabNova as a user or as a computer lab owner." />
    <div className="auth-main"><div className="auth-mobile-logo"><Logo /></div><div className="auth-form-wrap register-form">
      <Link to="/" className="back-link"><ArrowLeft size={16} /> Back to home</Link><span className="eyebrow">CREATE YOUR ACCOUNT</span><h2>Let's get started</h2>
      <form onSubmit={submit} noValidate>
        <label className="role-label">Choose your role</label>
        <div className="role-select-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>{roles.map(([v, t, d, I]) => <button type="button" key={v} onClick={() => setRole(v)} className={role === v ? 'selected' : ''}><I /><b>{t}</b><small>{d}</small>{role === v && <span className="role-check"><Check size={13} /></span>}</button>)}</div>
        <div className="form-two">{F('name', 'Full name', { required: true, autoComplete: 'name' })}{F('institutionName', 'Organisation', { autoComplete: 'organization' })}</div>
        {F('email', 'Email address', { type: 'email', required: true, autoComplete: 'email' })}
        {F('phone', 'Phone number', { type: 'tel', autoComplete: 'tel' })}
        {F('password', 'Create password', { type: 'password', required: true, autoComplete: 'new-password', placeholder: 'At least 8 characters' })}
        <ErrorBox message={err} /><Success message={ok} />
        <button className="btn btn-primary auth-submit" disabled={busy}>{busy ? 'Creating…' : 'Create account'} <ArrowUpRight size={17} /></button>
      </form>
      <p className="auth-switch">Already have an account? <Link to="/login">Log in</Link></p>
      <div className="admin-portal-entry"><span className="admin-portal-icon"><ShieldCheck size={18} /></span><div><b>Administrator portal</b><small>Sign in as admin or create the first admin account for this installation.</small></div><Link className="btn btn-dark" to="/admin/login">Admin login <ArrowUpRight size={15} /></Link></div></div></div></div>;
}
