// 자동 위치 정합: talks to the local GPU server (locator/server.py) on the demo laptop.
// 1) buildViews (admin, once per place): render reference views from the 3DGS scene, send them with their poses.
// 2) locate (each photo): the server matches the photo to the closest views; this page looks up the matched points'
//    3D positions with the viewer's picker (from each view's own pose) and the server solves the photo's camera (PnP).
import { Vec3, ASPECT_MANUAL } from 'playcanvas';
import { FILES } from './config.js?v=2';

// this laptop's own server first; on other computers the tunnel address the laptop publishes (locator/tunnel.py)
export let SERVER = 'http://localhost:8765';
const VIEW_W = 640, VIEW_H = 480, VIEW_HFOV = 70, PITCH = -8;   // reference views: 4:3, slightly down like a hand-held photo
const MAX_PICKS = 300;                                            // per view (a pick is ~4 ms)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** the server's /health, or null when it is not running */
export async function serverInfo() {
  const ask = async (url, ms) => { const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(ms) }); return r.ok ? await r.json() : null; };
  try { const h = await ask('http://localhost:8765', 1500); if (h) { SERVER = 'http://localhost:8765'; return h; } } catch (e) {}
  try {
    const { url } = await (await fetch(`${FILES}/server.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(3000) })).json();
    const h = url && await ask(url, 5000);
    if (h) { SERVER = url; return h; }
  } catch (e) {}
  return null;
}

/** puts the camera at a given pose for as long as needed. Set in 'update' too (after the viewer's camera and the photo's
 *  lens): the splats to draw are chosen there from the camera's view, so a narrower fov at that point loses the edges. */
function rig(viewer) {
  const app = viewer.app, ent = app.root.findByName('camera'), cam = ent.camera;
  const saved = { fov: cam.fov, horizontalFov: cam.horizontalFov, aspectRatioMode: cam.aspectRatioMode, aspectRatio: cam.aspectRatio };
  let pose = null;
  const pre = () => {
    if (!pose) return;
    ent.setPosition(pose.eye[0], pose.eye[1], pose.eye[2]);
    ent.lookAt(new Vec3(pose.eye[0] + pose.fwd[0], pose.eye[1] + pose.fwd[1], pose.eye[2] + pose.fwd[2]), new Vec3(...(pose.up || [0, 1, 0])));
    if (pose.fov) { cam.horizontalFov = pose.horizontal; cam.fov = pose.fov; }
    if (pose.aspect) { cam.aspectRatioMode = ASPECT_MANUAL; cam.aspectRatio = pose.aspect; }
  };
  app.on('update', pre); app.on('prerender', pre);
  return {
    ent, cam,
    set(p) { pose = p; app.renderNextFrame = true; },
    frame: () => new Promise((r) => { app.renderNextFrame = true; app.once('frameend', r); }),
    done() { pose = null; app.off('update', pre); app.off('prerender', pre); Object.assign(cam, saved); app.renderNextFrame = true; },
  };
}

function splatBox(viewer) {
  const g = viewer.app.root.findByName('gsplat')?.gsplat;
  return g?.customAabb || g?.instance?.meshInstance?.aabb || null;
}

/** RGBA base64 from viewer.captureFrame -> JPEG blob */
async function toJpeg({ width, height, data }) {
  const bytes = Uint8ClampedArray.from(atob(data), (c) => c.charCodeAt(0));
  const c = new OffscreenCanvas(width, height);
  c.getContext('2d').putImageData(new ImageData(bytes, width, height), 0, 0);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}

/** render reference views over the scene and index them on the server. onProgress(text) */
export async function buildViews(viewer, place, onProgress = () => {}) {
  const box = splatBox(viewer);
  if (!box) throw new Error('장면 범위를 알 수 없습니다');
  const c = box.center, e = box.halfExtents;
  const ground = Number.isFinite(place.ground) ? place.ground : c.y - e.y;
  const eyeY = ground + (place.align?.scale ? 1.5 / place.align.scale : 2.0);
  // about 120 positions over the floor area, 8 directions each
  const step = Math.min(4, Math.max(1, Math.sqrt((4 * e.x * e.z) / 120)));
  const xs = [], zs = [];
  for (let x = c.x - e.x + step / 2; x < c.x + e.x; x += step) xs.push(x);
  for (let z = c.z - e.z + step / 2; z < c.z + e.z; z += step) zs.push(z);

  const r = await fetch(`${SERVER}/places/${place.id}`, { method: 'DELETE' });
  if (!r.ok) throw new Error('정합 서버에 연결하지 못했습니다');
  const R = rig(viewer), t = Math.tan(PITCH * Math.PI / 180);
  let n = 0, tried = 0;
  const total = xs.length * zs.length * 8;
  try {
    for (const x of xs) for (const z of zs) for (let k = 0; k < 8; k++) {
      tried++;
      const a = k * Math.PI / 4, fwd = [Math.cos(a), t, Math.sin(a)];
      R.set({ eye: [x, eyeY, z], fwd, fov: VIEW_HFOV, horizontal: true });
      await R.frame(); await R.frame();
      // skip views into a wall or furniture, or into nothing (outside the capture)
      const d = [];
      for (const [u, v] of [[0.5, 0.5], [0.3, 0.4], [0.7, 0.4], [0.3, 0.65], [0.7, 0.65]]) {
        const h = await viewer.picker.pickSurface(u, v);
        if (h) d.push(Math.hypot(h.position.x - x, h.position.y - eyeY, h.position.z - z));
      }
      d.sort((p, q) => p - q);
      if (d.length < 4 || d[Math.floor(d.length / 2)] < 1.0) continue;
      // the axes of the pose we set (the camera entity is put back to the viewer's own pose between frames)
      const f = new Vec3(...fwd).normalize(), rt = new Vec3().cross(f, Vec3.UP).normalize(), up = new Vec3().cross(rt, f);
      const view = { eye: [x, eyeY, z], right: rt.toArray(), up: up.toArray(), fwd: f.toArray(), hfov: VIEW_HFOV };
      const img = await toJpeg(await viewer.captureFrame({ width: VIEW_W, height: VIEW_H }));
      const res = await fetch(`${SERVER}/places/${place.id}/views`, { method: 'POST', body: img, headers: { 'X-View': JSON.stringify(view) } });
      if (!res.ok) throw new Error('기준 장면을 보내지 못했습니다');
      n++;
      onProgress(`기준 장면 만드는 중… ${Math.round(tried / total * 100)}% (${n}장)`);
    }
  } finally { R.done(); }
  onProgress('기준 장면을 정리하는 중…');
  const ix = await fetch(`${SERVER}/places/${place.id}/index`, { method: 'POST' });
  if (!ix.ok) throw new Error('기준 장면을 정리하지 못했습니다');
  return n;
}

/** photo (Blob, as shown on screen) -> { eye, fwd, focal35, inliers } in the scene, or throws */
export async function locate(viewer, place, photo, focal35, onProgress = () => {}) {
  onProgress('비슷한 장면을 찾는 중…');
  const r = await fetch(`${SERVER}/places/${place.id}/locate`, { method: 'POST', body: photo });
  if (r.status === 404) throw new Error('이 장소는 아직 자동 정합 준비(기준 장면)가 안 됐습니다');
  if (!r.ok) throw new Error('정합 서버 오류');
  const res = await r.json();
  const R = rig(viewer), p3 = [], p2 = [];
  onProgress('맞는 점들의 3D 위치를 찾는 중…');
  try {
    for (const c of res.cands) {
      if (c.pairs.length < 12) continue;
      const v = c.view;
      // the screen gets the reference view's own projection (4:3, its fov; stretched for a moment), so a pick at
      // (u / w, v / h) is that view's pixel. Matching only the fov is not enough: the picker keeps its own aspect.
      R.set({ eye: v.eye, fwd: v.fwd, up: v.up, horizontal: true, fov: v.hfov, aspect: c.w / c.h });
      await R.frame(); await R.frame(); await sleep(150); await R.frame();
      const pairs = c.pairs.length > MAX_PICKS ? c.pairs.filter((_, i) => i % Math.ceil(c.pairs.length / MAX_PICKS) === 0) : c.pairs;
      for (const [ku, kv, pu, pv] of pairs) {
        const h = await viewer.picker.pickSurface(ku / c.w, kv / c.h);
        if (h) { p3.push(h.position.toArray()); p2.push([pu, pv]); }
      }
    }
  } finally { R.done(); }
  if (p3.length < 12) throw new Error('사진과 장면에서 같은 곳을 충분히 찾지 못했습니다');
  onProgress('카메라 위치를 계산하는 중…');
  const q = await fetch(`${SERVER}/pnp`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pts3d: p3, pts2d: p2, w: res.w, h: res.h, focal35: focal35 > 0 ? focal35 : null }) });
  if (!q.ok) throw new Error('카메라 위치를 계산하지 못했습니다');
  return q.json();
}
