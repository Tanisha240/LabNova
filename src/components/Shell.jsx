import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { LayoutDashboard, CalendarDays, CalendarPlus, Bell, LogOut, Menu, X, Search, ScanLine, Wrench, Wallet, Star, ShieldCheck, Bot, User, Users, Building2, TrendingUp, IndianRupee, ReceiptText, BarChart3, Activity, History, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { useFetch } from './ui';
import NotificationBell from './NotificationBell';

const NAV = {
  user: [['/dashboard', 'Overview', LayoutDashboard], ['/insights', 'AI Insights', Bot], ['/book', 'Book a lab', CalendarPlus], ['/explore', 'Browse labs', Search], ['/bookings', 'My bookings', CalendarDays], ['/payments', 'Payments', Wallet], ['/invoices', 'Invoices', ReceiptText], ['/reports', 'Reports', BarChart3], ['/reviews', 'My reviews', Star], ['/insurance', 'Insurance', ShieldCheck], ['/assistant', 'AI assistant', Bot], ['/notifications', 'Notifications', Bell], ['/activity', 'Activity history', History], ['/profile', 'Profile', User]],
  owner: [['/owner', 'Overview', LayoutDashboard], ['/insights', 'AI Insights', Bot], ['/owner/labs', 'My labs & computers', Building2], ['/owner/bookings', 'Booking requests', CalendarDays], ['/owner/sessions', 'Lab sessions', Activity], ['/verify', 'QR check-in', ScanLine], ['/owner/maintenance', 'Maintenance', Wrench], ['/owner/revenue', 'Revenue', TrendingUp], ['/owner/pricing', 'Pricing', IndianRupee], ['/payments', 'Payments', Wallet], ['/invoices', 'Invoices', ReceiptText], ['/reports', 'Reports', BarChart3], ['/owner/reviews', 'Reviews', Star], ['/notifications', 'Notifications', Bell], ['/activity', 'Activity history', History], ['/profile', 'Profile', User]],
  admin: [['/admin', 'Overview', LayoutDashboard], ['/insights', 'AI Insights', Bot], ['/admin/ai-control', 'AI Control', Sparkles], ['/admin/labs', 'Labs', Building2], ['/admin/users', 'Users & owners', Users], ['/admin/reviews', 'Reviews', Star], ['/admin/bookings', 'Bookings', CalendarDays], ['/admin/payments', 'Payments', Wallet], ['/admin/revenue', 'Revenue', TrendingUp], ['/invoices', 'Invoices', ReceiptText], ['/reports', 'Reports', BarChart3], ['/admin/maintenance', 'Maintenance', Wrench], ['/admin/insurance', 'Insurance', ShieldCheck], ['/verify', 'QR check-in', ScanLine], ['/notifications', 'Notifications', Bell], ['/activity', 'Activity history', History], ['/profile', 'Profile', User]]
};
export default function Shell({ title, subtitle, children }) {
  const { user, logout } = useAuth(); const nav = useNavigate(); const [menu, setMenu] = useState(false);
  // Sidebar unread badge refreshes periodically; the topbar bell has its own dropdown polling.
  const { data, reload } = useFetch(() => api('/notifications', { params: { limit: 1 } }), []);
  useEffect(() => { const t = setInterval(reload, 30000); return () => clearInterval(t); }, []);
  return <div className="dashboard-shell">
    <aside className={menu ? 'dash-sidebar show' : 'dash-sidebar'}>
      <div className="dash-brand"><Link to="/"><img className="dash-brand-icon" src="/labnova-logo.png" alt="" /><span>Lab<span>Nova</span></span></Link><button onClick={() => setMenu(false)} className="dash-close" aria-label="Close menu"><X /></button></div>
      <small className="dash-nav-label">{user.role.toUpperCase()}</small>
      {NAV[user.role].map(([to, label, I]) => <NavLink key={to} end to={to} onClick={() => setMenu(false)} className={({ isActive }) => 'dash-nav' + (isActive ? ' active' : '')}><I /> {label}{to === '/notifications' && data?.unread > 0 && <i>{data.unread}</i>}</NavLink>)}
      <button className="dash-nav" style={{ background: 'none', border: 0, marginTop: 'auto' }} onClick={() => { logout(); nav('/'); }}><LogOut /> Log out</button>
    </aside>
    <main className="dash-main">
      <header className="dash-topbar"><button className="dash-menu" onClick={() => setMenu(true)} aria-label="Open menu"><Menu /></button><div className="dash-breadcrumb">{title}</div>
        <div className="dash-top-actions"><NotificationBell /><div className="dash-user"><span>{user.name.slice(0, 2).toUpperCase()}</span><div><b>{user.name}</b><small>{user.role}</small></div></div></div></header>
      <div className="dash-content"><div className="dash-welcome"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div></div>{children}</div>
    </main></div>;
}
