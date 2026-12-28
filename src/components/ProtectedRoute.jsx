import { Navigate, useLocation } from 'react-router-dom';
import { useAuth, homeFor } from '../context/AuthContext';
import { Spinner } from './ui';
// UI-level guard only. Real authorization is enforced by the backend on every request.
export default function ProtectedRoute({ roles, children }) {
  const { user, ready, expired } = useAuth(); const loc = useLocation();
  if (!ready) return <Spinner full />;
  if (!user) return <Navigate to={loc.pathname.startsWith('/admin') ? '/admin/login' : '/login'} replace state={{ from: loc.pathname, expired }} />;
  if (roles && !roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;
  return children;
}
