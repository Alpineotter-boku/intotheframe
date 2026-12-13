// Into the Frame: a first screen, a place list (admin: add places from PLY files), and a scene where a photo taken
// there is lined up with the 3D view (by hand); the people in it are cut out and stood back where they were.
// Photo first: its GPS picks the nearest place (or the list, sorted by distance). Place first: the scene, then a photo.
// The viewer is the SuperSplat viewer (PlayCanvas, MIT; vendor/pc), set up as in Previz viewer.js.
import { createViewer } from './vendor/pc/viewer.js';
import { defaultSettings } from './vendor/pc/settings.js';
import { Quat, Vec3 } from 'playcanvas';
import { createBillboards } from './billboard.js';
import { cutPeople } from './segment.js';
import { createIntro } from './intro.js';
import { pickPhoto } from './photoin.js';
import { createPlaces, loadPlaces, distKm } from './places.js';
import { sceneUrl, thumbUrl, adminKey } from './config.js';
import { photoPose } from './geoalign.js';
import { createGpsFit } from './gpsfit.js';
import { serverInfo, buildViews, locate } from './autoalign.js?v=11';

const $ = (id) => document.getElementById(id);
const NEAR_KM = 3;                                 // a photo this close to a place's GPS opens it directly
let viewer = null, cam = null, scene = null, boards = null;
// the photo: overlay image + its 35 mm-equivalent focal length; lens on = the 3D view uses the photo's field of view
const photo = { img: $('photo'), focal: 26, on: false, pose: null };
let waiting = null;                                // a photo picked before its place: { blob, gps, dir, focal35 }

function msg(text, ms = 0) {
  const m = $('msg'); m.textContent = text || ''; m.hidden = !text;
  clearTimeout(msg.t); if (ms) msg.t = setTimeout(() => { m.hidden = true; }, ms);
}

