// Phone side of the QR: pick a photo, read its GPS here (the shrunk copy has no EXIF), shrink it, send it to the relay.
import { API } from './config.js?v=2';
import { photoInfo } from './gps.js';

const $ = (id) => document.getElementById(id);
const code = new URLSearchParams(location.search).get('r') || '';
const say = (t) => { $('status').textContent = t; };
if (!/^[a-z0-9]{16,40}$/.test(code)) say('QR 주소가 맞지 않습니다. 화면의 QR을 다시 찍어 주세요');

$('file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !code) return;
  say('준비 중…');
  const info = await photoInfo(f), gps = info.gps;   // no GPS: the screen asks for the place
  let blob = f;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
  } catch (err) { /* this browser can't decode it: send the original */ }
  $('preview').src = URL.createObjectURL(blob); $('preview').hidden = false;
  say('보내는 중…');
  try {
    const q = new URLSearchParams();
    if (gps) { q.set('lat', gps.lat); q.set('lon', gps.lon); }
    if (Number.isFinite(info.dir)) q.set('dir', info.dir);
    if (info.focal35) q.set('focal', info.focal35);
    if (info.date) q.set('date', info.date);
    const r = await fetch(`${API}/relay/${code}?${q}`, { method: 'PUT', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: blob });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
    say(gps ? '보냈습니다. 화면을 봐 주세요.' : '보냈습니다. 사진에 위치 정보가 없어 화면에서 장소를 골라야 합니다.');
  } catch (err) { say(`보내지 못했습니다: ${err.message}`); }
});
