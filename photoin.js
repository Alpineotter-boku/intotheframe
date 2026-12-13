// Getting a photo in: from this computer (file / drag and drop: USB, mail download …) or from a phone (QR -> phone.html
// -> the Worker's relay -> here). Resolves { blob, gps: {lat, lon} | null, dir?, focal35? } or null when closed.
import { API } from './config.js?v=2';
import { photoInfo } from './gps.js';

const QR_LIB = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm';
const $ = (id) => document.getElementById(id);

function newCode() {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(20))].map((b) => abc[b % abc.length]).join('');
}


function pickOnce() {
  const dlg = $('photoIn');
  const code = newCode();
  const phoneUrl = new URL(`phone.html?r=${code}`, location.href).href;
  let done = false, poll = 0;
  $('qrStatus').textContent = '휴대폰 카메라로 QR을 찍으면 사진을 고르는 화면이 열립니다';
  $('qr').innerHTML = '';
  $('qrLink').href = phoneUrl;
  import(QR_LIB).then(({ default: qrcode }) => {
    const q = qrcode(0, 'M'); q.addData(phoneUrl); q.make();
    $('qr').innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
  }).catch(() => { $('qrStatus').textContent = 'QR을 만들지 못했습니다 (인터넷 연결 확인)'; });
  if (/^(localhost|127\.)/.test(location.hostname)) $('qrStatus').textContent += ' (지금은 로컬 주소라 휴대폰에서 열리지 않습니다)';
  dlg.showModal();

  return new Promise((resolve) => {
    const finish = (v) => {
      if (done) return; done = true;
      clearTimeout(poll); dlg.close();
      $('pickFile').onchange = null; dlg.onclose = null; dlg.ondrop = null;
      resolve(v);
    };
    $('pickFile').onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (f) finish({ blob: f, ...(await photoInfo(f)) });
    };
    dlg.ondragover = (e) => e.preventDefault();
    dlg.ondrop = async (e) => {
      e.preventDefault();
      const f = [...(e.dataTransfer.files || [])].find((x) => x.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp)$/i.test(x.name));
      if (f) finish({ blob: f, ...(await photoInfo(f)) });
    };
    dlg.onclose = () => finish(null);
    $('photoClose').onclick = () => finish(null);
    // the phone's photo: ask every 1.5 s while the dialog is open
    const ask = async () => {
      if (done) return;
      try {
        const r = await fetch(`${API}/relay/${code}`, { cache: 'no-store' });
        if (r.status === 200) {
          const lat = parseFloat(r.headers.get('X-Lat')), lon = parseFloat(r.headers.get('X-Lon'));
          const dir = parseFloat(r.headers.get('X-Dir')), focal35 = parseFloat(r.headers.get('X-Focal')), date = r.headers.get('X-Date') || undefined;
          finish({ blob: await r.blob(), gps: Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null,
            dir: Number.isFinite(dir) ? dir : undefined, focal35: focal35 > 0 ? focal35 : undefined, date });
          return;
        }
      } catch (e) { /* offline for a moment: try again */ }
      poll = setTimeout(ask, 1500);
    };
    poll = setTimeout(ask, 1500);
  });
}

/** a small preview and "is this the photo?"; resolves true (go) / false (pick another) */
function confirmPhoto(got) {
  const dlg = $('photoOk'), url = URL.createObjectURL(got.blob);
  $('okImg').src = url;
  $('okInfo').textContent = [
    got.date ? `${got.date.replace(/-/g, '.')} 촬영` : '촬영 날짜 없음',
    got.gps ? '촬영 위치 있음' : '촬영 위치 없음',
    got.focal35 > 0 ? `화각 ${Math.round(got.focal35)}mm` : '화각 정보 없음',
    Number.isFinite(got.dir) ? '방향 있음' : null,
  ].filter(Boolean).join(' · ');
  dlg.showModal();
  return new Promise((resolve) => {
    const end = (v) => { dlg.onclose = null; dlg.close(); URL.revokeObjectURL(url); resolve(v); };
    $('okGo').onclick = () => end(true);
    $('okAgain').onclick = () => end(false);
    dlg.onclose = () => end(false);
  });
}

/** pick a photo, then confirm it; "다른 사진" opens the picker again. Resolves the photo or null */
export async function pickPhoto() {
  for (;;) {
    const got = await pickOnce();
    if (!got) return null;
    if (await confirmPhoto(got)) return got;
  }
}
