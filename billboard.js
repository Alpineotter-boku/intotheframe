// People cut out of a photo, standing in the scene as flat cards with their feet on the floor.
// Taken from Previz people3d.js: a cut-out (alpha test) in the opaque pass that writes depth, so splats in front
// of a person cover them. Each card stays turned toward where the photo was taken (a flat panel seen from elsewhere);
// its back shows a dark grey silhouette with a light outline.
// The whole photo can stand there too (setPhoto): a panel across the photo's view at the person's distance, so from
// where it was taken it covers the place exactly, and from elsewhere it is a picture standing in the space.
// Everything belongs to one photo (key); show() picks which photos are seen, as people or as whole photos.
// A photo's card and panel hang under one group at its pivot (the feet, else the panel's centre), so the photo can be
// moved, turned and sized as one (adjust; 사진 위치 수정).
import { Entity, StandardMaterial, Texture, Color, Quat, Vec3, PIXELFORMAT_SRGBA8, CULLFACE_BACK, CULLFACE_FRONT } from 'playcanvas';

const FILL = '#3a3a3a', LINE = '#f2f2f2';

/** the cut-out's shape as a dark silhouette with a light outline (the outline grows the shape by a few pixels;
 *  the card is the same size as the front's, so the outline at the very edge may be clipped by a pixel or two) */
function silhouette(canvas) {
  const W = canvas.width, H = canvas.height, r = Math.max(2, Math.round(H * 0.008));
  const shape = (color) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'); g.drawImage(canvas, 0, 0);
    g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, W, H);
    return c;
  };
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d'), line = shape(LINE);
  for (let a = 0; a < 16; a++) g.drawImage(line, Math.cos(a * Math.PI / 8) * r, Math.sin(a * Math.PI / 8) * r);
  g.drawImage(shape(FILL), 0, 0);
  return out;
}

