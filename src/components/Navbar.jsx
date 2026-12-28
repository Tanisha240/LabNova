import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Menu, X, ArrowUpRight } from 'lucide-react';
import Logo from './Logo';
import NotificationBell from './NotificationBell';
import { useAuth, homeFor } from '../context/AuthContext';
export default function Navbar() {
  const [open, setOpen] = useState(false); const { user, logout } = useAuth();
  const links = [['Home', '/'], ['Browse Labs', '/explore'], ['About', '/about'], ['Contact', '/contact']];
  const Actions = ({ cls }) => user
    ? <><Link className={`btn btn-outline`} to={homeFor(user.role)} onClick={() => setOpen(false)}>Dashboard</Link><button className="btn btn-primary" onClick={() => { logout(); setOpen(false); }}>Log out</button></>
    : <><Link className="btn btn-outline" to="/login">Log in</Link><Link className="btn btn-primary" to="/register">Get started <ArrowUpRight size={16} /></Link></>;
  return <header className="navbar"><div className="container nav-inner"><Logo />
    <nav className={open ? 'nav-links open' : 'nav-links'}>{links.map(([t, p]) => <NavLink key={p} to={p} onClick={() => setOpen(false)}>{t}</NavLink>)}<div className="mobile-actions"><Actions /></div></nav>
    <div className="nav-actions">{user && <NotificationBell />}<Actions /></div>
    <button className="menu-toggle" onClick={() => setOpen(!open)} aria-label="Toggle menu" aria-expanded={open}>{open ? <X /> : <Menu />}</button></div></header>;
}
