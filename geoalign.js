// GPS <-> scene, for a place with geo {lat, lon} and align {north, scale, anchor [x, z]} (conventions as in Previz:
// world up +Y; north in the scene = heading `north` (deg): north = (sin θ, 0, −cos θ), east = (cos θ, 0, sin θ);
// scale = metres per scene unit; anchor = the scene point under geo).

const R = 6371008.8, RAD = Math.PI / 180;

/** metres east / north of ref */
export function enu(lat, lon, ref) {
  return [(lon - ref.lon) * RAD * R * Math.cos(ref.lat * RAD), (lat - ref.lat) * RAD * R];
}
/** GPS -> scene [x, z] */
export function gpsToScene(lat, lon, place) {
  const [e, n] = enu(lat, lon, place.geo), { north, scale, anchor } = place.align, t = north * RAD;
  return [anchor[0] + (e * Math.cos(t) + n * Math.sin(t)) / scale, anchor[1] + (e * Math.sin(t) - n * Math.cos(t)) / scale];
}
/** compass heading (deg from north, clockwise) -> scene direction [dx, dz] */
export function headingToScene(h, place) {
  const t = place.align.north * RAD, a = h * RAD, e = Math.sin(a), n = Math.cos(a);
  return [e * Math.cos(t) + n * Math.sin(t), e * Math.sin(t) - n * Math.cos(t)];
}
/** floor height and a person's eye height above it, in scene units */
export const floorY = (place) => (Number.isFinite(place.ground) ? place.ground : (place.view?.eye?.[1] ?? 1.5) - 1.5 / (place.align?.scale || 1));

/** Where a photo with gps {lat, lon} (and maybe dir) was taken, as a camera pose in the scene, or null without align.
 *  Without a direction: looking the way the place's start view looks. */
export function photoPose(place, gps, dir) {
  if (!place.align || !place.geo || !gps) return null;
  const [x, z] = gpsToScene(gps.lat, gps.lon, place);
  const y = floorY(place) + 1.5 / place.align.scale;          // phone held at about 1.5 m
  let d;
  if (Number.isFinite(dir)) d = headingToScene(dir, place);
  else {
    const v = place.view;
    d = v ? [v.target[0] - v.eye[0], v.target[2] - v.eye[2]] : [0, -1];
  }
  const l = Math.hypot(d[0], d[1]) || 1;
  return { eye: [x, y, z], target: [x + (d[0] / l) * 5, y, z + (d[1] / l) * 5] };
}

// self-check: 10 m north with north = 0 is −z; east is +x; scale 2 halves distances
{
  const p = { geo: { lat: 37.5, lon: 127 }, align: { north: 0, scale: 2, anchor: [1, 1] } };
  const [x, z] = gpsToScene(37.5 + 10 / (R * RAD), 127, p);
  console.assert(Math.abs(x - 1) < 1e-6 && Math.abs(z - (1 - 5)) < 1e-6, 'gpsToScene north');
  const [dx, dz] = headingToScene(90, p);
  console.assert(Math.abs(dx - 1) < 1e-9 && Math.abs(dz) < 1e-9, 'headingToScene east');
}
