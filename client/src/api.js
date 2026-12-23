export const API = import.meta.env.VITE_API || 'http://localhost:4000';

export function getToken() { return localStorage.getItem('ludo_token') || ''; }
export function setToken(t) { if (t) localStorage.setItem('ludo_token', t); else localStorage.removeItem('ludo_token'); }
export function getGuest() {
  try { return JSON.parse(localStorage.getItem('ludo_guest')||'null'); } catch { return null; }
}
export function setGuest(g) { localStorage.setItem('ludo_guest', JSON.stringify(g)); }

export async function api(path, opts={}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers||{}) };
  const token = getToken();
  if (token) headers.Authorization = Bearer ;
  const res = await fetch(API + path, { ...opts, headers });
  const data = await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
