// The place list, and for the admin: add a place from a PLY (converted here in the browser, as in Previz library.js:
// vendor/st/convert-lod.js; only the converted files are sent), set its GPS, delete it.
import { API, call, adminKey, setAdminKey, thumbUrl } from './config.js?v=2';
import { readGps, parseLatLon } from './gps.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const jobs = [];                                  // PLYs being converted / sent: { name, step, frac }

/** km between two GPS points */
export function distKm(a, b) {
  const R = Math.PI / 180, dLat = (b.lat - a.lat) * R, dLon = (b.lon - a.lon) * R;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export const loadPlaces = () => call('GET', 'places');

/** onPick(place); near: {lat, lon} of the photo waiting (sorts by distance) */
export function createPlaces({ onPick, toast }) {
  let list = [], near = null;

  async function refresh() {
    try { list = await loadPlaces(); } catch (e) { toast(`장소 목록을 불러오지 못했습니다: ${e.message}`); }
    render();
  }
  function render() {
    const admin = !!adminKey();
    $('adminBtn').textContent = admin ? '관리자 나가기' : '관리자';
    $('plyBtn').hidden = !admin;
    let shown = list.map((p) => ({ p, d: near && p.geo ? distKm(near, p.geo) : null }));
    if (near) shown.sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
    $('placeList').innerHTML = jobs.map((j) => `<div class="scene job"><div class="thumb"></div><b>${esc(j.name)}</b>
        <span>${esc(j.step)} ${Math.round(j.frac * 100)}%</span><i class="bar-in" style="width:${j.frac * 100}%"></i></div>`).join('')
      + shown.map(({ p, d }) => `<div class="scene" data-id="${esc(p.id)}" tabindex="0" role="button">
        <img src="${thumbUrl(p)}" alt="" loading="lazy"><b>${esc(p.name)}${p.status !== 'ready' ? ' <em>(올리는 중)</em>' : ''}</b>
        <span>${esc(p.place)}${d !== null ? ` · 사진에서 ${d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1)} km`}` : ''}${!p.geo ? ' · 위치 없음' : admin ? (p.align ? ' · GPS 맞춤 완료' : ' · GPS 맞춤 필요') : ''}</span>
        ${admin ? `<span class="admin-row"><button data-a="name">이름</button><button data-a="video">원본 영상 GPS</button><button data-a="geo">위치</button><button data-a="del">지우기</button></span>` : ''}</div>`).join('')
      || '<p class="empty">아직 장소가 없습니다</p>';
  }

  $('placeList').addEventListener('click', async (e) => {
    const card = e.target.closest('.scene[data-id]'); if (!card) return;
    const p = list.find((x) => x.id === card.dataset.id); if (!p) return;
    const a = e.target.closest('button')?.dataset.a;
    try {
      if (a === 'name') {
        const name = prompt('장소 이름', p.name);
        if (name === null) return;
        if (!name.trim()) { toast('이름을 비울 수는 없습니다'); return; }
        const place = prompt('주소·설명 (이름 아래 작은 글씨, 비워도 됨)', p.place || '');
        if (place === null) return;
        await call('PATCH', `places/${p.id}`, { name: name.trim(), place: place.trim() });
        return refresh();
      }
      if (a === 'video') {
        const f = await pickFile();
        if (!f) return;
        toast('원본 영상에서 GPS를 읽는 중…');
        const g = await readGps(f);
        await saveGps(p.id, g);
        toast(`'${p.name}'에 GPS를 넣었습니다 (${g.source}${g.track ? ` · 경로 ${g.track.length}점` : ''}). 장면을 열어 'GPS 맞추기'를 해 주세요`);
        return refresh();
      }
      if (a === 'geo') {
        const t = prompt(`'${p.name}'의 위치 (위도, 경도 — 지도에서 복사, 비우면 지움)`, p.geo ? `${p.geo.lat}, ${p.geo.lon}` : '');
        if (t === null) return;
        const g = t.trim() ? parseLatLon(t) : null;
        if (t.trim() && !g) { toast('위도, 경도를 읽지 못했습니다 (예: 37.5759, 126.9768)'); return; }
        await call('PATCH', `places/${p.id}`, { geo: g, align: null });
        return refresh();
      }
      if (a === 'del') {
        if (!confirm(`'${p.name}'을(를) 지울까요? 올린 장면 파일도 함께 지워지고 되돌릴 수 없습니다`)) return;
        await call('DELETE', `places/${p.id}`);
        return refresh();
      }
      if (p.status === 'ready') onPick(p);
    } catch (err) { toast(err.message); }
  });
  $('placeList').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.scene[data-id]')) e.target.click(); });

  // ---------------------------------------------------------------- admin
  $('adminBtn').addEventListener('click', async () => {
    if (adminKey()) { setAdminKey(''); return refresh(); }
    $('adminDlg').showModal();
  });
  $('adminForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const k = $('adminPass').value;
    $('adminPass').value = '';
    try {
      const r = await fetch(`${API}/admin`, { headers: { Authorization: `Bearer ${k}` }, cache: 'no-store' });
      if (!r.ok) { toast('암호가 맞지 않습니다'); return; }
      setAdminKey(k); $('adminDlg').close(); refresh();
    } catch (err) { toast(err.message); }
  });
  $('adminCancel').addEventListener('click', () => $('adminDlg').close());

  // ---------------------------------------------------------------- add a place from a PLY
  $('plyFile').addEventListener('change', (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (!/\.ply$/i.test(f.name)) { toast('.ply 파일만 올릴 수 있습니다'); return; }
    $('plyName').value = f.name.replace(/\.ply$/i, '');
    $('plyPlace').value = ''; $('plyGeo').value = '';
    $('plyDlg').plyFile = f; $('plyDlg').gps = null;
    $('plyDlg').showModal();
  });
  $('plyGps').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { const g = await readGps(f); $('plyGeo').value = `${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}`; $('plyDlg').gps = g; toast(`${g.source}에서 위치를 읽었습니다${g.track ? ` (경로 ${g.track.length}점)` : ''}`); } catch (err) { toast(err.message); }
  });
  $('plyCancel').addEventListener('click', () => $('plyDlg').close());
  $('plyForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = $('plyDlg').plyFile, geoText = $('plyGeo').value.trim(), geo = geoText ? parseLatLon(geoText) : null;
    if (geoText && !geo) { toast('위도, 경도를 읽지 못했습니다 (예: 37.5759, 126.9768)'); return; }
    $('plyDlg').close();
    const g = $('plyDlg').gps;                      // the track only if the typed position is still the one read
    const track = g?.track && geo && Math.abs(geo.lat - g.lat) < 1e-5 && Math.abs(geo.lon - g.lon) < 1e-5 ? g : null;
    addPly(f, { name: $('plyName').value.trim() || f.name, place: $('plyPlace').value.trim(), geo, gps: track });
  });

  /** a file from a one-off picker (any type: Insta360 .insv, .mp4, .mov, photos) */
  function pickFile() {
    return new Promise((ok) => {
      const i = document.createElement('input'); i.type = 'file';
      i.onchange = () => ok(i.files[0] || null);
      i.click();
    });
  }
  /** place GPS from a capture: geo = mean of the fixes, the path into <id>/track.json; a new reference point
   *  invalidates an earlier GPS fit */
  async function saveGps(id, g) {
    if (g.track) await put(`places/${id}/files/track.json`, new Blob([JSON.stringify(g.track)], { type: 'application/json' }), () => {});
    await call('PATCH', `places/${id}`, { geo: { lat: g.lat, lon: g.lon }, track: !!g.track, align: null, ...(g.date ? { shot: g.date } : {}) });
  }

  function convert(file, onProgress) {
    return new Promise((resolve, reject) => {
      const w = new Worker('vendor/st/convert-lod.js', { type: 'module' });
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') onProgress(m.frac, m.step);
        else if (m.type !== 'log') { w.terminate(); if (m.type === 'done') resolve(m); else reject(new Error(m.message)); }
      };
      w.onerror = (e) => { w.terminate(); reject(new Error(e.message || '변환 오류')); };
      w.postMessage({ file, base: new URL('./', location.href).href });
    });
  }
  function put(path, body, onBytes) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', `${API}/${path}`);
      x.setRequestHeader('Authorization', `Bearer ${adminKey()}`);
      x.upload.onprogress = (e) => e.lengthComputable && onBytes(e.loaded);
      x.onload = () => (x.status < 300 ? resolve() : reject(Object.assign(new Error(`HTTP ${x.status}`), { status: x.status })));
      x.onerror = () => reject(new Error('네트워크 오류'));
      x.send(body);
    });
  }
  async function addPly(file, { name, place, geo, gps }) {
    const job = { name, step: '변환 중', frac: 0 };
    jobs.push(job); render();
    let last = 0;
    const draw = () => { const n = performance.now(); if (n - last > 250) { last = n; render(); } };
    let id = null;
    try {
      const r = await convert(file, (f, step) => { job.frac = f; job.step = step || '변환 중'; draw(); });
      job.step = '올리는 중'; job.frac = 0; render();
      id = (await call('POST', 'places', { name, place, geo, info: r.info })).id;
      const total = r.files.reduce((s, [, b]) => s + b.byteLength, 0), flying = new Map();
      let sent = 0;
      const report = () => { job.frac = (sent + [...flying.values()].reduce((s, v) => s + v, 0)) / total; draw(); };
      const queue = r.files.slice();
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (queue.length) {
          const [path, buf] = queue.shift();
          for (let t = 1; ; t++) {
            try { await put(`places/${id}/files/${path}`, new Blob([buf]), (b) => { flying.set(path, b); report(); }); break; } catch (e) {
              if (t >= 4 || e.status === 400 || e.status === 401 || e.status === 413) throw e;
              await new Promise((ok) => setTimeout(ok, 1000 * t));
            }
          }
          flying.delete(path); sent += buf.byteLength; report();
        }
      }));
      if (r.thumb) await put(`places/${id}/files/thumb.jpg`, r.thumb, () => {}).catch(() => {});
      if (gps) await saveGps(id, gps).catch(() => {});
      await call('POST', `places/${id}/complete`);
      toast(`'${name}'을(를) 올렸습니다`);
    } catch (e) {
      toast(`${file.name}: ${e.message || e}`);
      if (id) await call('DELETE', `places/${id}`).catch(() => {});
    } finally {
      jobs.splice(jobs.indexOf(job), 1);
      refresh();
    }
  }

  return {
    show(nearGps) { near = nearGps || null; refresh(); },
  };
}
