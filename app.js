// Into the Frame: a first screen, a place list (admin: add places from PLY files), and a scene where a photo taken
// there is lined up with the 3D view (by hand); the people in it are cut out and stood back where they were.
// Photo first: its GPS picks the nearest place (or the list, sorted by distance). Place first: the scene, then a photo.
// The viewer is the SuperSplat viewer (PlayCanvas, MIT; vendor/pc), set up as in Previz viewer.js.
import { createViewer } from './vendor/pc/viewer.js';
import { defaultSettings } from './vendor/pc/settings.js';
import { Quat, Vec3, Gizmo, TranslateGizmo, RotateGizmo, ScaleGizmo } from 'playcanvas';
import { createBillboards } from './billboard.js?v=8';
import { askName, savePhoto, deletePhoto, photosOf } from './album.js';
import { cutPeople, feetOf } from './segment.js?v=3';
import { createIntro } from './intro.js?v=9';
import { pickPhoto } from './photoin.js';
import { createPlaces, loadPlaces, distKm } from './places.js';
import { API, call, sceneUrl, thumbUrl, adminKey } from './config.js?v=2';
import { createReveal } from './reveal.js?v=3';
import { photoPose } from './geoalign.js';
import { createGpsFit } from './gpsfit.js';
import { serverInfo, buildViews, locate } from './autoalign.js?v=13';

const $ = (id) => document.getElementById(id);
const NEAR_KM = 3;                                 // a photo this close to a place's GPS opens it directly
let viewer = null, cam = null, scene = null, boards = null;
// the photo: overlay image + its 35 mm-equivalent focal length; lens on = the 3D view's field of view comes from that
// focal length (on from the start: the 화각 control shows and sets it; off only while the picker reads depth)
const photo = { img: $('photo'), focal: 26, on: false, pose: null };
let waiting = null;                                // a photo picked before its place: { blob, gps, dir, focal35 }
// the place's photos (album.js records, oldest first), the one being placed now, and what is shown of them
let shots = [], current = null;
const view = { mode: 'none', sel: null, whole: false };   // mode: none (the place only) | one (sel) | all; whole: whole photos

function msg(text, ms = 0) {
  const m = $('msg'); m.textContent = text || ''; m.hidden = !text;
  clearTimeout(msg.t); if (ms) msg.t = setTimeout(() => { m.hidden = true; }, ms);
}

// ================================================================= 1. first screen
let stopIntro = null;
function showHome() {
  $('home').hidden = false;
  stopIntro = createIntro($('intro'), { prev: $('introPrev'), next: $('introNext'), name: $('introName'), dots: $('introDots') });
}
$('homePlaces').addEventListener('click', () => go('places'));
// the place list (the space without a photo) waits behind a toggle: the photo comes first
$('homeMore').addEventListener('click', () => {
  const open = $('homePlaces').hidden;
  $('homePlaces').hidden = !open; $('homeMore').setAttribute('aria-expanded', String(open));
});
$('homePhoto').addEventListener('click', async () => {
  const name = await askName();
  if (!name) return;
  const got = await pickPhoto();
  if (!got) return;
  got.name = name;
  waiting = got;
  let list = [];
  try { list = await loadPlaces(); } catch (e) { /* the list screen says so */ }
  const near = got.gps && list.filter((p) => p.geo).map((p) => ({ p, d: distKm(got.gps, p.geo) })).sort((a, b) => a.d - b.d)[0];
  if (near && near.d <= NEAR_KM) { go('scene', near.p); return; }
  go('places', null, got.gps
    ? '사진이 찍힌 곳 가까이에 기록된 장소가 없습니다. 장소를 골라 주세요 (가까운 순)'
    : '사진에 위치 정보가 없습니다. 사진을 찍은 장소를 골라 주세요');
});

// ================================================================= 2. places
const places = createPlaces({ onPick: (p) => go('scene', p), toast: (t) => msg(t, 4000) });
function showPlaces(note) {
  $('places').hidden = false;
  $('placesNote').hidden = !note; $('placesNote').textContent = note || '';
  places.show(waiting?.gps);
}

/** switch screens in the page (keeps a waiting photo); a second scene needs a fresh page (one viewer per page) */
function go(view, place, note) {
  if (view === 'scene' && viewer) { location.href = `?s=${encodeURIComponent(place.id)}`; return; }
  stopIntro?.(); stopIntro = null;
  $('home').hidden = true; $('places').hidden = true;
  history.pushState(null, '', view === 'scene' ? `?s=${encodeURIComponent(place.id)}` : view === 'places' ? '?view=places' : './');
  if (view === 'scene') open(place); else if (view === 'places') showPlaces(note); else showHome();
}
addEventListener('popstate', () => location.reload());

