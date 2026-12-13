// From Previz geo.js: GPS of a photo / video read in the browser (only small parts of the file; nothing is uploaded).

const latin1 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 65536) s += String.fromCharCode.apply(null, u8.subarray(i, i + 65536)); return s; };
const slice = async (file, a, b) => new Uint8Array(await file.slice(Math.max(0, a), Math.min(file.size, b)).arrayBuffer());
const MAX_READ = 64 << 20;

/** Capture date / time from names like VID_20261110_133401_00_024.insv or IMG_20250101_120000.jpg */
function nameDate(name) {
  const m = /(20\d{2})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})(\d{2})/.exec(name || '');
  return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` } : {};
}

/** Insta360: [ ... records ... ][78-byte tail: ... trailer size at 38, version, 32-char id]; GPS fixes are 53 bytes:
 *  u64 time, 'A'|'V', f64 lat, 'N'|'S', f64 lon, 'E'|'W', f64 speed, f64 track, f64 altitude */
async function insta360(file) {
  if (file.size < 200) return null;
  const tail = await slice(file, file.size - 78, file.size);
  if (latin1(tail.subarray(46)) !== '8db42d694ccc418790edff439fe026bf') return null;
  const len = new DataView(tail.buffer).getUint32(38, true);
  if (!len || len > file.size) return null;
  const b = await slice(file, file.size - Math.min(len, 160 << 20), file.size);
  const dv = new DataView(b.buffer);
  const ok = (p) => p + 53 <= b.length && (b[p + 8] === 65 || b[p + 8] === 86) && (b[p + 17] === 78 || b[p + 17] === 83) && (b[p + 26] === 69 || b[p + 26] === 87);
  const pts = [];
  for (let p = 0; p + 106 <= b.length; p++) {
    if (!(ok(p) && ok(p + 53))) continue;
    for (let q = p; ok(q); q += 53) {
      if (b[q + 8] !== 65) continue;                                      // 'A' = valid fix
      const lat = dv.getFloat64(q + 9, true) * (b[q + 17] === 83 ? -1 : 1);
      const lon = dv.getFloat64(q + 18, true) * (b[q + 26] === 87 ? -1 : 1);
      const alt = dv.getFloat64(q + 43, true);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) pts.push([lat, lon, alt]);
    }
    break;
  }
  if (!pts.length) return { none: true };
  const mean = (k) => pts.reduce((s, x) => s + x[k], 0) / pts.length;
  // the walked path, thinned to ≤ 600 fixes (enough to draw it in the scene)
  const step = Math.max(1, Math.ceil(pts.length / 600));
  const track = pts.filter((_, i) => i % step === 0).map(([a, o]) => [+a.toFixed(7), +o.toFixed(7)]);
  return { lat: mean(0), lon: mean(1), alt: mean(2), points: pts.length, track, source: 'Insta360' };
}

/** MP4 / MOV: the moov box holds ISO 6709 location (©xyz or com.apple.quicktime.location.ISO6709) */
async function quicktime(file) {
  let pos = 0;
  for (let i = 0; i < 64 && pos + 8 <= file.size; i++) {
    const h = await slice(file, pos, pos + 16), dv = new DataView(h.buffer);
    let size = dv.getUint32(0); const type = latin1(h.subarray(4, 8));
    if (!/^[\x20-\x7e]{4}$/.test(type)) return null;
    if (size === 1) size = Number(dv.getBigUint64(8)); else if (size === 0) size = file.size - pos;
    if (size < 8) return null;
    if (type === 'moov') {
      const s = latin1(await slice(file, pos, pos + Math.min(size, MAX_READ)));
      const m = /([+-]\d{1,2}\.\d+)([+-]\d{1,3}\.\d+)([+-]\d+(?:\.\d+)?)?/.exec(s);
      const d = /(20\d{2}-\d{2}-\d{2})T(\d{2}:\d{2}):\d{2}/.exec(s);
      if (!m) return { none: true };
      return { lat: +m[1], lon: +m[2], alt: m[3] ? +m[3] : undefined, source: '영상', ...(d ? { date: d[1], time: d[2] } : {}) };
    }
    pos += size;
  }
  return null;
}

/** JPEG / HEIC / INSP / DNG: EXIF GPS IFD (+ DateTimeOriginal) */
async function exif(file) {
  const b = await slice(file, 0, Math.min(file.size, MAX_READ));
  let at = -1;
  for (let i = 0; i + 10 < b.length; i++) if (b[i] === 0x45 && b[i + 1] === 0x78 && b[i + 2] === 0x69 && b[i + 3] === 0x66 && b[i + 4] === 0 && b[i + 5] === 0) { at = i + 6; break; }
  // DNG / TIFF files are a TIFF themselves
  if (at < 0 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 42))) at = 0;
  if (at < 0) return null;
  const dv = new DataView(b.buffer, at), le = b[at] === 0x49;
  const u16 = (o) => dv.getUint16(o, le), u32 = (o) => dv.getUint32(o, le);
  const ifd = (o) => { const out = {}; const n = u16(o); for (let i = 0; i < n; i++) { const e = o + 2 + i * 12; out[u16(e)] = { type: u16(e + 2), count: u32(e + 4), at: e + 8 }; } return out; };
  const rat = (e, k) => { const o = u32(e.at) + k * 8; return u32(o) / (u32(o + 4) || 1); };
  const ascii = (e) => { const o = e.count > 4 ? u32(e.at) : e.at; return latin1(new Uint8Array(dv.buffer, dv.byteOffset + o, Math.max(0, e.count - 1))); };
  try {
    const i0 = ifd(u32(4));
    let date, focal35;
    if (i0[0x8769]) { const ex = ifd(u32(i0[0x8769].at)); if (ex[0xa405]) focal35 = u16(ex[0xa405].at) || undefined; if (ex[0x9003]) { const m = /(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(ascii(ex[0x9003])); if (m) date = { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` }; } }
    if (!i0[0x8825]) return { none: true, focal35, ...date };
    const g = ifd(u32(i0[0x8825].at));
    if (!g[2] || !g[4]) return { none: true, focal35, ...date };
    const dms = (e) => rat(e, 0) + rat(e, 1) / 60 + rat(e, 2) / 3600;
    const lat = dms(g[2]) * (g[1] && ascii(g[1]).startsWith('S') ? -1 : 1);
    const lon = dms(g[4]) * (g[3] && ascii(g[3]).startsWith('W') ? -1 : 1);
    const alt = g[6] ? rat(g[6], 0) * (g[5] && (g[5].count <= 4 ? dv.getUint8(g[5].at) : 0) === 1 ? -1 : 1) : undefined;
    const dir = g[0x11] ? rat(g[0x11], 0) : undefined;            // GPSImgDirection: where the camera looked, deg from north
    return { lat, lon, alt, dir: Number.isFinite(dir) ? dir : undefined, focal35, source: '사진', ...date };
  } catch (e) { return null; }
}

