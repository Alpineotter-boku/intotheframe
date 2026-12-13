// First screen: a photo in a white print frame, one of the places recorded so far, changing every few seconds (or with
// the arrows, the dots, ← →). Beyond the frame the place goes on as soft "gaussians": shaped by the wider picture's
// light and dark, coloured as a spectrum around the frame whose range starts at the photo's own hue (so each photo
// brings its own colours); dense near the frame, sparse farther. They gather outward from the frame each time and drift a
// little with the pointer. Nothing says what it does: people find that out with their own photo.
const SLIDES = [                                    // crop: what the frame shows (centre, width as fractions of the image)
  { src: 'assets/places/gwanghwamun.jpg', name: '광화문광장', crop: { cx: 0.4, cy: 0.46, w: 0.4 } },
  { src: 'assets/places/ginkgo.jpg', name: '서울숲 은행나무길', crop: { cx: 0.47, cy: 0.5, w: 0.45 } },
  { src: 'assets/places/sogang.jpg', name: '서강대학교 청년광장', crop: { cx: 0.5, cy: 0.55, w: 0.5 } },
  { src: 'assets/places/playground.jpg', name: '놀이터', crop: { cx: 0.6, cy: 0.55, w: 0.5 } },
  { src: 'assets/places/stage.jpg', name: '서울숲 야외무대', crop: { cx: 0.5, cy: 0.55, w: 0.45 } },
  { src: 'assets/places/gangnam.jpg', name: '강남역 골목', crop: { cx: 0.52, cy: 0.55, w: 0.45 } },
  { src: 'assets/places/fablab.jpg', name: '서강대학교 FAB LAB', crop: { cx: 0.5, cy: 0.55, w: 0.45 } },
];
const ASPECT = 4 / 3, BG = '#f5f5f7', COUNT = 7000, BUILD_MS = 2600, FADE_MS = 900, EVERY_MS = 6500;

const hsl = (h, s, l) => {                          // -> [r, g, b] 0..255
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))));
};
/** the photo, small, for its light and dark; and its main hue (saturated pixels weigh more) */
async function prepare(slide) {
  const img = new Image();
  img.src = slide.src;
  await img.decode();
  const PW = 480, PH = Math.round(480 * img.naturalHeight / img.naturalWidth);
  const c = new OffscreenCanvas(PW, PH), cg = c.getContext('2d');
  cg.drawImage(img, 0, 0, PW, PH);
  const px = cg.getImageData(0, 0, PW, PH).data;
  let hx = 0, hy = 0;
  for (let i = 0; i < px.length; i += 16) {
    const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d < 0.08) continue;
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hx += Math.cos(h * Math.PI / 3) * d; hy += Math.sin(h * Math.PI / 3) * d;
  }
  return { img, px, PW, PH, hue: (Math.atan2(hy, hx) * 180 / Math.PI + 360) % 360 };
}

