// Same-origin '/api' works in dev (Vite proxy) and on Vercel (services rewrite /api/* to the backend service).
const API_BASE = import.meta.env.VITE_API_URL || '/api';
const TOKEN_KEY = 'labnova_token';
const USER_KEY = 'labnova_user';
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const getStoredUser = () => { try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; } };
export const saveSession = (token, user) => { localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(USER_KEY, JSON.stringify(user)); };
export const clearSession = () => { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); };

export async function api(path, { method = 'GET', body, params, headers: h } = {}) {
  const headers = new Headers(h || {});
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', 'Bearer ' + token);
  const qs = params ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString() : '';
  let res;
  try { res = await fetch(`${API_BASE}${path}${qs}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); }
  catch { throw new Error('Cannot reach the server. Check that the backend is running.'); }
  const contentType = res.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await res.json().catch(() => null)
    : null;
  if (!payload || typeof payload !== 'object') {
    if (contentType.includes('text/html')) throw new Error('API unavailable: the backend did not handle this request. Start the backend on port 5000.');
    if (res.status >= 500 || res.status === 0) throw new Error(`Cannot reach the LabNova API (HTTP ${res.status}). Make sure the backend is running on port 5000.`);
    throw new Error(`Unexpected server response (HTTP ${res.status}). Please try again.`);
  }
  if (res.status === 401 && token) { clearSession(); onUnauthorized(); }
  if (!res.ok || payload.success === false) throw new Error(payload.message || 'Request failed');
  return payload;
}
export const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
export const paymentStatusLabel = (s) => ({ created: 'Pending', succeeded: 'Successful', failed: 'Failed', refunded: 'Refunded' }[s] || s || '');
export const providerLabel = (p) => (p === 'simulation' ? 'Test mode' : p === 'razorpay_test' ? 'Razorpay (test)' : p === 'razorpay' ? 'Razorpay' : (p || '—'));
export const isTestProvider = (p) => p === 'simulation' || p === 'razorpay_test';

const queryString = (params) => (params ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString() : '');

/** Authenticated binary download (PDF / CSV). Returns a Blob. */
export async function fetchBlob(path, { params } = {}) {
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set('Authorization', 'Bearer ' + token);
  let res;
  try { res = await fetch(`${API_BASE}${path}${queryString(params)}`, { headers }); }
  catch { throw new Error('Cannot reach the server. Check that the backend is running.'); }
  if (res.status === 401 && token) { clearSession(); onUnauthorized(); }
  if (!res.ok) {
    let payload = null;
    try { payload = await res.json(); } catch { /* non-JSON error body */ }
    throw new Error(payload?.message || `Download failed (${res.status})`);
  }
  return res.blob();
}

/** Trigger a browser download for a Blob. */
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function downloadFile(path, filename, params) {
  const blob = await fetchBlob(path, { params });
  saveBlob(blob, filename);
}
