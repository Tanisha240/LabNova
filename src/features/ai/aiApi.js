// All Phase 4 network calls live here. Reuses the existing api() helper (token + base URL).
import { api } from '../../lib/api';
export const getChatInfo = () => api('/chatbot/info').then((r) => r.data);
export const sendChatMessage = (message, history = []) => api('/chatbot', { method: 'POST', body: { message, history } }).then((r) => r.data);
export const getDemand = (scope, mode = 'auto') => api(`/analytics/${scope === 'admin' ? 'admin' : 'owner'}?mode=${mode}`).then((r) => r.data);
export const getSuggestions = () => api('/analytics/suggestions').then((r) => r.data);
export function getStoredRole() { try { return JSON.parse(localStorage.getItem('labnova_user'))?.role || null; } catch { return null; } }
export const openChat = (question) => window.dispatchEvent(new CustomEvent('labnova:chat-open', { detail: { question } }));
