// Into the Frame API (Cloudflare Worker), separate from Previz.
//
// Bindings (wrangler.toml): BUCKET = R2 intotheframe-scenes (public dev URL: the site reads scene files straight from it),
// RELAY = R2 intotheframe-relay (private: photos sent from a phone, kept minutes). Secret ADMIN_KEY (npx wrangler secret put ADMIN_KEY).
//
// BUCKET layout: places.json [{ id, name, place, splats, view {eye, target}, ground, level, geo {lat, lon} | null,
//   align { north, scale, anchor [x, z] } | null, track (bool), status uploading|ready, created, thumb_v }]
//   <id>/track.json: the capture's GPS path [[lat, lon]…] (from an Insta360 video) · <id>/lod-meta.json · <id>/<level>_<n>/*.webp|json · <id>/thumb.jpg
//
// GET    /places                      the list (ready ones; with the admin key also unfinished)
// POST   /places                      (admin) { name, place, info (converter), geo } -> new entry, status uploading
// PUT    /places/<id>/files/<path>    (admin) one converted file, or thumb.jpg
// POST   /places/<id>/complete        (admin) status ready
// PATCH  /places/<id>                 (admin) { name, place, geo, shot (capture day YYYY-MM-DD), view, ground, align, track }
// DELETE /places/<id>                 (admin) the entry and its files
// GET    /admin                       (admin) 200 if the key is right
// PUT    /relay/<code>?lat&lon&dir&focal        a phone sends a photo (image/*, ≤ 20 MB) for the screen showing that code's QR
// GET    /relay/<code>                the screen takes it (204 = not yet); taking it deletes it. Older than 10 min: deleted.

const FILE_MAX = 95 * 1024 * 1024, PHOTO_MAX = 20 * 1024 * 1024, RELAY_TTL = 10 * 60e3;
const SCENE_FILE = /^(lod-meta\.json|thumb\.jpg|track\.json|[0-9]{1,3}_[0-9]{1,6}\/[a-z0-9_]{1,40}\.(webp|json))$/i;
const TYPES = { webp: 'image/webp', json: 'application/json', jpg: 'image/jpeg' };
const CODE = /^[a-z0-9]{16,40}$/;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Expose-Headers': 'X-Lat, X-Lon, X-Dir, X-Focal, X-Date',
  'Access-Control-Max-Age': '86400',
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const fail = (msg, status) => json({ error: msg }, status);
const text = (v, n) => String(v ?? '').trim().slice(0, n);
const nowKst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const dayOf = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);   // 'YYYY-MM-DD'
const vec3 = (v) => (Array.isArray(v) && v.length === 3 && v.every((x) => num(x) !== null) ? v : null);
function geoOf(g) {
  const lat = num(g?.lat), lon = num(g?.lon);
  return lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
/** GPS -> scene: north = heading of north in the scene (deg), scale = metres per scene unit, anchor = scene [x, z] at geo */
function alignOf(a) {
  const north = num(a?.north), scale = num(a?.scale), anchor = a?.anchor;
  if (north === null || !(scale > 0) || !Array.isArray(anchor) || anchor.length !== 2 || anchor.some((x) => num(x) === null)) return null;
  return { north: ((north % 360) + 360) % 360, scale, anchor };
}
function newId() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let r = ''; for (const b of crypto.getRandomValues(new Uint8Array(6))) r += abc[b % abc.length];
  return `${nowKst().slice(0, 10).replace(/-/g, '')}-${r}`;
}

async function isAdmin(req, env) {
  const got = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.ADMIN_KEY || !got) return false;
  const h = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([h(got), h(env.ADMIN_KEY)]);
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];     // same time whatever matches
  return d === 0;
}

// shortcut: the whole list is one object, read-modify-write; two admins saving at once could lose one change.
// Fine for one owner; move to one object per place if more people add places.
async function readPlaces(env) {
  const o = await env.BUCKET.get('places.json');
  return o ? await o.json() : [];
}
const writePlaces = (env, list) => env.BUCKET.put('places.json', JSON.stringify(list, null, 1), { httpMetadata: { contentType: 'application/json', cacheControl: 'no-store' } });

async function listAll(bucket, prefix) {
  const out = []; let cursor;
  do { const l = await bucket.list({ prefix, cursor }); out.push(...l.objects); cursor = l.truncated ? l.cursor : undefined; } while (cursor);
  return out;
}

