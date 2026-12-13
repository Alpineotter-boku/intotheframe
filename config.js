// Host names live only here (as in Previz config.js), so the site can move hosts.
export const API = 'https://intotheframe-api.filmbybok.workers.dev';        // Worker: place list, uploads, phone photo relay
export const FILES = 'https://pub-86752644e08c4be5b4d86ca6102dd995.r2.dev';  // R2 public URL: scene files

const ADMIN = 'itf:admin';
export const adminKey = () => sessionStorage.getItem(ADMIN) || '';
export const setAdminKey = (k) => (k ? sessionStorage.setItem(ADMIN, k) : sessionStorage.removeItem(ADMIN));

/** JSON call to the Worker (with the admin key when there is one) */
export async function call(method, path, body) {
  const h = {};
  if (adminKey()) h.Authorization = `Bearer ${adminKey()}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(`${API}/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || `HTTP ${r.status}`); e.status = r.status; throw e; }
  return d;
}

export const sceneUrl = (p) => `${FILES}/${p.id}/lod-meta.json`;
export const thumbUrl = (p) => `${FILES}/${p.id}/thumb.jpg${p.thumb_v ? `?v=${p.thumb_v}` : ''}`;