// ================================================================= 3. the scene
async function open(place) {
  if (!place) {
    const id = new URLSearchParams(location.search).get('s');
    try { place = (await loadPlaces()).find((p) => p.id === id); } catch (e) { /* below */ }
  }
  if (!place) { msg('장소를 찾을 수 없습니다'); return; }
  scene = place;
  if (waiting) forming(true);                       // a photo came first: the place stays hidden until it forms from it
  document.title = `${scene.name} — Into the Frame`;
  $('name').textContent = scene.name;
  $('bar').hidden = false;
  const settings = defaultSettings();
  const v = scene.view || {};
  if (v.eye && v.target) settings.cameras = [{ initial: { position: v.eye, target: v.target, fov: 75 } }];
  viewer = await createViewer({ container: $('viewer'), settings, contentUrl: sceneUrl(scene), posterUrl: thumbUrl(scene), noanim: true, lang: 'ko' });
  window.__viewer = viewer; window.__scene = scene;     // for checks in the browser console
  // as in Previz: no gaming controls / pointer lock (they end a mouse drag while WASD is held)
  const noGaming = () => { if (viewer.state.gamingControls) queueMicrotask(() => { viewer.state.gamingControls = false; }); };
  viewer.events.on('gamingControls:changed', noGaming); noGaming();
  viewer.app.graphicsDevice.canvas.requestPointerLock = () => {};
  viewer.events.on('picker:ready', (pk) => { viewer.picker = pk; });
  viewer.app.on('update', findSplat);
  viewer.events.on('loaded:changed', (loaded) => {
    if (!loaded) return;
    cam = viewer.app.root.findByName('camera');
    { // the lens starts as the viewer's own field of view, so the first look is unchanged
      const c = cam.camera, cv = viewer.app.graphicsDevice.canvas.getBoundingClientRect();
      const t = Math.tan(c.fov * Math.PI / 360) * (c.horizontalFov ? cv.height / cv.width : 1);
      setFocal(Math.round(21.635 * (cv.height / Math.hypot(cv.width, cv.height)) / t));
      photo.on = true; $('lens').hidden = false;
    }
    viewer.app.on('update', applyLens);             // after the viewer's own update: the photo's field of view
    boards = createBillboards({ app: viewer.app });
    loadShots();
    window.__ready = true;
    if (adminKey() && scene.geo) {
      const fit = createGpsFit({ viewer, place: scene, toast: (t) => msg(t, 5000) });
      $('fitBtn').hidden = false; $('fitBtn').onclick = () => fit.open();
    }
    if (adminKey()) { $('thumbBtn').hidden = false; $('thumbBtn').onclick = saveThumb; }
    if (adminKey()) serverInfo().then((s) => {
      if (!s) return;
      $('viewsBtn').hidden = false;
      $('viewsBtn').onclick = async () => {
        if (!confirm('이 장소의 기준 장면을 새로 만듭니다 (몇 분 걸리고, 그동안 화면이 움직입니다). 진행할까요?')) return;
        $('viewsBtn').disabled = true;
        try { const n = await buildViews(viewer, scene, (t) => msg(t)); msg(`자동 정합 준비 완료: 기준 장면 ${n}장`, 4000); }
        catch (err) { console.error(err); msg(`자동 정합 준비 실패: ${err.message}`, 5000); }
        finally { $('viewsBtn').disabled = false; }
      };
    });
    if (waiting) { const w = waiting; waiting = null; startAlign(w); } else forming(false);
  });
}

// level (Previz ground.level [qx,qy,qz,qw,tx,ty,tz]): turn + move put on the splats so a tilted capture stands upright
let splat = null;
function findSplat() {
  if (splat || !scene.level) return;
  splat = viewer.app.root.findByName('gsplat');
  if (!splat) return;
  const L = scene.level, q = new Quat(L[0], L[1], L[2], L[3]);
  const p = q.transformVector(splat.getLocalPosition().clone(), new Vec3()).add(new Vec3(L[4], L[5], L[6]));
  splat.setLocalRotation(q.mul(splat.getLocalRotation()));
  splat.setLocalPosition(p);
}