/** -> { lat, lon, alt?, points?, track? [[lat, lon]…], dir?, focal35?, source, date?, time? }; throws with a readable message when there is no GPS */
export async function readGps(file) {
  const fromName = nameDate(file.name);
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const order = ['jpg', 'jpeg', 'heic', 'heif', 'insp', 'dng', 'tif', 'tiff', 'png', 'webp'].includes(ext) ? [exif, insta360, quicktime] : [insta360, quicktime, exif];
  let sawFile = false, dateOnly = null;
  for (const fn of order) {
    const r = await fn(file);
    if (!r) continue;
    sawFile = true;
    if (r.none) { if (r.date) dateOnly = r; continue; }
    return { ...fromName, ...r, date: r.date || fromName.date, time: r.time || fromName.time };
  }
  const why = sawFile ? '이 파일에는 GPS 기록이 없습니다 (촬영할 때 휴대폰 위치 연결이 꺼져 있었을 수 있습니다)' : 'GPS를 읽을 수 없는 파일입니다';
  const err = new Error(why); err.date = (dateOnly && dateOnly.date) || fromName.date; err.time = (dateOnly && dateOnly.time) || fromName.time;
  throw err;
}

/** "37.5447, 127.0385" or "37.5447 127.0385" or "37°32'41"N 127°02'19"E" -> { lat, lon } | null */
export function parseLatLon(text) {
  const s = String(text || '').trim();
  const dms = [...s.matchAll(/(\d+(?:\.\d+)?)\s*°\s*(?:(\d+(?:\.\d+)?)\s*['′]\s*)?(?:(\d+(?:\.\d+)?)\s*["″]\s*)?([NSEW])/gi)];
  if (dms.length === 2) {
    const v = dms.map((m) => (+m[1] + (+m[2] || 0) / 60 + (+m[3] || 0) / 3600) * (/[SW]/i.test(m[4]) ? -1 : 1));
    const [a, b] = /[NS]/i.test(dms[0][4]) ? v : [v[1], v[0]];
    return { lat: a, lon: b };
  }
  const m = /(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/.exec(s);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}


/** a photo's GPS, compass direction, 35 mm focal length and date, as far as it has them -> { gps: {lat, lon} | null, dir?, focal35?, date? } */
export async function photoInfo(file) {
  try {
    const g = await readGps(file);
    return { gps: { lat: g.lat, lon: g.lon }, dir: g.dir, focal35: g.focal35, date: g.date };
  } catch (e) {
    const x = await exif(file).catch(() => null);
    return { gps: null, focal35: x?.focal35, date: x?.date || e.date };
  }
}
