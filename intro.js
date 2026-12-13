// First screen: a photo in a white print frame, one of the places recorded so far, changing every few seconds (or with
// the arrows, the dots, ← →). Beyond the frame the place goes on as soft "gaussians" drawn from the wider picture,
// in grey (its light and dark); under the pointer they gather in and take the picture's own colours, as if the photo
// went on there. Dense near the frame, sparse farther; they gather outward from the frame each time and drift a little
// with the pointer. Nothing says what it does: people find that out with their own photo.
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

/** the photo, small, for the colours beyond the frame */
async function prepare(slide) {
  const img = new Image();
  img.src = slide.src;
  await img.decode();
  const PW = 480, PH = Math.round(480 * img.naturalHeight / img.naturalWidth);
  const c = new OffscreenCanvas(PW, PH), cg = c.getContext('2d');
  cg.drawImage(img, 0, 0, PW, PH);
  return { img, px: cg.getImageData(0, 0, PW, PH).data, PW, PH };
}

/** ui: { prev, next, dots, name } elements around the frame (placed here, beside / under it) */
export function createIntro(canvas, ui = {}) {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ready = SLIDES.map(() => null);             // promises of prepare()
  const get = (i) => (ready[i] ||= prepare(SLIDES[i]).catch(() => null));
  let W = 0, H = 0, dpr = 1, raf = 0, frame = null, cur = -1, shown = null, old = null, timer = 0, alive = true;
  // two layers of the same gaussians: grey (shown) and in colour (shown only around the pointer)
  let layer = null, tint = null, blobs = [], drawn = 0, t0 = 0, tFade = 0, px = 0.5, py = 0.5, ox = 0, oy = 0;
  let mx = -1e4, my = -1e4, hover = 0, hoverTo = 0, R = 150, tmpA = null, tmpB = null;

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
      const i = (v * s.PW + u) * 4, r = s.px[i], gr = s.px[i + 1], b = s.px[i + 2];
      const grey = Math.round(40 + 150 * (0.3 * r + 0.59 * gr + 0.11 * b) / 255);
      // close to the frame: big, dense, overlapping; farther: small, sparse, faint
      blobs.push({ x, y, d, c: `${r},${gr},${b}`, m: `${grey},${grey},${grey}`, a: 0.75 * (1 - d) ** 1.4 + 0.08,
        rx: (2.5 + 12 * (1 - d) ** 2) * (0.6 + Math.random() * 0.8) * fw / 500, k: 0.35 + Math.random() * 0.6, t: Math.random() * Math.PI });
    }
    blobs.sort((p, q) => p.d - q.d);                // they gather from the frame outward
    layer = new OffscreenCanvas(W * dpr, H * dpr); tint = new OffscreenCanvas(W * dpr, H * dpr);
    R = fw * 0.38;
    drawn = 0; t0 = performance.now();
    if (still) addBlobs(blobs.length);
  }
  function addBlobs(upTo) {
    const lg = layer.getContext('2d'), tg = tint.getContext('2d');
    lg.setTransform(dpr, 0, 0, dpr, 0, 0); tg.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (; drawn < Math.min(upTo, blobs.length); drawn++) {
      const b = blobs[drawn];
      for (const [c, col] of [[lg, b.m], [tg, b.c]]) {
        c.save();
        c.translate(b.x, b.y); c.rotate(b.t); c.scale(1, b.k);
        const gr = c.createRadialGradient(0, 0, 0, 0, 0, b.rx);
        gr.addColorStop(0, `rgba(${col},${b.a})`); gr.addColorStop(1, `rgba(${col},0)`);
        c.fillStyle = gr; c.beginPath(); c.arc(0, 0, b.rx, 0, 7); c.fill();
        c.restore();
      }
    }
  }
  /** around the pointer: the grey thins out and the colour layer shows, drawn a little smaller toward the pointer
   *  (so the gaussians there seem to gather in) */
  function lens() {
    const n = W * dpr, m = H * dpr;
    if (!tmpA || tmpA.width !== n || tmpA.height !== m) { tmpA = new OffscreenCanvas(n, m); tmpB = new OffscreenCanvas(n, m); }
    const a = tmpA.getContext('2d'), b = tmpB.getContext('2d');
    const disc = (c) => {
      const gr = c.createRadialGradient(mx, my, 0, mx, my, R);
      gr.addColorStop(0, `rgba(0,0,0,${hover})`); gr.addColorStop(0.55, `rgba(0,0,0,${hover * 0.8})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = gr; c.fillRect(mx - R, my - R, 2 * R, 2 * R);
    };
    a.setTransform(1, 0, 0, 1, 0, 0); a.clearRect(0, 0, n, m); a.setTransform(dpr, 0, 0, dpr, 0, 0);
    a.drawImage(layer, ox, oy, W, H);
    a.globalCompositeOperation = 'destination-out'; disc(a); a.globalCompositeOperation = 'source-over';
    const k = 1 - 0.16 * hover;                     // gather in: the colour layer drawn smaller around the pointer
    b.setTransform(1, 0, 0, 1, 0, 0); b.clearRect(0, 0, n, m);
    b.setTransform(dpr * k, 0, 0, dpr * k, dpr * mx * (1 - k), dpr * my * (1 - k));
    b.drawImage(tint, ox, oy, W, H);
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.globalCompositeOperation = 'destination-in'; disc(b); b.globalCompositeOperation = 'source-over';
    g.drawImage(tmpA, 0, 0, W, H); g.drawImage(tmpB, 0, 0, W, H);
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
    hover += (hoverTo - hover) * 0.08;
    if (layer) { if (hover > 0.01 && !still) lens(); else g.drawImage(layer, ox, oy, W, H); }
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
  const move = (e) => { px = e.clientX / W; py = e.clientY / H; mx = e.clientX; my = e.clientY; hoverTo = 1; };
  const leave = (e) => { if (!e.relatedTarget) hoverTo = 0; };   // the pointer left the window
  const resize = () => { place(); if (shown) build(shown.s, shown.crop); old = null; if (still) draw(performance.now()); };
  place();
  addEventListener('resize', resize);
  addEventListener('pointermove', move);
  document.addEventListener('pointerout', leave);
  addEventListener('keydown', key);
  show(0); restartTimer();
  if (!still) raf = requestAnimationFrame(draw);
  return () => {
    alive = false; cancelAnimationFrame(raf); clearInterval(timer);
    removeEventListener('resize', resize); removeEventListener('pointermove', move); document.removeEventListener('pointerout', leave); removeEventListener('keydown', key);
  };
}