export function createBillboards({ app }) {
  const items = [];
  const groups = new Map();                          // key -> { ent, pivot [x,y,z] }
  function groupOf(key, pivot) {
    let g = groups.get(key);
    if (!g) {
      const ent = new Entity('photo-group');
      ent.setPosition(pivot[0], pivot[1], pivot[2]);
      app.root.addChild(ent);
      groups.set(key, g = { ent, pivot: [...pivot] });
    }
    return g.ent;
  }

  /** key: the photo; canvas: the cut-out (transparent background); feet [x,y,z]; h, w: size in scene units;
   *  face: [x,y,z] it looks at */
  function add({ key, canvas, feet, h, w, face }) {
    const texOf = (c) => {
      const t = new Texture(app.graphicsDevice, { name: 'cutout', width: c.width, height: c.height, format: PIXELFORMAT_SRGBA8, mipmaps: true });
      t.setSource(c);
      return t;
    };
    const tex = texOf(canvas), backTex = texOf(silhouette(canvas));
    // the same quad twice: the photo on its front face, the silhouette on its back face
    const material = (tex, cull) => {
      const m = new StandardMaterial();
      m.useLighting = false; m.useSkybox = false; m.useFog = false;
      m.diffuse = new Color(0, 0, 0); m.emissive = new Color(1, 1, 1); m.emissiveMap = tex;
      m.opacityMap = tex; m.opacityMapChannel = 'a'; m.alphaTest = 0.5;
      m.cull = cull;
      m.update();
      return m;
    };
    const mat = material(tex, CULLFACE_BACK), back = material(backTex, CULLFACE_FRONT);
    const ent = new Entity('cutout');
    for (const [name, m] of [['cutout-quad', mat], ['cutout-back', back]]) {
      const quad = new Entity(name);
      quad.addComponent('render', { type: 'plane', castShadows: false, receiveShadows: false });
      quad.render.material = m;
      quad.setLocalEulerAngles(90, 0, 0);            // the plane (facing +Y) stands up, facing +Z
      quad.setLocalScale(w, 1, h);
      quad.setLocalPosition(0, h / 2, 0);
      ent.addChild(quad);
    }
    groupOf(key, feet).addChild(ent);
    ent.setPosition(feet[0], feet[1], feet[2]);
    ent.setEulerAngles(0, Math.atan2(face[0] - feet[0], face[2] - feet[2]) * 180 / Math.PI, 0);
    items.push({ key, ent, mats: [mat, back], texs: [tex, backTex], feet });
    app.renderNextFrame = true;
  }

  const panels = new Map();                           // key -> the whole photo as a panel
  /** image: the photo (<img>, canvas or ImageBitmap); eye [x,y,z] and rot [x,y,z,w] of the photo's camera; at: distance
   *  along its view; tanV: tan(half its vertical fov); aspect: width / height. Hidden until show() asks for it. */
  function setPhoto({ key, image, eye, rot, at, tanV, aspect }) {
    clearPhoto(key);
    // through a canvas, as the cut-outs are (an <img> source stayed black here)
    const c = document.createElement('canvas'); c.width = image.naturalWidth || image.width; c.height = image.naturalHeight || image.height;
    c.getContext('2d').drawImage(image, 0, 0);
    const tex = new Texture(app.graphicsDevice, { name: 'photo', width: c.width, height: c.height, format: PIXELFORMAT_SRGBA8, mipmaps: true });
    tex.setSource(c);
    const front = new StandardMaterial();
    front.useLighting = false; front.useSkybox = false; front.useFog = false;
    front.diffuse = new Color(0, 0, 0); front.emissive = new Color(1, 1, 1); front.emissiveMap = tex; front.cull = CULLFACE_BACK; front.update();
    const back = new StandardMaterial();
    back.useLighting = false; back.useSkybox = false; back.useFog = false;
    back.diffuse = new Color(0, 0, 0); back.emissive = new Color(0.23, 0.23, 0.23); back.cull = CULLFACE_FRONT; back.update();
    const h = 2 * at * tanV, w = h * aspect;
    const ent = new Entity('photo-panel');
    for (const m of [front, back]) {
      const quad = new Entity('photo-quad');
      quad.addComponent('render', { type: 'plane', castShadows: false, receiveShadows: false });
      quad.render.material = m;
      quad.setLocalEulerAngles(90, 0, 0);            // facing +Z: back toward the camera, which looks down -Z
      quad.setLocalScale(w, 1, h);
      quad.setLocalPosition(0, 0, -at);
      ent.addChild(quad);
    }
    const q = new Quat(rot[0], rot[1], rot[2], rot[3]), f = q.transformVector(new Vec3(0, 0, -at), new Vec3());
    groupOf(key, [eye[0] + f.x, eye[1] + f.y, eye[2] + f.z]).addChild(ent);
    ent.setPosition(eye[0], eye[1], eye[2]);
    ent.setRotation(q);
    ent.enabled = false;
    panels.set(key, { ent, mats: [front, back], tex });
  }
  function clearPhoto(key) {
    const p = panels.get(key);
    if (!p) return;
    p.ent.destroy(); p.mats.forEach((m) => m.destroy()); p.tex.destroy(); panels.delete(key);
  }
  /** keys: the photos to show (a Set; null = all); whole: as whole photos (a photo's people are in it, so its cards
   *  hide), else the people only */
  function show(keys, whole) {
    const on = (k) => !keys || keys.has(k);
    for (const [k, p] of panels) p.ent.enabled = on(k) && whole;
    for (const it of items) it.ent.enabled = on(it.key) && !(whole && panels.has(it.key));
    app.renderNextFrame = true;
  }
  /** everything of one photo */
  function remove(key) {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.key !== key) continue;
      it.ent.destroy(); it.mats.forEach((m) => m.destroy()); it.texs.forEach((t) => t.destroy()); items.splice(i, 1);
    }
    clearPhoto(key);
    groups.get(key)?.ent.destroy(); groups.delete(key);
    app.renderNextFrame = true;
  }
  /** a photo moved / turned / sized as one: pos [x,y,z] from where it was placed, rot [x,y,z] degrees, scale */
  function adjust(key, { pos = [0, 0, 0], rot = [0, 0, 0], scale = 1 } = {}) {
    const g = groups.get(key);
    if (!g) return;
    g.ent.setPosition(g.pivot[0] + pos[0], g.pivot[1] + pos[1], g.pivot[2] + pos[2]);
    g.ent.setEulerAngles(rot[0], rot[1], rot[2]);
    g.ent.setLocalScale(scale, scale, scale);
    app.renderNextFrame = true;
  }
  /** what adjust() would be given to put it as it is now (after the arrows moved it) */
  function adjustOf(key) {
    const g = groups.get(key);
    if (!g) return null;
    const p = g.ent.getPosition(), e = g.ent.getEulerAngles(), r = (x, k) => Math.round(x * k) / k;
    return { pos: [p.x - g.pivot[0], p.y - g.pivot[1], p.z - g.pivot[2]].map((x) => r(x, 1000)),
      rot: [e.x, e.y, e.z].map((x) => r(x, 10)), scale: r(g.ent.getLocalScale().x, 1000) };
  }
  const handle = (key) => groups.get(key)?.ent || null;

  return { add, setPhoto, show, remove, adjust, adjustOf, handle };
}
