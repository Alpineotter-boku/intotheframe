// First screen: one photo in a white print frame. Beyond the frame the same place goes on, only as soft "gaussians"
// (each coloured by the photo's own pixels there: the picture is a crop of a wider one), thinning out and loosening
// with distance; they gather outward from the frame when the page opens and drift a little with the pointer, so the
// frame looks like a window onto more. Nothing says what it does: people find that out with their own photo.
const SRC = 'assets/home.jpg';
const CROP = { cx: 0.4, cy: 0.46, w: 0.4 };       // what the frame shows: centre and width as fractions of the image
// the look beyond the frame (?look=vivid to compare): mono = graphite, only the photo's light and dark; vivid = a soft
// spectrum around the frame, shaded by the photo. Either way the colour stays inside the frame.
const LOOK = new URLSearchParams(location.search).get('look') === 'vivid' ? 'vivid' : 'mono';
const ASPECT = 4 / 3, BG = '#f5f5f7', COUNT = 7000, BUILD_MS = 2600;

export function createIntro(canvas) {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const img = new Image();
  img.src = SRC;
  let W = 0, H = 0, dpr = 1, raf = 0, frame = null, layer = null, blobs = [], drawn = 0, t0 = 0;
  let px = 0.5, py = 0.5, ox = 0, oy = 0, pixels = null, PW = 0, PH = 0;

  const hsl = (h, s, l) => {                        // -> [r, g, b] 0..255
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    return [0, 8, 4].map((n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))));
  };
  /** colour of the photo at (u, v) in 0..1 */
  const colour = (u, v) => {
    const i = (Math.min(PH - 1, Math.max(0, Math.floor(v * PH))) * PW + Math.min(PW - 1, Math.max(0, Math.floor(u * PW)))) * 4;
    return [pixels[i], pixels[i + 1], pixels[i + 2]];
  };

  function layout() {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const fw = Math.min(W * (W < 720 ? 0.78 : 0.4), H * 0.44 * ASPECT), fh = fw / ASPECT;
    frame = { x: (W - fw) / 2, y: H * 0.53 - fh / 2, w: fw, h: fh };
    if (!pixels) return;
    // the whole image on screen, so that its crop lands exactly in the frame
    const iw = img.naturalWidth, ih = img.naturalHeight, s = fw / (CROP.w * iw);
    const im = { x: W / 2 - CROP.cx * iw * s, y: frame.y + fh / 2 - CROP.cy * ih * s, w: iw * s, h: ih * s };
    // how far out the place goes on: sideways freely, up and down only as far as the title and the buttons leave room
    const reach = fw * 0.8, up = Math.max(30, Math.min(reach, frame.y - H * 0.07 - 150)), down = Math.max(30, Math.min(reach, H * 0.86 - frame.y - fh - 40));
    blobs = [];
    for (let tries = 0; blobs.length < COUNT && tries < COUNT * 12; tries++) {
      // anywhere around the frame; past the image's own edge its edge colours go on (sky up, ground down)
      const x = frame.x - reach + Math.random() * (fw + 2 * reach), y = frame.y - up + Math.random() * (fh + up + down);
      const u = (x - im.x) / im.w, v = (y - im.y) / im.h;
      const dx = Math.max(frame.x - x, 0, x - frame.x - fw), dy = Math.max(frame.y - y, 0, y - frame.y - fh);
      if (!dx && !dy) continue;                     // inside the frame: the photo itself
      const d = Math.min(1, Math.hypot(dx / reach, dy / (y < frame.y ? up : down)));
      if (Math.random() > (1 - d) ** 1.3) continue; // thinner farther out
      const [r0, g0, b0] = colour(u, v), lum = (0.3 * r0 + 0.59 * g0 + 0.11 * b0) / 255;
      let r, gr, b;
      if (LOOK === 'mono') { r = gr = b = Math.round(30 + 150 * lum); }
      else {
        const hue = (Math.atan2(y - frame.y - fh / 2, x - frame.x - fw / 2) * 180 / Math.PI + 380 + 40 * Math.random()) % 360;
        [r, gr, b] = hsl(hue, 0.85, 0.42 + 0.25 * lum);
      }
      // close to the frame: big, dense, overlapping (the picture goes on, blurred); farther: small, sparse, faint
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

  function draw(now) {
    if (!still && drawn < blobs.length) addBlobs(Math.ceil(blobs.length * Math.min(1, (now - t0) / BUILD_MS) ** 0.8));
    // the space behind the frame drifts with the pointer (and breathes), the frame stays: a little depth
    const tx = still ? 0 : (0.5 - px) * 22 + Math.sin(now / 2600) * 3, ty = still ? 0 : (0.5 - py) * 14 + Math.cos(now / 3100) * 2;
    ox += (tx - ox) * 0.06; oy += (ty - oy) * 0.06;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = BG; g.fillRect(0, 0, W, H);
    if (layer) g.drawImage(layer, ox, oy, W, H);
    if (frame && img.complete && img.naturalWidth) {
      const f = frame, m = Math.max(6, f.w * 0.028);  // the print's white border
      g.save();
      g.shadowColor = 'rgba(0,0,0,.18)'; g.shadowBlur = 40; g.shadowOffsetY = 14;
      g.fillStyle = '#fff'; g.fillRect(f.x - m, f.y - m, f.w + 2 * m, f.h + 2 * m);
      g.restore();
      const iw = img.naturalWidth, cw = CROP.w * iw, ch = cw / ASPECT;
      g.drawImage(img, CROP.cx * iw - cw / 2, CROP.cy * img.naturalHeight - ch / 2, cw, ch, f.x, f.y, f.w, f.h);
    }
    if (!still) raf = requestAnimationFrame(draw);
  }

  const move = (e) => { px = e.clientX / W; py = e.clientY / H; };
  const resize = () => { layout(); if (still) draw(performance.now()); };
  img.decode().then(() => {
    const c = new OffscreenCanvas(PW = 480, PH = Math.round(480 * img.naturalHeight / img.naturalWidth));
    const cg = c.getContext('2d'); cg.drawImage(img, 0, 0, PW, PH);
    pixels = cg.getImageData(0, 0, PW, PH).data;
    resize();
  }).catch(() => {});
  layout();
  addEventListener('resize', resize);
  addEventListener('pointermove', move);
  raf = requestAnimationFrame(draw);
  return () => { cancelAnimationFrame(raf); removeEventListener('resize', resize); removeEventListener('pointermove', move); };
}
