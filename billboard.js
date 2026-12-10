// People cut out of a photo, standing in the scene as flat cards with their feet on the floor.
// Taken from Previz people3d.js: a cut-out (alpha test) in the opaque pass that writes depth, so splats in front
// of a person cover them; each card turns about the vertical to face the camera.
import { Entity, StandardMaterial, Texture, Color, PIXELFORMAT_SRGBA8, CULLFACE_NONE } from 'playcanvas';

export function createBillboards({ app, getCam }) {
  const items = [];

  /** canvas: the cut-out (transparent background); feet [x,y,z]; h, w: size in scene units */
  function add({ canvas, feet, h, w }) {
    const tex = new Texture(app.graphicsDevice, { name: 'cutout', width: canvas.width, height: canvas.height, format: PIXELFORMAT_SRGBA8, mipmaps: true });
    tex.setSource(canvas);
    const mat = new StandardMaterial();
    mat.useLighting = false; mat.useSkybox = false; mat.useFog = false;
    mat.diffuse = new Color(0, 0, 0); mat.emissive = new Color(1, 1, 1); mat.emissiveMap = tex;
    mat.opacityMap = tex; mat.opacityMapChannel = 'a'; mat.alphaTest = 0.5;
    mat.cull = CULLFACE_NONE;
    mat.update();
    const ent = new Entity('cutout'), quad = new Entity('cutout-quad');
    quad.addComponent('render', { type: 'plane', castShadows: false, receiveShadows: false });
    quad.render.material = mat;
    quad.setLocalEulerAngles(90, 0, 0);            // the plane (facing +Y) stands up, facing +Z
    quad.setLocalScale(w, 1, h);
    quad.setLocalPosition(0, h / 2, 0);
    ent.addChild(quad);
    ent.setPosition(feet[0], feet[1], feet[2]);
    app.root.addChild(ent);
    items.push({ ent, mat, tex, feet });
    app.renderNextFrame = true;
  }

  function clear() {
    for (const it of items) { it.ent.destroy(); it.mat.destroy(); it.tex.destroy(); }
    items.length = 0;
    app.renderNextFrame = true;
  }

  app.on('prerender', () => {
    const cam = getCam();
    if (!cam) return;
    const c = cam.getPosition();
    for (const it of items) it.ent.setEulerAngles(0, Math.atan2(c.x - it.feet[0], c.z - it.feet[2]) * 180 / Math.PI, 0);
  });

  return { add, clear };
}
