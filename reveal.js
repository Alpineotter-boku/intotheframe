// "The photo becomes the place": the splats appear from the photo outward. A cone around the photo's view
// direction, from its eye: a splat shows by the angle to its centre; the cone opens from nothing to the photo's
// frame (under the photo), the photo fades, then the cone opens to everything around.
// Uses the engine's work-buffer modifier (PlayCanvas GSplatComponent#setWorkBufferModifier), not a viewer patch.
import { WORKBUFFER_UPDATE_ALWAYS, WORKBUFFER_UPDATE_AUTO } from 'playcanvas';

const WGSL = /* wgsl */ `
uniform uRevealEye: vec4f;
uniform uRevealDir: vec4f;
fn modifySplatCenter(center: ptr<function, vec3f>) {
}
fn modifySplatRotationScale(originalCenter: vec3f, modifiedCenter: vec3f, rotation: ptr<function, vec4f>, scale: ptr<function, vec3f>) {
}
fn modifySplatColor(center: vec3f, color: ptr<function, vec4f>) {
    let d = normalize(center - uniform.uRevealEye.xyz);
    let k = clamp((dot(d, uniform.uRevealDir.xyz) - uniform.uRevealEye.w) / uniform.uRevealDir.w + 1.0, 0.0, 1.0);
    (*color).a = (*color).a * k;
}
`;
const GLSL = /* glsl */ `
uniform vec4 uRevealEye;
uniform vec4 uRevealDir;
void modifySplatCenter(inout vec3 center) {
}
void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {
}
void modifySplatColor(vec3 center, inout vec4 color) {
    vec3 d = normalize(center - uRevealEye.xyz);
    color.a *= clamp((dot(d, uRevealDir.xyz) - uRevealEye.w) / uRevealDir.w + 1.0, 0.0, 1.0);
}
`;

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export function createReveal(viewer) {
  const app = viewer.app;
  const splat = () => app.root.findComponents('gsplat')[0];
  let eye = [0, 0, 0], dir = [0, 0, 1];
  const set = (cosT, soft) => {
    const c = splat(); if (!c) return;
    c.setParameter('uRevealEye', [eye[0], eye[1], eye[2], cosT]);
    c.setParameter('uRevealDir', [dir[0], dir[1], dir[2], soft]);
    app.renderNextFrame = true;
  };
  const tween = (ms, f) => new Promise((done) => {
    const t0 = performance.now();
    const step = () => { const t = Math.min(1, (performance.now() - t0) / ms); f(ease(t)); if (t < 1) requestAnimationFrame(step); else done(); };
    requestAnimationFrame(step);
  });
  return {
    /** nothing shows (from this eye along this direction) until play() */
    hide(e, d) {
      const c = splat(); if (!c) return false;
      eye = e; const n = Math.hypot(...d); dir = d.map((x) => x / n);
      c.setWorkBufferModifier({ wgsl: WGSL, glsl: GLSL });
      c.workBufferUpdate = WORKBUFFER_UPDATE_ALWAYS;
      set(1.01, 0.01);
      return true;
    },
    /** cosFrame: cos of the photo's half diagonal; fadePhoto(k) 1 -> 0 hides the photo meanwhile; spread(t) 0 -> 1
     *  runs while the rest forms (the page steps back and widens the view there) */
    async play(cosFrame, fadePhoto, spread = () => {}) {
      await tween(1800, (t) => set(1 - (1 - cosFrame) * t, 0.04));                       // the photo's frame fills in
      await tween(2400, (t) => { fadePhoto(1 - t); set(cosFrame - 0.08 * t, 0.04 + 0.06 * t); });   // the photo gives way
      await tween(5500, (t) => { spread(t); set(cosFrame - 0.08 - (2.4 + cosFrame) * t, 0.1 + 0.3 * t); }); // the rest of the place forms around
      this.off();
    },
    /** back to normal drawing (and its cost) */
    off() {
      const c = splat(); if (!c) return;
      c.setWorkBufferModifier(null);
      c.workBufferUpdate = WORKBUFFER_UPDATE_AUTO;
      app.renderNextFrame = true;
    },
  };
}