// ================================================================= the photo over the view
/** where the photo sits on screen: fitted inside the canvas, centred (so the lens axis stays at the centre) */
function photoRect() {
  const c = viewer.app.graphicsDevice.canvas.getBoundingClientRect();
  const a = photo.img.naturalWidth ? photo.img.naturalWidth / photo.img.naturalHeight : c.width / c.height;   // no photo: the screen
  const w = Math.min(c.width, c.height * a), h = w / a;
  return { x: c.left + (c.width - w) / 2, y: c.top + (c.height - h) / 2, w, h, cw: c.width, ch: c.height, cl: c.left, ct: c.top };
}
function layoutPhoto() {
  if (!photo.img.naturalWidth || !viewer) return;
  const r = photoRect();
  const box = { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` };
  Object.assign(photo.img.style, box); Object.assign($('scan').style, box);
}
/** tan(half the camera's vertical fov) so the photo's rectangle covers the photo's own field of view
 *  (35 mm equivalent: the diagonal is 43.27 mm) */
function tanHalfV() {
  const r = photoRect();
  return (r.ch / Math.hypot(r.w, r.h)) * (21.635 / photo.focal);
}
function applyLens() {
  if (!cam || !photo.on || viewer.app.xr?.active) return;
  const c = cam.camera;
  c.horizontalFov = false;
  c.fov = 2 * Math.atan(tanHalfV()) * 180 / Math.PI;
  lensText();
}
/** the 화각 control: 35 mm-equivalent focal length and the view's horizontal angle */
function lensText() {
  const r = photoRect(), h = 2 * Math.atan(tanHalfV() * r.cw / r.ch) * 180 / Math.PI;
  const t = `${Math.round(photo.focal)}mm · 수평 ${Math.round(h)}°`;
  if ($('lensText').textContent !== t) $('lensText').textContent = t;
}
$('lensRange').addEventListener('input', (e) => setFocal(+e.target.value));

/** admin: what the camera sees now (16:9, the photo and cut-outs included) -> the place's thumbnail */
async function saveThumb() {
  $('thumbBtn').disabled = true;
  try {
    const { width, height, data } = await viewer.captureFrame({ width: 960, height: 540 });
    const c = new OffscreenCanvas(width, height);
    c.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(atob(data), (ch) => ch.charCodeAt(0)), width, height), 0, 0);
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
    const r = await fetch(`${API}/places/${scene.id}/files/thumb.jpg`, { method: 'PUT', body: blob,
      headers: { Authorization: `Bearer ${adminKey()}`, 'Content-Type': 'image/jpeg' } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
    // the same view is where the place opens
    const p = cam.getPosition(), f = cam.forward, r4 = (x) => Math.round(x * 1e4) / 1e4;
    const view = { eye: [p.x, p.y, p.z].map(r4), target: [p.x + f.x * 5, p.y + f.y * 5, p.z + f.z * 5].map(r4) };
    scene.view = (await call('PATCH', `places/${scene.id}`, { view })).view;
    msg('썸네일과 시작 시점을 이 화면으로 바꿨습니다', 3000);
  } catch (err) { msg(`썸네일을 저장하지 못했습니다: ${err.message}`, 5000); }
  finally { $('thumbBtn').disabled = false; }
}

/** read the file (File or Blob), shrink it to at most 2048 px (enough to align and cut out; never leaves the browser) */
async function loadPhoto(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  photo.img.src = c.toDataURL('image/jpeg', 0.92);
  await photo.img.decode();
}

/** got: { blob, gps, dir, focal35 } from the photo dialog */
async function startAlign(got) {
  got.id ||= crypto.randomUUID();
  endFix(false);
  current = got; view.mode = 'one'; view.sel = got.id; view.whole = false;
  showFacts(got.date, null);
  try { await loadPhoto(got.blob); } catch (err) { msg('사진을 열지 못했습니다 (HEIC는 JPEG로 바꿔 올려 주세요)', 4000); return; }
  photo.on = true; photo.pose = null;
  photo.img.hidden = false; photo.img.style.opacity = 1;
  layoutPhoto();
  $('align').hidden = true; refresh(); renderAlbum();
  if (got.focal35 > 0) setFocal(Math.round(got.focal35));
  viewer.app.renderNextFrame = true;
  // the GPU server (this laptop, or its tunnel): the place forms from the photo with no hand work; covered meanwhile
  forming(true);
  const server = await serverInfo();
  const ready = server?.places.includes(scene.id);
  if (ready && await formFromPhoto(got)) return;
  // visitors never see a half-made fit: only the admin falls back to GPS / by hand
  if (!adminKey()) {
    halt(!server ? '지금은 사진 속 자리를 찾아 주는 정합 서버가 꺼져 있습니다.\n현장 관리자에게 서버를 켜 달라고 요청해 주세요.'
      : !ready ? '이 장소는 아직 사진 속 자리 찾기 준비가 되지 않았습니다.\n현장 관리자에게 문의해 주세요.'
      : '이 사진에서 그 자리를 찾지 못했습니다.\n이 장소에서 찍은 다른 사진으로 다시 해 주세요.');
    return;
  }
  // admin: GPS / by hand, the place shows under the half-clear photo
  forming(false);
  photo.img.style.opacity = $('opacity').value / 100; $('align').hidden = false;
  // GPS first: a place fitted to GPS puts the camera where the photo was taken; then it is fine-tuned by hand
  const pose = photoPose(scene, got.gps, got.dir);
  if (pose) {
    flyTo(pose);
    msg(Number.isFinite(got.dir)
      ? '사진의 GPS·방향으로 이동했습니다. 화면을 조금씩 움직여 정확히 맞추세요'
      : '사진의 GPS 위치로 이동했습니다. 사진에 방향 정보가 없어 방향은 직접 돌려 맞춰 주세요', 5000);
  } else if (got.gps && scene.geo && !scene.align) msg('이 장소는 아직 GPS 맞춤 전이라 위치를 자동으로 잡지 못했습니다. 손으로 맞춰 주세요', 5000);
  else if (!got.gps) msg('사진에 위치 정보가 없습니다. 3D 화면을 움직여 사진과 겹치게 맞추세요', 4000);
  else msg('3D 화면을 움직여 사진과 겹치게 맞추세요', 3500);
}
async function autoLocate(got) {
  // the photo's lens must be off meanwhile: the picker's depth would be drawn with one field of view and read with another
  photo.img.hidden = !isForming(); photo.on = false; $('confirm').disabled = true;
  try {
    const blob = await (await fetch(photo.img.src)).blob();
    const pose = await locate(viewer, scene, blob, got.focal35, (t) => msg(t));
    const { eye, fwd } = pose;
    flyTo({ eye, target: [eye[0] + fwd[0] * 5, eye[1] + fwd[1] * 5, eye[2] + fwd[2] * 5] });
    setFocal(Math.round(pose.focal35));
    got.score = matchScore(pose); got.points = pose.inliers;
    showFacts(got.date, got.score, got.points);
    if (!isForming()) msg(`위치를 찾았습니다 (맞는 점 ${pose.inliers}개). 사진과 겹쳐 보고, 필요하면 조금 움직여 맞춘 뒤 확정하세요`, 6000);
    return pose;
  } catch (err) {
    console.error(err);
    if (adminKey()) msg(`자동 정합을 하지 못했습니다: ${err.message}. 손으로 맞춰 주세요`, 6000);
    return false;
  } finally { photo.on = true; photo.img.hidden = false; $('confirm').disabled = false; layoutPhoto(); }
}
$('upBtn').addEventListener('click', async () => {
  if (!viewer) return;
  const name = await askName();
  if (!name) return;
  const got = await pickPhoto();
  if (got) { got.name = name; startAlign(got); }
});
$('opacity').addEventListener('input', (e) => { photo.img.style.opacity = e.target.value / 100; });
function setFocal(mm) {
  photo.focal = Math.min(200, Math.max(14, mm)); $('focal').value = photo.focal; $('focalText').textContent = `${photo.focal}mm`;
  $('lensRange').value = photo.focal;
  viewer.app.renderNextFrame = true;
}
$('focal').addEventListener('input', (e) => setFocal(+e.target.value));
$('cancel').addEventListener('click', () => { photo.img.hidden = true; $('align').hidden = true; photo.on = true; if (!photo.pose) $('facts').hidden = true; refresh(); });
// ================================================================= 사진 위치 수정: move / turn / size the photo as one
// The engine's gizmos (coloured arrows, rings, boxes) and number boxes edit the same thing: billboard.js adjust().
let gz = null, fixing = null;                       // fixing: { key, saved }
function tools() {
  if (gz) return gz;
  const layer = Gizmo.createLayer(viewer.app);
  cam.camera.layers = [...cam.camera.layers, layer.id];
  gz = { t: new TranslateGizmo(cam.camera, layer), r: new RotateGizmo(cam.camera, layer), s: new ScaleGizmo(cam.camera, layer) };
  gz.s.uniform = true;                              // one size for the whole photo
  for (const g of Object.values(gz)) g.size = 1.6;  // big enough to grab at a few metres
  for (const g of Object.values(gz)) { g.on('transform:move', fromTools); g.on('transform:end', fromTools); }
  viewer.app.on('update', () => { if (fixing) viewer.app.renderNextFrame = true; });   // the viewer draws on demand
  // a press on an arrow is the arrow's alone: the viewer's camera listens on the same canvas, before the gizmo, so the
  // press is caught on the way down (capture) and handed to the gizmo only.
  // shortcut: uses the gizmo's private _getSelection/_onPointerDown (engine 2.24); recheck when the engine is updated
  $('viewer').addEventListener('pointerdown', (e) => {
    const g = fixing && gz[fixing.tool];
    if (!g || e.target !== viewer.app.graphicsDevice.canvas || !g._getSelection(e.offsetX, e.offsetY)[0]) return;
    e.stopPropagation();
    g._onPointerDown(e);
  }, true);
  return gz;
}
function useTool(k) {
  const t = tools(), node = boards.handle(fixing.key);
  for (const [n, g] of Object.entries(t)) { g.detach(); if (n === k && node) g.attach([node]); }
  fixing.tool = k;
  for (const b of document.querySelectorAll('#adjust [data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === k));
}
const adjInputs = () => [...document.querySelectorAll('#adjust input[data-k]')];
function toInputs(a) {
  for (const i of adjInputs()) i.value = i.dataset.k === 'scale' ? a.scale : a[i.dataset.k][+i.dataset.i];
}
function fromTools() { if (fixing) toInputs(boards.adjustOf(fixing.key)); }
function fromInputs() {
  const a = { pos: [0, 0, 0], rot: [0, 0, 0], scale: 1 };
  for (const i of adjInputs()) {
    const v = parseFloat(i.value);
    if (!Number.isFinite(v)) continue;
    if (i.dataset.k === 'scale') a.scale = Math.max(0.05, v); else a[i.dataset.k][+i.dataset.i] = v;
  }
  boards.adjust(fixing.key, a);
  useTool(fixing.tool);                             // the arrows follow
}
for (const i of adjInputs()) i.addEventListener('input', () => { if (fixing) fromInputs(); });
for (const b of document.querySelectorAll('#adjust [data-tool]')) b.addEventListener('click', () => fixing && useTool(b.dataset.tool));
$('fixBtn').addEventListener('click', () => {
  if (!current || !boards.handle(current.id)) return;
  fixing = { key: current.id, saved: shots.find((r) => r.id === current.id)?.adjust || null };
  toInputs(boards.adjustOf(fixing.key));
  $('adjust').hidden = false; refresh();
  useTool('t');
});
function endFix(keepIt) {
  if (!fixing) return;
  if (!keepIt) boards.adjust(fixing.key, fixing.saved || {});
  for (const g of Object.values(gz || {})) g.detach();
  fixing = null; $('adjust').hidden = true; refresh();
}
$('adjReset').addEventListener('click', () => { if (!fixing) return; boards.adjust(fixing.key, {}); toInputs(boards.adjustOf(fixing.key)); useTool(fixing.tool); });
$('adjCancel').addEventListener('click', () => endFix(false));
$('adjSave').addEventListener('click', async () => {
  if (!fixing) return;
  const rec = shots.find((r) => r.id === fixing.key);
  if (!rec) { msg('아직 사진 목록에 저장 중입니다. 잠시 뒤 다시 눌러 주세요', 3000); return; }
  rec.adjust = boards.adjustOf(fixing.key);
  const { url, ...plain } = rec;                    // the object URL is for this page only
  try { await savePhoto(plain); } catch (err) { msg('저장하지 못했습니다', 4000); return; }
  endFix(true);
  msg('사진 위치를 저장했습니다', 2500);
});

/** how exact the automatic fit is, 0–100: the agreeing points' mean miss on the photo (0 px = 100, 1 % of the photo's
 *  diagonal = 0), scaled down when fewer than 150 points agree (a few can agree by chance) */
function matchScore(pose) {
  const diag = Math.hypot(photo.img.naturalWidth, photo.img.naturalHeight);
  return Math.round(100 * Math.max(0, 1 - pose.err_px / (0.01 * diag)) * Math.min(1, pose.inliers / 150));
}
/** "then and now": the photo's day, the capture's day and, after an automatic fit, how sure it is */
function showFacts(photoDay, score, points) {
  const fmt = (d) => d.replace(/-/g, '.');
  const gap = photoDay && scene.shot ? Math.round(Math.abs(Date.parse(photoDay) - Date.parse(scene.shot)) / 864e5) : null;
  const gapText = gap === null ? '' : gap === 0 ? ' (같은 날)' : gap < 60 ? ` (${gap}일 차이)` : gap < 730 ? ` (약 ${Math.round(gap / 30)}개월 차이)` : ` (약 ${Math.round(gap / 365)}년 차이)`;
  $('facts').innerHTML = [
    `사진 ${photoDay ? fmt(photoDay) : '날짜 모름'} · 공간 ${scene.shot ? fmt(scene.shot) : '날짜 모름'}${gapText}`,
    score !== null ? `위치 정합 정확도 ${score}% <small>맞는 점 ${points}개</small>` : '',
    '<small>빛·날씨·물건은 그때와 다를 수 있지만, 위치는 사진에 맞췄습니다</small>',
  ].filter(Boolean).join('<br>');
  $('facts').hidden = isForming();
}
window.addEventListener('resize', layoutPhoto);

// ================================================================= confirm: cut out, find the floor, stand them up
$('confirm').addEventListener('click', async () => {
  const btn = $('confirm'); btn.disabled = true;
  try {
    boards.remove(current.id);                      // confirmed again: the last try goes
    const stood = await standPerson();
    if (!stood) return;
    const panel = await placePhoto(stood.person.feet);
    photo.img.hidden = true; $('align').hidden = true; refresh();
    showFacts(current.date, current.score ?? null, current.points);
    keep(stood, panel);
    msg('인물을 세웠습니다. 둘러보다가 "사진 시점으로"를 누르면 사진의 자리로 돌아옵니다', 4500);
  } catch (err) {
    console.error(err); msg(`인물을 세우지 못했습니다: ${err.message}`, 5000);
  } finally { btn.disabled = false; }
});
/** the person in the photo, cut out and stood where they were, seen from the camera as it is now (the photo's
 *  viewpoint); -> { canvas: the cut-out, person: { feet, h, w, face } }, else null and says why not */
async function standPerson() {
  {
    const eye = cam.getPosition().clone(), fwd = cam.forward.clone();
    photo.pose = { eye: [eye.x, eye.y, eye.z], target: [eye.x + fwd.x * 5, eye.y + fwd.y * 5, eye.z + fwd.z * 5], focal: photo.focal };
    msg('사진 속 인물을 찾는 중… (처음엔 모델을 내려받느라 조금 걸립니다)');
    const cut = await cutPeople(photo.img);
    if (!cut) { msg('사진에서 사람을 찾지 못했습니다', 3500); return null; }
    const r = photoRect(), W = photo.img.naturalWidth, H = photo.img.naturalHeight;
    const [x0, y0, x1, y1] = cut.box;
    const screen = (px, py) => [r.x + (px / W) * r.w, r.y + (py / H) * r.h];
    // feet: where the pose model puts them (also behind a desk), never above the cut-out's bottom
    const pf = await feetOf(photo.img, cut.box).catch((e) => { console.warn(e); return null; });
    const [fx, fy] = pf ? [pf[0], Math.max(pf[1], y1)] : [(x0 + x1) / 2, y1];
    const feet = await floorAt(...screen(fx, fy), eye);
    if (!feet) { msg('발밑의 바닥을 찾지 못했습니다. 시점을 조금 바꿔 다시 확정해 보세요', 4000); return null; }
    // the card stands in the vertical plane through the feet, facing the camera; the cut-out (perhaps knees up) is
    // where the photo's rays meet that plane, so it lifts off the floor when the legs are hidden
    const n = new Vec3(feet.x - eye.x, 0, feet.z - eye.z).normalize();
    const onPlane = (px, py) => {
      const [sx, sy] = screen(px, py), c = viewer.app.graphicsDevice.canvas.getBoundingClientRect();
      const d = cam.camera.screenToWorld(sx - c.left, sy - c.top, 100, new Vec3()).sub(eye);
      const t = new Vec3().sub2(feet, eye).dot(n) / d.dot(n);
      return new Vec3(eye.x + d.x * t, eye.y + d.y * t, eye.z + d.z * t);
    };
    const top = onPlane((x0 + x1) / 2, y0), bottom = onPlane((x0 + x1) / 2, y1);
    const h = top.y - bottom.y, w = h * (x1 - x0) / (y1 - y0);
    // shortcut: anchored under the cut-out's middle, which is the feet's spot only when the person stands upright
    const base = [bottom.x, bottom.y, bottom.z];
    const person = { feet: base, h, w, face: [eye.x, eye.y, eye.z] };
    boards.add({ key: current.id, canvas: cut.canvas, ...person });
    return { canvas: cut.canvas, person };
  }
}
/** the whole photo as a panel in the space ("사진 보기"): across the photo's view, as far away as the person
 *  (base), else as the surface at the photo's centre; seen from the camera as it is now (the photo's viewpoint).
 *  -> the panel's placement, as kept in the album */
async function placePhoto(base) {
  const eye = cam.getPosition().clone(), fwd = cam.forward.clone();
  const along = (p) => new Vec3(p[0] - eye.x, p[1] - eye.y, p[2] - eye.z).dot(fwd);
  let at = base ? along(base) : 0;
  if (!(at > 0.3)) {
    const hit = await viewer.picker?.pickSurface(0.5, 0.5).catch(() => null);
    at = hit ? along(hit.position.toArray()) : 0;
    if (!(at > 0.3)) at = 4;
  }
  const r = photoRect(), q = cam.getRotation();
  const panel = { eye: [eye.x, eye.y, eye.z], rot: [q.x, q.y, q.z, q.w], at, tanV: tanHalfV() * (r.h / r.ch), aspect: r.w / r.h };
  boards.setPhoto({ key: current.id, image: photo.img, ...panel });
  return panel;
}

// ================================================================= the place forms from the photo
// While the photo is matched and the person stood up, the view stays covered (the photo on black, a scan line);
// then the splats appear from the photo outward (reveal.js) and the photo gives way to the place.
const isForming = () => document.body.classList.contains('forming');
/** stop on the cover with a note and a way home (a fresh page, so nothing of this photo stays) */
function halt(text) {
  msg(''); document.body.classList.add('halted');
  $('haltText').textContent = text; $('halt').hidden = false;
}
function forming(on) {
  document.body.classList.toggle('forming', on);
  $('bar').hidden = on; if (on) $('facts').hidden = true;
}
async function formFromPhoto(got) {
  const pose = await autoLocate(got);
  if (!pose) return false;
  // wait for the camera to arrive at the photo's viewpoint (flyTo animates)
  const at = new Vec3(...pose.eye);
  for (let t = 0; t < 60 && cam.getPosition().distance(at) > 0.005; t++) await new Promise((ok) => setTimeout(ok, 50));
  await new Promise((ok) => setTimeout(ok, 300));
  layoutPhoto();
  msg('사진 속 인물을 세우는 중…');
  let stood = null, panel = null;
  try { stood = await standPerson(); } catch (err) { console.error(err); }   // no person (or none found): the place still forms
  try { panel = await placePhoto(stood?.person.feet); } catch (err) { console.error(err); }
  const eye = cam.getPosition().clone(), fwd = cam.forward.clone();   // copies: the camera moves on
  photo.pose = { eye: [eye.x, eye.y, eye.z], target: [eye.x + fwd.x * 5, eye.y + fwd.y * 5, eye.z + fwd.z * 5], focal: photo.focal };
  if (panel) keep(stood, panel);
  msg('');
  const reveal = createReveal(viewer);
  if (!reveal.hide([eye.x, eye.y, eye.z], [fwd.x, fwd.y, fwd.z])) { forming(false); return true; }
  await new Promise((ok) => setTimeout(ok, 200));
  // cos of the photo's half diagonal, from the lens the view now has
  const r = photoRect(), tv = tanHalfV() * (r.h / r.ch), a = r.w / r.h;
  const cosFrame = 1 / Math.sqrt(1 + tv * tv * (1 + a * a));
  forming(false); $('bar').hidden = true; document.body.classList.add('revealing');
  // while the rest forms: a step back and a wider lens, so the photo opens into the space around it
  const f0 = photo.focal, back = 0.9;
  let stepped = false;
  await reveal.play(cosFrame, (k) => { photo.img.style.opacity = k; }, (t) => {
    if (!stepped && t > 0.3) {               // the viewer's flight takes 1.2–2.4 s: it lands while the rest still forms
      stepped = true;
      const e = [eye.x - fwd.x * back, eye.y - fwd.y * back + 0.1, eye.z - fwd.z * back];
      flyTo({ eye: e, target: photo.pose.target });
    }
    setFocal(f0 + (Math.max(14, f0 * 0.65) - f0) * t);
  });
  photo.img.hidden = true; photo.img.style.opacity = $('opacity').value / 100;
  document.body.classList.remove('revealing'); $('bar').hidden = false; $('facts').hidden = false; refresh();
  msg('사진 속 장소가 3D 공간으로 펼쳐졌습니다. 둘러보다가 "사진 시점으로"를 누르면 사진의 자리로 돌아옵니다', 5000);
  return true;
}

/** the floor under screen point (sx, sy): the splat surface there (picker), else the scene's ground plane.
 *  Feet are often hidden behind a chair or desk in the photo; a hit well above the ground is that furniture, not the floor. */
const FLOOR_TOL = 0.35;  // scene units; shortcut: one number for every capture, per-place tolerance if scales differ a lot
async function floorAt(sx, sy, eye) {
  const c = viewer.app.graphicsDevice.canvas.getBoundingClientRect();
  const pick = (x, y) => viewer.picker?.pickSurface(Math.min(1, Math.max(0, (x - c.left) / c.width)), Math.min(1, Math.max(0, (y - c.top) / c.height))).catch(() => null);
  const near = (y) => !Number.isFinite(scene.ground) || Math.abs(y - scene.ground) < FLOOR_TOL;
  const hit = await pick(sx, sy);
  if (hit && hit.position.y < eye.y && near(hit.position.y) && sy <= c.bottom) return hit.position.clone();
  if (!Number.isFinite(scene.ground)) return null;
  // the feet are hidden (desk, chair) or off the photo: the floor height around them (captures are rarely level),
  // from the floor that shows nearby, else the place's ground
  const ys = [];
  for (const dx of [-0.2, -0.1, 0, 0.1, 0.2]) for (const dy of [-0.08, -0.03, 0.02, 0.07]) {
    const h = await pick(sx + dx * c.width, sy + dy * c.height);
    if (h && h.position.y < eye.y && near(h.position.y)) ys.push(h.position.y);
  }
  ys.sort((p, q) => p - q);
  const floorY = ys.length >= 3 ? ys[ys.length >> 1] : scene.ground;
  const dir = cam.camera.screenToWorld(sx - c.left, sy - c.top, 100, new Vec3()).sub(eye);
  if (dir.y >= -1e-6) return null;                  // looking at or above the horizon
  const t = (floorY - eye.y) / dir.y;
  return new Vec3(eye.x + dir.x * t, floorY, eye.z + dir.z * t);
}

// shortcut (from Previz shots.js): the viewer has no "fly to pose", so lend it a one-off annotation and take it back;
// use a real API if a later supersplat-viewer adds one
function flyTo(pose) {
  const anns = viewer?.annotations;
  if (!anns) return;
  anns.push({ position: pose.target, camera: { initial: { position: pose.eye, target: pose.target, fov: 60 } } });
  try { viewer.selectAnnotation(anns.length - 1); } finally { anns.pop(); viewer.state.selectedAnnotation = null; }
}
/** the whole photo standing in the space where it was taken (on), or the person only (off); from the photo's
 *  viewpoint the panel covers the place exactly */
function showPhoto(on) { view.whole = on; refresh(); }
$('showPhoto').addEventListener('click', () => showPhoto($('showPhoto').getAttribute('aria-pressed') !== 'true'));
// back to the photo's own viewpoint
$('goPhoto').addEventListener('click', () => {
  if (!photo.pose) return;
  photo.on = true;
  if (photo.pose.focal) setFocal(photo.pose.focal);   // the photo's own lens (the reveal widens it)
  layoutPhoto();
  flyTo(photo.pose);
});

// ================================================================= the place's photos (album.js)
/** what is seen of the photos, and the buttons that go with it */
function refresh() {
  boards?.show(view.mode === 'all' ? null : new Set(view.mode === 'one' && view.sel ? [view.sel] : []), view.whole);
  $('showPhoto').setAttribute('aria-pressed', String(view.whole));
  $('goPhoto').hidden = !(view.mode === 'one' && photo.pose);
  $('showPhoto').hidden = view.mode === 'none' || (view.mode === 'one' && !photo.pose);
  $('fixBtn').hidden = $('goPhoto').hidden || !$('align').hidden || !!fixing;
  for (const b of document.querySelectorAll('#album .seg .btn')) b.setAttribute('aria-pressed', String(b.dataset.mode === view.mode));
  for (const li of $('albumList').children) li.classList.toggle('sel', view.mode === 'one' && li.dataset.id === view.sel);
}
const canvasOf = async (blob) => {
  const b = await createImageBitmap(blob), c = document.createElement('canvas');
  c.width = b.width; c.height = b.height; c.getContext('2d').drawImage(b, 0, 0); b.close();
  return c;
};
/** the place's photos stood back where they were (hidden until chosen) */
async function loadShots() {
  try { shots = await photosOf(scene.id); } catch (err) { console.warn(err); shots = []; }
  for (const r of shots) {
    try {
      if (r.cut && r.person) boards.add({ key: r.id, canvas: await canvasOf(r.cut), ...r.person });
      if (r.panel) boards.setPhoto({ key: r.id, image: await canvasOf(r.photo), ...r.panel });
      if (r.adjust) boards.adjust(r.id, r.adjust);
    } catch (err) { console.warn(err); }
  }
  renderAlbum(); refresh();
}
/** the photo just placed -> the album (this computer only) */
async function keep(stood, panel) {
  const g = current;
  try {
    const rec = { id: g.id, place: scene.id, name: g.name, time: g.time ||= Date.now(), photoDate: g.date || null,
      photo: await (await fetch(photo.img.src)).blob(),
      cut: stood ? await new Promise((ok) => stood.canvas.toBlob(ok, 'image/png')) : null,
      person: stood?.person || null, panel, pose: photo.pose, score: g.score ?? null, points: g.points ?? null };
    await savePhoto(rec);
    shots = shots.filter((r) => r.id !== rec.id).concat(rec).sort((a, b) => a.time - b.time);
    renderAlbum(); refresh();
  } catch (err) { console.error(err); msg('사진을 사진 목록에 저장하지 못했습니다', 4000); }
}
function renderAlbum() {
  $('albumBtn').hidden = !shots.length; $('albumBtn').textContent = `사진 목록 ${shots.length}`;
  if (!shots.length) { $('album').hidden = true; $('albumBtn').setAttribute('aria-pressed', 'false'); }
  const p2 = (n) => String(n).padStart(2, '0');
  const when = (t) => { const d = new Date(t); return `${d.getMonth() + 1}.${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  $('albumList').replaceChildren(...shots.map((r) => {
    const li = document.createElement('li'); li.dataset.id = r.id;
    const pick = document.createElement('button'); pick.className = 'btn pick'; pick.title = '이 사진을 찍힌 자리에서 봅니다';
    const img = document.createElement('img'); img.alt = ''; img.src = r.url ||= URL.createObjectURL(r.photo);
    const text = document.createElement('span'), sub = document.createElement('small');
    sub.textContent = `${r.photoDate ? `${r.photoDate.replace(/-/g, '.')} 촬영 · ` : ''}${when(r.time)} 올림`;
    text.append(r.name, sub); pick.append(img, text);
    pick.onclick = () => select(r);
    const del = document.createElement('button'); del.className = 'btn del'; del.textContent = '사진 삭제';
    del.onclick = () => drop(r);
    li.append(pick, del);
    return li;
  }));
  refresh();
}
/** one photo: shown alone, seen from where it was taken */
async function select(r) {
  if (!$('align').hidden) { msg('지금 맞추고 있는 사진을 먼저 확정하거나 취소해 주세요', 3500); return; }
  endFix(false);
  view.mode = 'one'; view.sel = r.id;
  current = { id: r.id, name: r.name, date: r.photoDate, time: r.time, score: r.score, points: r.points };   // for 사진 위치 수정
  photo.pose = r.pose; photo.img.src = r.url ||= URL.createObjectURL(r.photo);   // its size sets the lens
  await photo.img.decode().catch(() => {});
  showFacts(r.photoDate, r.score, r.points);
  refresh();
  $('goPhoto').click();
}
async function drop(r) {
  if (fixing?.key === r.id) endFix(false);
  if (!confirm(`${r.name} 님이 올린 이 사진을 지울까요?\n이 컴퓨터에서 완전히 지워지며 되돌릴 수 없습니다.`)) return;
  try { await deletePhoto(r.id); } catch (err) { msg('사진을 지우지 못했습니다', 4000); return; }
  boards.remove(r.id);
  shots = shots.filter((s) => s.id !== r.id);
  if (r.url) URL.revokeObjectURL(r.url);
  if (view.sel === r.id) { view.sel = null; view.mode = 'none'; photo.pose = null; $('facts').hidden = true; }
  renderAlbum();
  msg('사진을 지웠습니다', 2500);
}
$('albumBtn').addEventListener('click', () => {
  const open = $('album').hidden;
  $('album').hidden = !open; $('albumBtn').setAttribute('aria-pressed', String(open));
});
for (const b of document.querySelectorAll('#album .seg .btn')) b.addEventListener('click', () => {
  const mode = b.dataset.mode;
  if (mode === 'one') { const r = shots.find((s) => s.id === view.sel) || shots[shots.length - 1]; if (r) select(r); return; }
  view.mode = mode;
  if (mode === 'all') view.whole = false;           // everyone together: the people, not a stack of photos
  refresh();
});

// ================================================================= start
{
  const q = new URLSearchParams(location.search);
  if (q.get('s')) open(); else if (q.get('view') === 'places') showPlaces(); else showHome();
}
