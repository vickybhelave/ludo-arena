export const API = import.meta.env.VITE_API || 'http://localhost:4000';

export function getToken() { return localStorage.getItem('ludo_token') || ''; }
export function setToken(t) { if (t) localStorage.setItem('ludo_token', t); else localStorage.removeItem('ludo_token'); }

export function getGuest() {
  let g = null;
  try { g = JSON.parse(localStorage.getItem('ludo_guest') || 'null'); } catch { /* ignore */ }
  if (!g) g = { username: 'Guest' + Math.floor(Math.random() * 999), avatar: '🙂' };
  if (!g.clientPlayerId) g.clientPlayerId = makeClientId();
  localStorage.setItem('ludo_guest', JSON.stringify(g));
  return g;
}
export function setGuest(g) { localStorage.setItem('ludo_guest', JSON.stringify(g)); }

export function makeClientId() {
  // Persistent per browser, plus a per-tab suffix so two tabs on the same
  // device are distinct players while a reload in the same tab reconnects.
  let base = localStorage.getItem('ludo_client_id');
  if (!base) {
    base = (crypto?.randomUUID?.() || `${Date.now()}${Math.random().toString(36).slice(2)}`).replace(/[^a-zA-Z0-9_-]/g, '');
    localStorage.setItem('ludo_client_id', base);
  }
  let tab = sessionStorage.getItem('ludo_tab_id');
  if (!tab) {
    tab = Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem('ludo_tab_id', tab);
  }
  return `${base}_${tab}`;
}

export async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