async function places(req, env, p) {
  const m = req.method;
  const admin = await isAdmin(req, env);
  if (m === 'GET' && p.length === 1) {
    const list = await readPlaces(env);
    return json(admin ? list : list.filter((x) => x.status === 'ready'));
  }
  if (!admin) return fail('관리자 암호가 필요합니다', 401);
  const list = await readPlaces(env);
  if (m === 'POST' && p.length === 1) {
    const body = await req.json().catch(() => ({}));
    const info = body.info || {};
    const name = text(body.name, 80);
    if (!name) return fail('장소 이름을 적어 주세요', 400);
    const entry = {
      id: newId(), name, place: text(body.place, 80), splats: num(info.splats) || 0,
      view: vec3(info.view?.eye) && vec3(info.view?.target) ? { eye: info.view.eye, target: info.view.target } : null,
      ground: num(info.view?.ground), level: null, geo: geoOf(body.geo), shot: dayOf(body.shot), status: 'uploading', created: nowKst(),
    };
    await writePlaces(env, [...list, entry]);
    return json(entry);
  }
  const i = list.findIndex((x) => x.id === p[1]);
  if (i < 0) return fail('없는 장소', 404);
  const id = list[i].id;
  if (m === 'PUT' && p[2] === 'files' && p.length >= 4) {
    const rel = p.slice(3).join('/');
    if (!SCENE_FILE.test(rel)) return fail('장면 파일이 아닙니다', 400);
    if (Number(req.headers.get('Content-Length') || 0) > FILE_MAX) return fail('파일이 너무 큽니다', 413);
    await env.BUCKET.put(`${id}/${rel}`, req.body, { httpMetadata: { contentType: TYPES[rel.split('.').pop().toLowerCase()] } });
    if (rel === 'thumb.jpg') { list[i].thumb_v = Date.now(); await writePlaces(env, list); }
    return json({ ok: true });
  }
  if (m === 'POST' && p[2] === 'complete' && p.length === 3) {
    if (!(await env.BUCKET.head(`${id}/lod-meta.json`))) return fail('장면 파일이 다 올라가지 않았습니다', 400);
    list[i].status = 'ready';
    await writePlaces(env, list);
    return json(list[i]);
  }
  if (m === 'PATCH' && p.length === 2) {
    const body = await req.json().catch(() => ({}));
    const e = list[i];
    if ('name' in body && text(body.name, 80)) e.name = text(body.name, 80);
    if ('place' in body) e.place = text(body.place, 80);
    if ('geo' in body) e.geo = geoOf(body.geo);
    if ('ground' in body) e.ground = num(body.ground);
    if ('shot' in body) e.shot = dayOf(body.shot);
    if ('track' in body) e.track = !!body.track;
    if ('align' in body) e.align = alignOf(body.align);
    if ('view' in body && vec3(body.view?.eye) && vec3(body.view?.target)) e.view = { eye: body.view.eye, target: body.view.target };
    await writePlaces(env, list);
    return json(e);
  }
  if (m === 'DELETE' && p.length === 2) {
    const keys = (await listAll(env.BUCKET, `${id}/`)).map((o) => o.key);
    for (let k = 0; k < keys.length; k += 1000) await env.BUCKET.delete(keys.slice(k, k + 1000));
    list.splice(i, 1);
    await writePlaces(env, list);
    return json({ ok: true });
  }
  return fail('없는 주소', 404);
}

async function relay(req, env, code) {
  if (!CODE.test(code || '')) return fail('코드가 맞지 않습니다', 400);
  const key = `photo/${code}`;
  if (req.method === 'PUT') {
    const type = req.headers.get('Content-Type') || '';
    if (!/^image\//.test(type)) return fail('사진 파일만 보낼 수 있습니다', 400);
    if (Number(req.headers.get('Content-Length') || 0) > PHOTO_MAX) return fail('사진이 너무 큽니다 (20 MB까지)', 413);
    const u = new URL(req.url), g = geoOf({ lat: parseFloat(u.searchParams.get('lat')), lon: parseFloat(u.searchParams.get('lon')) });
    const meta = g ? { lat: String(g.lat), lon: String(g.lon) } : {};
    const dir = parseFloat(u.searchParams.get('dir')), focal = parseFloat(u.searchParams.get('focal'));
    if (Number.isFinite(dir)) meta.dir = String(dir);
    if (focal > 0 && focal < 2000) meta.focal = String(focal);
    if (dayOf(u.searchParams.get('date'))) meta.date = u.searchParams.get('date');
    await env.RELAY.put(key, req.body, { httpMetadata: { contentType: type }, customMetadata: meta });
    // sweep photos nobody took
    const old = (await listAll(env.RELAY, 'photo/')).filter((o) => Date.now() - o.uploaded.getTime() > RELAY_TTL).map((o) => o.key);
    if (old.length) await env.RELAY.delete(old);
    return json({ ok: true });
  }
  if (req.method === 'GET') {
    const o = await env.RELAY.get(key);
    if (!o || Date.now() - o.uploaded.getTime() > RELAY_TTL) return new Response(null, { status: 204, headers: CORS });
    const h = new Headers({ ...CORS, 'Cache-Control': 'no-store' });
    o.writeHttpMetadata(h);
    const cm = o.customMetadata || {};
    if (cm.lat) { h.set('X-Lat', cm.lat); h.set('X-Lon', cm.lon); }
    if (cm.dir) h.set('X-Dir', cm.dir);
    if (cm.focal) h.set('X-Focal', cm.focal);
    if (cm.date) h.set('X-Date', cm.date);
    const buf = await o.arrayBuffer();
    await env.RELAY.delete(key);                    // taken: gone from the server
    return new Response(buf, { headers: h });
  }
  return fail('없는 주소', 404);
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const p = new URL(req.url).pathname.split('/').filter(Boolean).map(decodeURIComponent);
    try {
      if (p[0] === 'places') return await places(req, env, p);
      if (p[0] === 'relay' && p.length === 2) return await relay(req, env, p[1]);
      if (p[0] === 'admin' && req.method === 'GET') return (await isAdmin(req, env)) ? json({ ok: true }) : fail('암호가 맞지 않습니다', 401);
      return fail('없는 주소', 404);
    } catch (e) {
      return fail(`서버 오류: ${e.message}`, 500);
    }
  },
};
