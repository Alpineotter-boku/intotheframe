// First screen background: a small cloud of soft "gaussians" in 3D, turning with the pointer (parallax), and a
// viewfinder frame that follows the pointer: inside the frame the splats are in colour and sharp, outside grey and faint.
const N = 1400;

export function createIntro(canvas) {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // a few "places": a ground disc, a tower, an arch: points in a 4 × 2 × 4 box, each with a colour
  const pts = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  for (let i = 0; i < N; i++) {
    const k = Math.random();
    let x, y, z, h;
    if (k < 0.55) { const r = Math.sqrt(Math.random()) * 2.2, t = rnd(0, 7); x = Math.cos(t) * r; z = Math.sin(t) * r; y = rnd(-0.05, 0.05) - 0.8; h = rnd(30, 60); }
    else if (k < 0.8) { x = rnd(-0.25, 0.25) + 0.9; z = rnd(-0.25, 0.25) - 0.4; y = rnd(-0.8, 1.2); h = rnd(200, 230); }
    else { const t = rnd(0, Math.PI); x = Math.cos(t) * 0.8 - 0.8; y = Math.sin(t) * 0.9 - 0.8; z = rnd(-0.15, 0.15) + 0.6; h = rnd(5, 25); }
    pts.push({ x, y, z, h, s: rnd(0.012, 0.04), r: rnd(0, 6.28) });
  }
  let W = 0, H = 0, dpr = 1, px = 0.5, py = 0.45, tx = 0.5, ty = 0.45, t0 = performance.now(), raf = 0;
  function size() {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
  }
  const move = (e) => { tx = e.clientX / W; ty = e.clientY / H; if (still) { px = tx; py = ty; requestAnimationFrame(frame); } };
  function frame(now) {
    px += (tx - px) * 0.08; py += (ty - py) * 0.08;
    const yaw = (px - 0.5) * 1.2 + (still ? 0 : (now - t0) * 0.00006), pitch = 0.35 + (py - 0.5) * 0.5;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const f = Math.min(W, H) * 0.9;
    // the viewfinder: 3:2, around the pointer
    const fw = Math.min(W, H) * 0.42, fh = fw / 1.5, fx = px * W - fw / 2, fy = py * H - fh / 2;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0d0f12'; g.fillRect(0, 0, W, H);
    const out = [];
    for (const p of pts) {
      const x1 = p.x * cy - p.z * sy, z1 = p.x * sy + p.z * cy;
      const y2 = p.y * cp - z1 * sp, z2 = p.y * sp + z1 * cp + 5;
      out.push({ p, sx: W / 2 + (x1 / z2) * f, sy: H * 0.55 - (y2 / z2) * f, r: (p.s / z2) * f, z: z2 });
    }
    out.sort((a, b) => b.z - a.z);
    for (const o of out) {
      const inside = o.sx > fx && o.sx < fx + fw && o.sy > fy && o.sy < fy + fh;
      g.fillStyle = inside ? `hsla(${o.p.h},70%,62%,0.85)` : 'hsla(210,8%,60%,0.22)';
      g.beginPath();
      g.ellipse(o.sx, o.sy, o.r * (inside ? 1.6 : 2.4), o.r * (inside ? 0.9 : 1.4), o.p.r, 0, 7);
      g.fill();
    }
    g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 1.5;
    const c = 14;                                   // corner marks, like a camera viewfinder
    for (const [ax, ay, dx, dy] of [[fx, fy, 1, 1], [fx + fw, fy, -1, 1], [fx, fy + fh, 1, -1], [fx + fw, fy + fh, -1, -1]]) {
      g.beginPath(); g.moveTo(ax + dx * c, ay); g.lineTo(ax, ay); g.lineTo(ax, ay + dy * c); g.stroke();
    }
    if (!still) raf = requestAnimationFrame(frame);
  }
  size();
  addEventListener('resize', size);
  addEventListener('pointermove', move);
  raf = requestAnimationFrame(frame);
  return () => { cancelAnimationFrame(raf); removeEventListener('resize', size); removeEventListener('pointermove', move); };
}