// ================================================================= 1. first screen
let stopIntro = null;
function showHome() {
  $('home').hidden = false;
  stopIntro = createIntro($('intro'));
}
$('homePlaces').addEventListener('click', () => go('places'));
$('homePhoto').addEventListener('click', async () => {
  const got = await pickPhoto();
  if (!got) return;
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
    viewer.app.on('update', applyLens);             // after the viewer's own update: the photo's field of view
    boards = createBillboards({ app: viewer.app, getCam: () => cam });
    window.__ready = true;
    if (adminKey() && scene.geo) {
      const fit = createGpsFit({ viewer, place: scene, toast: (t) => msg(t, 5000) });
      $('fitBtn').hidden = false; $('fitBtn').onclick = () => fit.open();
    }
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
    if (waiting) { const w = waiting; waiting = null; startAlign(w); }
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
  const a = photo.img.naturalWidth / photo.img.naturalHeight;
  const w = Math.min(c.width, c.height * a), h = w / a;
  return { x: c.left + (c.width - w) / 2, y: c.top + (c.height - h) / 2, w, h, cw: c.width, ch: c.height, cl: c.left, ct: c.top };
}
function layoutPhoto() {
  if (!photo.img.naturalWidth || !viewer) return;
  const r = photoRect();
  Object.assign(photo.img.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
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
  try { await loadPhoto(got.blob); } catch (err) { msg('사진을 열지 못했습니다 (HEIC는 JPEG로 바꿔 올려 주세요)', 4000); return; }
  photo.on = true; photo.pose = null;
  photo.img.hidden = false; photo.img.style.opacity = $('opacity').value / 100;
  layoutPhoto();
  $('align').hidden = false; $('goPhoto').hidden = true;
  if (got.focal35 > 0) setFocal(Math.round(got.focal35));
  viewer.app.renderNextFrame = true;
  // the local GPU server first (finds the photo's camera from the picture itself); GPS / by hand if it can't
  const server = await serverInfo();
  if (server?.places.includes(scene.id) && await autoLocate(got)) return;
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
  photo.img.hidden = true; photo.on = false; $('confirm').disabled = true;
  try {
    const blob = await (await fetch(photo.img.src)).blob();
    const pose = await locate(viewer, scene, blob, got.focal35, (t) => msg(t));
    const { eye, fwd } = pose;
    flyTo({ eye, target: [eye[0] + fwd[0] * 5, eye[1] + fwd[1] * 5, eye[2] + fwd[2] * 5] });
    setFocal(Math.round(pose.focal35));
    msg(`위치를 찾았습니다 (맞는 점 ${pose.inliers}개). 사진과 겹쳐 보고, 필요하면 조금 움직여 맞춘 뒤 확정하세요`, 6000);
    return true;
  } catch (err) {
    console.error(err);
    msg(`자동 정합을 하지 못했습니다: ${err.message}. 손으로 맞춰 주세요`, 6000);
    return false;
  } finally { photo.on = true; photo.img.hidden = false; $('confirm').disabled = false; layoutPhoto(); }
}
$('upBtn').addEventListener('click', async () => {
  if (!viewer) return;
  const got = await pickPhoto();
  if (got) startAlign(got);
});
$('opacity').addEventListener('input', (e) => { photo.img.style.opacity = e.target.value / 100; });
function setFocal(mm) {
  photo.focal = Math.min(120, Math.max(14, mm)); $('focal').value = photo.focal; $('focalText').textContent = `${photo.focal}mm`;
  viewer.app.renderNextFrame = true;
}
$('focal').addEventListener('input', (e) => setFocal(+e.target.value));
$('cancel').addEventListener('click', () => { photo.img.hidden = true; $('align').hidden = true; photo.on = !!photo.pose; });
window.addEventListener('resize', layoutPhoto);

// ================================================================= confirm: cut out, find the floor, stand them up
$('confirm').addEventListener('click', async () => {
  const btn = $('confirm'); btn.disabled = true;
  try {
    const eye = cam.getPosition().clone(), fwd = cam.forward.clone();
    photo.pose = { eye: [eye.x, eye.y, eye.z], target: [eye.x + fwd.x * 5, eye.y + fwd.y * 5, eye.z + fwd.z * 5] };
    msg('사진 속 인물을 찾는 중… (처음엔 모델을 내려받느라 조금 걸립니다)');
    const cut = await cutPeople(photo.img);
    if (!cut) { msg('사진에서 사람을 찾지 못했습니다', 3500); return; }
    const r = photoRect(), W = photo.img.naturalWidth, H = photo.img.naturalHeight;
    const [x0, y0, x1, y1] = cut.box;
    // feet: bottom middle of the cut-out, on screen
    const sx = r.x + ((x0 + x1) / 2 / W) * r.w, sy = r.y + (y1 / H) * r.h;
    const feet = await floorAt(sx, sy, eye);
    if (!feet) { msg('발밑의 바닥을 찾지 못했습니다. 시점을 조금 바꿔 다시 확정해 보세요', 4000); return; }
    // size: the photo's height spans 2·depth·tan(half fov of the photo) at the feet's depth
    const depth = new Vec3().sub2(feet, eye).dot(fwd);
    const tanPhoto = tanHalfV() * r.h / r.ch;
    const h = ((y1 - y0) / H) * 2 * depth * tanPhoto, w = h * (x1 - x0) / (y1 - y0);
    boards.add({ canvas: cut.canvas, feet: [feet.x, feet.y, feet.z], h, w });
    photo.img.hidden = true; $('align').hidden = true; $('goPhoto').hidden = false;
    msg('인물을 세웠습니다. 둘러보다가 "사진 시점으로"를 누르면 사진의 자리로 돌아옵니다', 4500);
  } catch (err) {
    console.error(err); msg(`인물을 세우지 못했습니다: ${err.message}`, 5000);
  } finally { btn.disabled = false; }
});

/** the floor under screen point (sx, sy): the splat surface there (picker), else the scene's ground plane.
 *  Feet are often hidden behind a chair or desk in the photo; a hit well above the ground is that furniture, not the floor. */
const FLOOR_TOL = 0.3;   // scene units; shortcut: one number for every capture, per-place tolerance if scales differ a lot
async function floorAt(sx, sy, eye) {
  const c = viewer.app.graphicsDevice.canvas.getBoundingClientRect();
  const hit = await viewer.picker?.pickSurface((sx - c.left) / c.width, (sy - c.top) / c.height).catch(() => null);
  const onFloor = (y) => !Number.isFinite(scene.ground) || Math.abs(y - scene.ground) < FLOOR_TOL;
  if (hit && hit.position.y < eye.y && onFloor(hit.position.y)) return new Vec3(hit.position.x, hit.position.y, hit.position.z);
  if (!Number.isFinite(scene.ground)) return null;
  const far = cam.camera.screenToWorld(sx - c.left, sy - c.top, 100, new Vec3());
  const dir = far.sub(eye);
  if (dir.y >= -1e-6) return null;                  // looking at or above the horizon
  const t = (scene.ground - eye.y) / dir.y;
  return new Vec3(eye.x + dir.x * t, scene.ground, eye.z + dir.z * t);
}

// shortcut (from Previz shots.js): the viewer has no "fly to pose", so lend it a one-off annotation and take it back;
// use a real API if a later supersplat-viewer adds one
function flyTo(pose) {
  const anns = viewer?.annotations;
  if (!anns) return;
  anns.push({ position: pose.target, camera: { initial: { position: pose.eye, target: pose.target, fov: 60 } } });
  try { viewer.selectAnnotation(anns.length - 1); } finally { anns.pop(); viewer.state.selectedAnnotation = null; }
}
// back to the photo's own viewpoint
$('goPhoto').addEventListener('click', () => {
  if (!photo.pose) return;
  photo.on = true;
  flyTo(photo.pose);
});

// ================================================================= start
{
  const q = new URLSearchParams(location.search);
  if (q.get('s')) open(); else if (q.get('view') === 'places') showPlaces(); else showHome();
}