/** ui: { prev, next, dots, name } elements around the frame (placed here, beside / under it) */
export function createIntro(canvas, ui = {}) {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ready = SLIDES.map(() => null);             // promises of prepare()
  const get = (i) => (ready[i] ||= prepare(SLIDES[i]).catch(() => null));
  let W = 0, H = 0, dpr = 1, raf = 0, frame = null, cur = -1, shown = null, old = null, timer = 0, alive = true;
  let layer = null, blobs = [], drawn = 0, t0 = 0, tFade = 0, px = 0.5, py = 0.5, ox = 0, oy = 0;

  function place() {                                // frame size and the controls around it
    dpr = Math.min(2, devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const fw = Math.min(W * (W < 720 ? 0.74 : 0.38), H * 0.42 * ASPECT), fh = fw / ASPECT;
    frame = { x: (W - fw) / 2, y: H * 0.5 - fh / 2, w: fw, h: fh };
    const m = Math.max(6, fw * 0.028), side = W < 720 ? 8 : 56;
    if (ui.prev) Object.assign(ui.prev.style, { left: `${Math.max(8, frame.x - m - side - 44)}px`, top: `${frame.y + fh / 2 - 22}px` });
    if (ui.next) Object.assign(ui.next.style, { left: `${Math.min(W - 52, frame.x + fw + m + side)}px`, top: `${frame.y + fh / 2 - 22}px` });
    if (ui.name) ui.name.style.top = `${frame.y + fh + m + 16}px`;
    if (ui.dots) ui.dots.style.top = `${frame.y + fh + m + 44}px`;
  }
  /** the gaussians around the frame for photo s */
  function build(s, crop) {
    const { x: fx, y: fy, w: fw, h: fh } = frame;
    const iw = s.img.naturalWidth, ih = s.img.naturalHeight, k = fw / (crop.w * iw);
    const im = { x: W / 2 - crop.cx * iw * k, y: fy + fh / 2 - crop.cy * ih * k, w: iw * k, h: ih * k };
    // how far out the place goes on: sideways freely, up and down only as far as the title, name and buttons leave room
    const reach = fw * 0.8, up = Math.max(30, Math.min(reach, fy - H * 0.07 - 150)), down = Math.max(30, Math.min(reach, H * 0.84 - fy - fh - 70));
    blobs = [];
    for (let tries = 0; blobs.length < COUNT && tries < COUNT * 12; tries++) {
      const x = fx - reach + Math.random() * (fw + 2 * reach), y = fy - up + Math.random() * (fh + up + down);
      const dx = Math.max(fx - x, 0, x - fx - fw), dy = Math.max(fy - y, 0, y - fy - fh);
      if (!dx && !dy) continue;                     // inside the frame: the photo itself
      const d = Math.min(1, Math.hypot(dx / reach, dy / (y < fy ? up : down)));
      if (Math.random() > (1 - d) ** 1.3) continue; // thinner farther out
      // past the image's own edge its edge goes on (sky up, ground down)
      const u = Math.min(s.PW - 1, Math.max(0, Math.floor((x - im.x) / im.w * s.PW)));
      const v = Math.min(s.PH - 1, Math.max(0, Math.floor((y - im.y) / im.h * s.PH)));
      const i = (v * s.PW + u) * 4, lum = (0.3 * s.px[i] + 0.59 * s.px[i + 1] + 0.11 * s.px[i + 2]) / 255;
      // around the frame: two thirds of the colour wheel, starting at the photo's own hue
      const turn = (Math.atan2(y - fy - fh / 2, x - fx - fw / 2) / Math.PI + 1) / 2;
      const [r, gr, b] = hsl((s.hue + 240 * turn + 30 * Math.random()) % 360, 0.85, 0.42 + 0.25 * lum);
      // close to the frame: big, dense, overlapping; farther: small, sparse, faint
      blobs.push({ x, y, d, c: `${r},${gr},${b}`, a: 0.75 * (1 - d) ** 1.4 + 0.08,
        rx: (2.5 + 12 * (1 - d) ** 2) * (0.6 + Math.random() * 0.8) * fw / 500, k: 0.35 + Math.random() * 0.6, t: Math.random() * Math.PI });
    }
    blobs.sort((p, q) => p.d - q.d);                // they gather from the frame outward
    layer = new OffscreenCanvas(W * dpr, H * dpr);
    drawn = 0; t0 = performance.now();
    if (still) addBlobs(blobs.length);
  }
  function addBlobs(upTo) {
    const lg = layer.getContext('2d');
    lg.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (; drawn < Math.min(upTo, blobs.length); drawn++) {
      const b = blobs[drawn];
      lg.save();
      lg.translate(b.x, b.y); lg.rotate(b.t); lg.scale(1, b.k);
      const gr = lg.createRadialGradient(0, 0, 0, 0, 0, b.rx);
      gr.addColorStop(0, `rgba(${b.c},${b.a})`); gr.addColorStop(1, `rgba(${b.c},0)`);
      lg.fillStyle = gr; lg.beginPath(); lg.arc(0, 0, b.rx, 0, 7); lg.fill();
      lg.restore();
    }
  }

  /** go to photo n (the last one fades out while the new one gathers) */
  async function show(n) {
    n = (n + SLIDES.length) % SLIDES.length;
    if (n === cur) return;
    cur = n;
    const s = await get(n);
    if (!alive || cur !== n || !s) return;
    if (shown) old = { layer, img: shown.s.img, crop: shown.crop };
    shown = { s, crop: SLIDES[n].crop };
    tFade = performance.now();
    build(s, shown.crop);
    get((n + 1) % SLIDES.length);                   // the next one ready in time
    if (ui.name) ui.name.textContent = SLIDES[n].name;
    ui.dots?.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-current', String(i === n)));
    if (still) draw(performance.now());
  }
  function restartTimer() {
    clearInterval(timer);
    if (!still) timer = setInterval(() => show(cur + 1), EVERY_MS);
  }
  const go = (d) => { show(cur + d); restartTimer(); };

  function framed(img, crop, alpha) {
    const f = frame, iw = img.naturalWidth, cw = crop.w * iw, ch = cw / ASPECT;
    g.globalAlpha = alpha;
    g.drawImage(img, crop.cx * iw - cw / 2, crop.cy * img.naturalHeight - ch / 2, cw, ch, f.x, f.y, f.w, f.h);
    g.globalAlpha = 1;
  }
  function draw(now) {
    if (!still && layer && drawn < blobs.length) addBlobs(Math.ceil(blobs.length * Math.min(1, (now - t0) / BUILD_MS) ** 0.8));
    const fade = old && !still ? Math.min(1, (now - tFade) / FADE_MS) : 1;
    if (fade >= 1) old = null;
    // the space behind the frame drifts with the pointer (and breathes), the frame stays: a little depth
    const tx = still ? 0 : (0.5 - px) * 22 + Math.sin(now / 2600) * 3, ty = still ? 0 : (0.5 - py) * 14 + Math.cos(now / 3100) * 2;
    ox += (tx - ox) * 0.06; oy += (ty - oy) * 0.06;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = BG; g.fillRect(0, 0, W, H);
    if (old?.layer) { g.globalAlpha = 1 - fade; g.drawImage(old.layer, ox, oy, W, H); g.globalAlpha = 1; }
    if (layer) g.drawImage(layer, ox, oy, W, H);
    if (frame) {
      const f = frame, m = Math.max(6, f.w * 0.028);  // the print's white border
      g.save();
      g.shadowColor = 'rgba(0,0,0,.18)'; g.shadowBlur = 40; g.shadowOffsetY = 14;
      g.fillStyle = '#fff'; g.fillRect(f.x - m, f.y - m, f.w + 2 * m, f.h + 2 * m);
      g.restore();
      if (old) framed(old.img, old.crop, 1);
      if (shown) framed(shown.s.img, shown.crop, old ? fade : 1);
    }
    if (!still) raf = requestAnimationFrame(draw);
  }

  // the dots (one per photo) and the arrows
  if (ui.dots) ui.dots.replaceChildren(...SLIDES.map((s, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('aria-label', s.name);
    b.onclick = () => { show(i); restartTimer(); };
    return b;
  }));
  if (ui.prev) ui.prev.onclick = () => go(-1);
  if (ui.next) ui.next.onclick = () => go(1);
  const key = (e) => {
    if (document.querySelector('dialog[open]') || e.target.closest?.('input, textarea')) return;
    if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1);
  };
  const move = (e) => { px = e.clientX / W; py = e.clientY / H; };
  const resize = () => { place(); if (shown) build(shown.s, shown.crop); old = null; if (still) draw(performance.now()); };
  place();
  addEventListener('resize', resize);
  addEventListener('pointermove', move);
  addEventListener('keydown', key);
  show(0); restartTimer();
  if (!still) raf = requestAnimationFrame(draw);
  return () => {
    alive = false; cancelAnimationFrame(raf); clearInterval(timer);
    removeEventListener('resize', resize); removeEventListener('pointermove', move); removeEventListener('keydown', key);
  };
}
