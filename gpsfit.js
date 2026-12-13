// GPS 맞추기 (admin, once per place): the capture's GPS path (track.json) is drawn on the scene floor; turn it (방향),
// size it (크기 = metres per scene unit) and click where its reference point is (기준점 찍기) until it lies on the path
// that was walked. Saved as place.align { north, scale, anchor }.
import { Vec3 } from 'playcanvas';
import { call, FILES } from './config.js?v=2';
import { gpsToScene, floorY } from './geoalign.js';

const $ = (id) => document.getElementById(id);
const scaleOf = (v) => 10 ** (v / 100), sliderOf = (s) => Math.round(100 * Math.log10(s));

export function createGpsFit({ viewer, place, toast }) {
  let on = false, track = null, align = null, picking = false;

  // drawn on a 2D canvas over the scene (thick lines read better than WebGL's 1 px lines), after the camera moved
  const cv = document.createElement('canvas');
  cv.className = 'fit-layer';
  document.body.appendChild(cv);
  const g = cv.getContext('2d');
  function draw() {
    if (!on) return;
    const cam = viewer.app.root.findByName('camera')?.camera;
    if (!cam) return;
    const dpr = devicePixelRatio || 1, W = innerWidth, H = innerHeight;
    if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const r = viewer.app.graphicsDevice.canvas.getBoundingClientRect();
    const p = { ...place, align }, y = floorY(p), tmp = new Vec3();
    const scr = ([x, z]) => { const s = cam.worldToScreen(new Vec3(x, y, z), tmp); return s.z > 0 ? [r.left + s.x, r.top + s.y] : null; };
    const line = (pts, color, w) => {
      g.lineJoin = g.lineCap = 'round';
      for (const [c, lw] of [['rgba(0,0,0,.6)', w + 3], [color, w]]) {
        g.strokeStyle = c; g.lineWidth = lw; g.beginPath();
        let pen = false;
        for (const q of pts) { if (!q) { pen = false; continue; } if (pen) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); pen = true; }
        g.stroke();
      }
    };
    if (track?.length > 1) line(track.map(([lat, lon]) => scr(gpsToScene(lat, lon, p))), '#ffd23f', 3);
    const [ax, az] = align.anchor, c = 1.5 / align.scale, t = align.north * Math.PI / 180;
    const tip = [ax + Math.sin(t) * 10 / align.scale, az - Math.cos(t) * 10 / align.scale];
    line([scr([ax, az]), scr(tip)], '#ff4d4d', 3);
    line([scr([ax - c, az]), scr([ax + c, az])], '#fff', 3); line([scr([ax, az - c]), scr([ax, az + c])], '#fff', 3);
    const n = scr(tip);
    if (n) { g.font = 'bold 16px Pretendard, sans-serif'; g.fillStyle = '#ff4d4d'; g.fillText('N', n[0] + 6, n[1] - 6); }
  }
  viewer.app.on('update', draw);

  function show() {
    $('fitNorth').value = Math.round(align.north); $('fitNorthText').textContent = `${Math.round(align.north)}°`;
    $('fitScale').value = sliderOf(align.scale); $('fitScaleText').textContent = `1칸 = ${align.scale.toFixed(2)} m`;
  }
  async function open() {
    if (!place.geo) { toast('이 장소에는 GPS가 없습니다. 장소 목록에서 원본 영상 GPS를 넣어 주세요'); return; }
    if (place.track && !track) {
      try { track = await (await fetch(`${FILES}/${place.id}/track.json`, { cache: 'no-cache' })).json(); } catch (e) { track = null; }
    }
    const v = place.view;
    align = place.align ? { ...place.align, anchor: [...place.align.anchor] } : { north: 0, scale: 1, anchor: v ? [v.eye[0], v.eye[2]] : [0, 0] };
    on = true; $('fit').hidden = false; show(); draw();
    toast(track ? '노란 선(촬영 경로)이 실제로 걸은 길 위에 오도록 맞추세요' : '경로가 없는 GPS입니다. 기준점과 북쪽(빨간 선)만 맞추세요');
  }
  function close() { on = false; picking = false; $('fit').hidden = true; g.clearRect(0, 0, cv.width, cv.height); }

  $('fitNorth').addEventListener('input', (e) => { align.north = +e.target.value; show(); draw(); });
  $('fitScale').addEventListener('input', (e) => { align.scale = scaleOf(+e.target.value); show(); draw(); });
  $('fitPick').addEventListener('click', () => { picking = true; toast('장면에서 GPS 기준점(흰 십자)이 있어야 할 바닥을 클릭하세요'); });
  $('fitTop').addEventListener('click', () => {
    // look straight down on the reference point from about 60 m (same one-off annotation trick as "사진 시점으로")
    const [ax, az] = align.anchor, y = floorY({ ...place, align });
    const anns = viewer.annotations;
    anns.push({ position: [ax, y, az], camera: { initial: { position: [ax, y + 60 / align.scale, az + 0.01], target: [ax, y, az], fov: 60 } } });
    try { viewer.selectAnnotation(anns.length - 1); } finally { anns.pop(); viewer.state.selectedAnnotation = null; }
  });
  $('fitCancel').addEventListener('click', close);
  $('fitSave').addEventListener('click', async () => {
    try {
      const saved = await call('PATCH', `places/${place.id}`, { align });
      place.align = saved.align;
      close(); toast('GPS 맞춤을 저장했습니다. 이제 GPS가 있는 사진은 찍힌 자리로 바로 갑니다');
    } catch (e) { toast(`저장하지 못했습니다: ${e.message}`); }
  });

  // a click (not a drag) on the scene while picking sets the reference point
  const canvas = viewer.app.graphicsDevice.canvas;
  let down = null;
  // while picking, the viewer must not see the click (it would move the camera)
  canvas.addEventListener('pointerdown', (e) => { if (picking) { down = [e.clientX, e.clientY]; e.stopImmediatePropagation(); } }, true);
  canvas.addEventListener('pointerup', async (e) => {
    if (!picking || !down) return;
    e.stopImmediatePropagation();
    if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    picking = false; down = null;
    const r = canvas.getBoundingClientRect();
    const hit = await viewer.picker?.pickSurface((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height).catch(() => null);
    if (!hit) { toast('표면을 찾지 못했습니다. 다시 눌러 주세요'); return; }
    align.anchor = [hit.position.x, hit.position.z];
    draw();
  }, true);

  return { open, get on() { return on; } };
}
