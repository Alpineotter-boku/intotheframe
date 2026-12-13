// Host names live only here (as in Previz config.js), so the site can move hosts.
export const API = 'https://intotheframe-api.filmbybok.workers.dev';        // Worker: place list, uploads, phone photo relay
export const FILES = 'https://pub-86752644e08c4be5b4d86ca6102dd995.r2.dev';  // R2 public URL: scene files

// Offline copy (scenes/, made by 오프라인_준비.bat on the demo laptop; not in git): when the page is served from this
// computer and the copy is there, its scenes load from disk, and its list stands in when the Worker can't be reached.
const LOCAL_HOST = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const local = LOCAL_HOST ? await fetch('scenes/places.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
const localIds = new Set((local || []).map((p) => p.id));
const filesOf = (id) => (localIds.has(id) ? new URL('scenes', location.href).href : FILES);

const ADMIN = 'itf:admin';
export const adminKey = () => sessionStorage.getItem(ADMIN) || '';
export const setAdminKey = (k) => (k ? sessionStorage.setItem(ADMIN, k) : sessionStorage.removeItem(ADMIN));

/** JSON call to the Worker (with the admin key when there is one) */
export async function call(method, path, body) {
  const h = {};
  if (adminKey()) h.Authorization = `Bearer ${adminKey()}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  let r;
  try {
    r = await fetch(`${API}/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  } catch (e) {
    if (method === 'GET' && path === 'places' && local) return local;   // no internet: the offline copy's list
    throw e;
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || `HTTP ${r.status}`); e.status = r.status; throw e; }
  return d;
}

export const sceneUrl = (p) => `${filesOf(p.id)}/${p.id}/lod-meta.json`;
export const thumbUrl = (p) => `${filesOf(p.id)}/${p.id}/thumb.jpg${p.thumb_v ? `?v=${p.thumb_v}` : ''}`;
