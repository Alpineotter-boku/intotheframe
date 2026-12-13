// Into the Frame: pick a place, upload a photo taken there, line the 3D view up with it (by hand), and the people in
// the photo are cut out and stood back in the scene where they were.
// The viewer is the SuperSplat viewer (PlayCanvas, MIT; vendor/pc), set up as in Previz viewer.js.
import { createViewer } from './vendor/pc/viewer.js';
import { defaultSettings } from './vendor/pc/settings.js';
import { Quat, Vec3 } from 'playcanvas';
import { createBillboards } from './billboard.js';
import { cutPeople } from './segment.js';

const $ = (id) => document.getElementById(id);
const sceneId = new URLSearchParams(location.search).get('s');
let viewer = null, cam = null, scene = null, boards = null;
// the photo: overlay image + its 35 mm-equivalent focal length; lens on = the 3D view uses the photo's field of view
const photo = { img: $('photo'), focal: 26, on: false, pose: null };

function msg(text, ms = 0) {
  const m = $('msg'); m.textContent = text || ''; m.hidden = !text;
  clearTimeout(msg.t); if (ms) msg.t = setTimeout(() => { m.hidden = true; }, ms);
}

// ================================================================= 1. places
async function home() {
  $('home').hidden = false;
  const list = await (await fetch('scenes/index.json', { cache: 'no-cache' })).json();
  $('scenes').innerHTML = list.map((s) => `<a class="scene" href="?s=${encodeURIComponent(s.id)}">
    <img src="${s.thumb}" alt=""><b>${s.name}</b><span>${s.place || ''}</span></a>`).join('');
}

// ================================================================= 2. the scene
async function open() {
  const list = await (await fetch('scenes/index.json', { cache: 'no-cache' })).json();
  scene = list.find((s) => s.id === sceneId);
  if (!scene) { msg('장소를 찾을 수 없습니다'); return; }
  document.title = `${scene.name} — Into the Frame`;
  $('name').textContent = scene.name;
  $('bar').hidden = false;
  const settings = defaultSettings();
  const v = scene.view || {};
  if (v.eye && v.target) settings.cameras = [{ initial: { position: v.eye, target: v.target, fov: 75 } }];
  viewer = await createViewer({ container: $('viewer'), settings, contentUrl: scene.file, posterUrl: scene.thumb, noanim: true, lang: 'ko' });
  window.__viewer = viewer;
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

/** read the file, shrink it to at most 2048 px (enough to align and cut out; never leaves the browser) */
async function loadPhoto(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  photo.img.src = c.toDataURL('image/jpeg', 0.92);
  await photo.img.decode();
}

$('file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !viewer) return;
  try { await loadPhoto(f); } catch (err) { msg('사진을 열지 못했습니다', 3000); return; }
  photo.on = true; photo.pose = null;
  photo.img.hidden = false; photo.img.style.opacity = $('opacity').value / 100;
  layoutPhoto();
  $('align').hidden = false; $('goPhoto').hidden = true;
  viewer.app.renderNextFrame = true;
  msg('3D 화면을 움직여 사진과 겹치게 맞추세요', 3500);
});
$('opacity').addEventListener('input', (e) => { photo.img.style.opacity = e.target.value / 100; });
$('focal').addEventListener('input', (e) => {
  photo.focal = +e.target.value; $('focalText').textContent = `${photo.focal}mm`;
  viewer.app.renderNextFrame = true;
});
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

/** the floor under screen point (sx, sy): the splat surface there (picker), else the scene's ground plane */
async function floorAt(sx, sy, eye) {
  const c = viewer.app.graphicsDevice.canvas.getBoundingClientRect();
  const hit = await viewer.picker?.pickSurface((sx - c.left) / c.width, (sy - c.top) / c.height).catch(() => null);
  if (hit && hit.position.y < eye.y) return new Vec3(hit.position.x, hit.position.y, hit.position.z);
  if (!Number.isFinite(scene.ground)) return null;
  const far = cam.camera.screenToWorld(sx - c.left, sy - c.top, 100, new Vec3());
  const dir = far.sub(eye);
  if (dir.y >= -1e-6) return null;                  // looking at or above the horizon
  const t = (scene.ground - eye.y) / dir.y;
  return new Vec3(eye.x + dir.x * t, scene.ground, eye.z + dir.z * t);
}

// back to the photo's own viewpoint. shortcut (from Previz shots.js): the viewer has no "fly to pose", so lend it a
// one-off annotation and take it back; use a real API if a later supersplat-viewer adds one
$('goPhoto').addEventListener('click', () => {
  if (!photo.pose || !viewer.annotations) return;
  photo.on = true;
  const anns = viewer.annotations;
  anns.push({ position: photo.pose.target, camera: { initial: { position: photo.pose.eye, target: photo.pose.target, fov: 60 } } });
  try { viewer.selectAnnotation(anns.length - 1); } finally { anns.pop(); viewer.state.selectedAnnotation = null; }
});

if (sceneId) open(); else home();
