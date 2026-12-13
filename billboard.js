// People cut out of a photo, standing in the scene as flat cards with their feet on the floor.
// Taken from Previz people3d.js: a cut-out (alpha test) in the opaque pass that writes depth, so splats in front
// of a person cover them. Each card stays turned toward where the photo was taken (a flat panel seen from elsewhere);
// its back shows a dark grey silhouette with a light outline.
import { Entity, StandardMaterial, Texture, Color, PIXELFORMAT_SRGBA8, CULLFACE_BACK, CULLFACE_FRONT } from 'playcanvas';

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

  /** canvas: the cut-out (transparent background); feet [x,y,z]; h, w: size in scene units; face: [x,y,z] it looks at */
  function add({ canvas, feet, h, w, face }) {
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
    ent.setPosition(feet[0], feet[1], feet[2]);
    ent.setEulerAngles(0, Math.atan2(face[0] - feet[0], face[2] - feet[2]) * 180 / Math.PI, 0);
    app.root.addChild(ent);
    items.push({ ent, mats: [mat, back], texs: [tex, backTex], feet });
    app.renderNextFrame = true;
  }

  function clear() {
    for (const it of items) { it.ent.destroy(); it.mats.forEach((m) => m.destroy()); it.texs.forEach((t) => t.destroy()); }
    items.length = 0;
    app.renderNextFrame = true;
  }

  return { add, clear };
}
