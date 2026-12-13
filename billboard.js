// People cut out of a photo, standing in the scene as flat cards with their feet on the floor.
// Taken from Previz people3d.js: a cut-out (alpha test) in the opaque pass that writes depth, so splats in front
// of a person cover them. Each card stays turned toward where the photo was taken (a flat panel seen from elsewhere);
// its back shows a grey silhouette.
import { Entity, StandardMaterial, Texture, Color, PIXELFORMAT_SRGBA8, CULLFACE_BACK, CULLFACE_FRONT } from 'playcanvas';

const WHITE = new Color(1, 1, 1), GREY = new Color(0.55, 0.55, 0.55);

export function createBillboards({ app }) {
  const items = [];

  /** canvas: the cut-out (transparent background); feet [x,y,z]; h, w: size in scene units; face: [x,y,z] it looks at */
  function add({ canvas, feet, h, w, face }) {
    const tex = new Texture(app.graphicsDevice, { name: 'cutout', width: canvas.width, height: canvas.height, format: PIXELFORMAT_SRGBA8, mipmaps: true });
    tex.setSource(canvas);
    // the same quad twice: the photo on its front face, a grey silhouette on its back face
    const material = (color, cull) => {
      const m = new StandardMaterial();
      m.useLighting = false; m.useSkybox = false; m.useFog = false;
      m.diffuse = new Color(0, 0, 0); m.emissive = color; if (color === WHITE) m.emissiveMap = tex;
      m.opacityMap = tex; m.opacityMapChannel = 'a'; m.alphaTest = 0.5;
      m.cull = cull;
      m.update();
      return m;
    };
    const mat = material(WHITE, CULLFACE_BACK), back = material(GREY, CULLFACE_FRONT);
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
    items.push({ ent, mats: [mat, back], tex, feet });
    app.renderNextFrame = true;
  }

  function clear() {
    for (const it of items) { it.ent.destroy(); it.mats.forEach((m) => m.destroy()); it.tex.destroy(); }
    items.length = 0;
    app.renderNextFrame = true;
  }

  return { add, clear };
}
