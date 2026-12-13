// The photos people brought, kept in this browser on this computer (IndexedDB): a demo, so a name instead of an
// account, nothing sent anywhere, and anyone can delete their own photo from the place's list.
// A record: { id, place, name, time, photoDate, photo: Blob, cut: Blob|null, person: {feet,h,w,face}|null,
//             panel: {eye,rot,at,tanV,aspect}, pose: {eye,target,focal}, score, points }
const $ = (id) => document.getElementById(id);
const DB = 'itf-album', STORE = 'photos';

let opening = null;
function db() {
  return opening ||= new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('place', 'place');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function run(mode, use) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(STORE, mode), req = use(t.objectStore(STORE));
    t.oncomplete = () => ok(req.result);
    t.onerror = () => no(t.error);
  });
}

export const savePhoto = (rec) => run('readwrite', (s) => s.put(rec));
export const deletePhoto = (id) => run('readwrite', (s) => s.delete(id));
/** a place's photos, oldest first */
export const photosOf = async (place) => (await run('readonly', (s) => s.index('place').getAll(place))).sort((a, b) => a.time - b.time);
/** the names used so far, most recent first (gone with their last photo) */
async function names() {
  const all = (await run('readonly', (s) => s.getAll())).sort((a, b) => b.time - a.time);
  return [...new Set(all.map((r) => r.name))];
}

/** "who are you?" before a photo comes in -> the name, or null when cancelled */
export async function askName() {
  const d = $('who'), input = $('whoName'), list = $('whoList'), sw = $('whoShow');
  const used = await names().catch(() => []);
  input.value = '';
  $('whoSwitch').hidden = !used.length;
  sw.checked = false; list.hidden = true;
  list.replaceChildren(...used.map((n) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn small'; b.textContent = n;
    b.onclick = () => { input.value = n; input.focus(); };
    return b;
  }));
  sw.onchange = () => { list.hidden = !sw.checked; };
  d.showModal(); input.focus();
  return new Promise((ok) => {
    const done = (v) => { d.close(); ok(v); };
    $('whoForm').onsubmit = (e) => { e.preventDefault(); const v = input.value.trim(); if (v) done(v); };
    $('whoCancel').onclick = () => done(null);
    d.oncancel = (e) => { e.preventDefault(); done(null); };
  });
}
