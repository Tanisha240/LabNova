import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, clearSession, getStoredUser, getToken, saveSession, setUnauthorizedHandler } from '../lib/api';
const Ctx = createContext(null);
export const OPEN_CHAT_AFTER_LOGIN_KEY = 'labnova_open_chat_after_login';
export const useAuth = () => useContext(Ctx);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(getStoredUser());
  const [ready, setReady] = useState(!getToken());
  const [expired, setExpired] = useState(false);
  const logout = useCallback(() => { clearSession(); try { sessionStorage.removeItem(OPEN_CHAT_AFTER_LOGIN_KEY); } catch { /* storage unavailable */ } setUser(null); }, []);
  useEffect(() => { setUnauthorizedHandler(() => { setUser(null); setExpired(true); }); }, []);
  // Validate stored token against the backend on load (handles expired JWTs)
  useEffect(() => {
    if (!getToken()) return;
    api('/auth/me').then(r => { setUser(r.data); localStorage.setItem('labnova_user', JSON.stringify(r.data)); }).catch(() => {}).finally(() => setReady(true));
  }, []);
  const login = async (email, password) => {
    const r = await api('/auth/login', { method: 'POST', body: { email, password } });
    // Only the user/company portal opens the ChatGPT-style assistant automatically after login; owner and admin portals keep the classic widget.
    if (r.data.user.role === 'user') { try { sessionStorage.setItem(OPEN_CHAT_AFTER_LOGIN_KEY, '1'); } catch { /* storage unavailable */ } }
    saveSession(r.data.token, r.data.user); setUser(r.data.user); setExpired(false); return r.data.user;
  };
  const register = (data) => api('/auth/register', { method: 'POST', body: data });
  // First-time admin creation: only succeeds when no admin account exists yet. Does not sign in automatically.
  const setupAdmin = (data) => api('/auth/admin/setup', { method: 'POST', body: data });
  const value = useMemo(() => ({ user, ready, expired, login, register, setupAdmin, logout, setUser }), [user, ready, expired, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const homeFor = (role) => role === 'admin' ? '/admin' : role === 'owner' ? '/owner' : '/dashboard';
