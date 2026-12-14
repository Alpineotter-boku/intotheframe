# Into the Frame — notes for working on this repo

"Into the Frame: 3DGS 공간에 사진 속 기억을 되살리는 몰입형 체험". HCI Korea demo: landmarks (광화문·경복궁·남산·한강 …)
recorded as 3DGS; a visitor uploads a photo taken there, lines the 3D view up with it, and the people in the photo are cut
out and stood in the scene where they were. Talk to the owner in Korean; keep UI text Korean.

- **Anonymous review**: no real name, homepage, Previz link or personal contact on any page of the demo.
  (The Worker host `*.filmbybok.workers.dev` shows in network requests; a custom domain would hide it.)
- Separate from Previz (own repo, Pages, Worker, buckets). Don't modify the Previz repo or original PLY files.
- Plain static site, no build. GitHub Pages: repo `Alpineotter-boku/intotheframe` (public), `main` root → https://alpineotter-boku.github.io/intotheframe/
  Push only when the owner asks.
- `index.html` has `noindex, nofollow`; remove when the owner wants it public.
- Bump `?v=` on style.css / app.js in index.html (and phone.html) when they change (cache). Other modules have no
  version: Pages caches them up to 10 min.

## Screens (index.html, one page)

1. First screen (`./`), light and quiet (Apple-like, #f5f5f7, blue pill button): "Into the Frame" / "한 장의 사진, 그 너머로."
   and intro.js: a photo in a white print frame, one of the places recorded so far (assets/places/*, SLIDES with a crop
   each), changing every 6.5 s or with the arrows / dots / ← →, its name under it. Beyond the frame the place goes on as
   soft gaussians from the wider picture, in grey; around the pointer they gather in and take the picture's own colours
   (grey + colour layers of the same gaussians, a soft disc mask); they gather outward each time, drift with the pointer. It never
   says what the demo does: people find out with their own photo. Bottom: 사진 올리기. No logos or school names anywhere public (the review may be anonymous);
   Bottom right: "어떻게 작동하나요? ›" -> about.html (explainer for first-timers: "추억의 사진, 그 속으로 들어가기.", the whole journey in four pictures, 3DGS, the four steps, finding the spot,
   models used, where photos go; inline SVG figures, no names). 장소 고르기 (the space without a photo) only after the ⋯ toggle next to it — the photo comes first.
   Dialogs (.dlg: name, photo in, photo ok, admin) are light sheets in the same tone.
2. 장소 고르기 (`?view=places`): the list from the Worker. 관리자 (password) → PLY 올리기 (converted in this browser,
   then sent), 이름 (name + 주소·설명), 원본 영상 GPS, 위치 (GPS) and 지우기 per place.
3. Scene (`?s=<id>`): viewer, 사진 올리기, alignment panel (only when the automatic fit is not available or fails), 사진 시점으로 (back to the photo's eye and its own lens), 사진 보기 (toggle: the whole photo as a panel in the space — across the photo's view at the person's distance, exact from the photo's eye; off = the person card only; billboard.js setPhoto); admin: "이 화면을 썸네일·시작 시점으로" (captureFrame 960×540 -> PUT thumb.jpg, and PATCH view = where the place opens).

Photo first: 사진 올리기 → photo dialog (this computer: file / drag and drop; phone: QR → phone.html) → the photo's GPS
picks the nearest place within 3 km (NEAR_KM in app.js) → scene opens with the photo ready to align. No GPS / nothing near:
the list (sorted by distance when there is GPS), then the scene. Place first: the scene, then 사진 올리기 there.
Screens switch inside the page so a waiting photo survives; a second scene reloads the page (one viewer per page).

Phone photos: Android's photo picker strips GPS; iPhone keeps it only with 옵션 → 위치 on. phone.js reads GPS on the phone
(before shrinking to ≤2048 px JPEG, which drops EXIF) and sends it as ?lat&lon. HEIC from a desktop file may not decode in
Chrome (message asks for JPEG).

## How it fits together

| File | What it does |
|---|---|
| index.html · style.css | the three screens + dialogs (photo in, admin, new place) |
| app.js | screens / routing, photo-first logic, viewer setup (from Previz viewer.js: createViewer, no gaming controls / pointer lock, picker, level), alignment, confirm → cut out → floor → billboard, "사진 시점으로" |
| config.js | host names (Worker API, R2 public URL), admin key in sessionStorage, `call()` |
| places.js | place list, admin login, PLY → convert (vendor/st/convert-lod.js in a Web Worker, as Previz library.js) → upload 4 at a time → thumb → complete |
| photoin.js | photo dialog: file / drop (GPS via gps.js) or QR (qrcode-generator from CDN) + polling the relay every 1.5 s |
| phone.html · phone.js | phone page from the QR (`?r=<code>`): pick, read GPS, shrink, PUT to the relay |
| intro.js | first screen canvas |
| geoalign.js | GPS <-> scene (Previz conventions: north heading, metres per unit, anchor), photoPose; asserts at load |
| gpsfit.js | GPS 맞추기 panel (admin) |
| autoalign.js | 자동 위치 정합 (browser side): reference views, locate (see below) |
| locator/server.py | 자동 위치 정합 server, runs on the demo laptop's GPU (see below); data in locator/data/, **gitignored** |
| gps.js | readGps / parseLatLon, copied from Previz geo.js (Insta360, phone video, EXIF) |
| billboard.js | cut-out cards in PlayCanvas (from Previz people3d.js): alpha test, writes depth, stays turned toward where the photo was taken, dark grey silhouette with a light outline on the back |
| segment.js | people segmentation in the browser: MediaPipe tasks-vision 0.10.14 selfie_multiclass_256x256 + pose_landmarker_full (feet), CPU; runtime and both models in vendor/mp (43 MB) so it works offline |
| worker/ | Cloudflare Worker `intotheframe-api` (see below) |
| vendor/pc, vendor/st | PlayCanvas + supersplat-viewer, and the PLY converter, copied from Previz vendor/ (rebuild there with tools/build.mjs) |
| scenes/<id>/ | local copies of converted scenes, **gitignored** |

## Backend (Cloudflare, separate from Previz)

- Worker `intotheframe-api` → https://intotheframe-api.filmbybok.workers.dev. Code: worker/worker.js, deploy from worker/:
  `npx wrangler deploy` (`npx wrangler login` once per computer). API list at the top of worker.js.
- Secret `ADMIN_KEY` (the admin password): set by the owner with `npx wrangler secret put ADMIN_KEY`; never written in the repo.
- Bucket `intotheframe-scenes` (binding BUCKET), public dev URL https://pub-86752644e08c4be5b4d86ca6102dd995.r2.dev:
  `places.json` (the list, written only by the Worker), `<id>/lod-meta.json`, `<id>/<level>_<n>/…`, `<id>/thumb.jpg`.
  CORS: GET/HEAD from https://alpineotter-boku.github.io and http://localhost:8096 (another local port needs
  `npx wrangler r2 bucket cors set intotheframe-scenes --file cors.json`). r2.dev is rate-limited ("for development");
  attach a custom domain if the demo needs more.
- Bucket `intotheframe-relay` (binding RELAY, private): `photo/<code>` from phones. Taken = deleted; the Worker sweeps ones
  older than 10 min on each upload; a lifecycle rule deletes anything left after 1 day.
- Place ids: new ones `YYYYMMDD-xxxxxx`; the first scene is `gangnam` (uploaded by hand before the Worker existed).

## GPS (where a photo was taken -> the camera starts there)

1. Place GPS (admin): 장소 목록 → 원본 영상 GPS (or in the new-place dialog): gps.js readGps on the capture video.
   geo = mean of the fixes; an Insta360 path (≤600 fixes) goes to R2 `<id>/track.json`, place.track = true.
   New GPS clears align.
2. GPS 맞추기 (admin, in the scene; gpsfit.js): the path is drawn on a 2D canvas over the scene (yellow), the reference
   point (white cross) and north (red, 10 m). 방향 / 크기 sliders, 기준점 찍기 (click the floor; the click is kept from the
   viewer), 위에서 보기 (top view over the cross). Saved as place.align { north, scale (m per unit), anchor [x, z] }.
   A PLY has no north or metric scale, so this step can't be skipped.
3. Photo: gps.js photoInfo -> { gps, dir (EXIF GPSImgDirection), focal35 (EXIF FocalLengthIn35mmFilm) }; the phone
   page sends them as ?lat&lon&dir&focal. If the place has align, geoalign.js photoPose puts the camera at the photo's
   GPS, 1.5 m above the floor, looking along dir (or the start view's direction without dir); 화각 = focal35. Then the
   usual manual fine-tuning. Expect metres of GPS error in a city.

## 자동 위치 정합 (photo -> camera pose, no hand work)
Start the server: double-click `정합서버_켜기.bat` (conda env itf, keeps a window open; closing it stops the server; says so if
port 8765 is already taken by a running one).

Runs only where the local server is running (the demo laptop, RTX 5080): conda env `itf` (Python 3.11, torch cu128,
LightGlue, OpenCV, FastAPI). Start: `C:\Users\iwant\anaconda3\envs\itf\python.exe locator/server.py` -> http://localhost:8765.
The page asks /health; without it everything falls back to GPS / by hand.
Other computers: the bat also starts locator/tunnel.py (minimized window): a Cloudflare quick tunnel
(locator/bin/cloudflared.exe, gitignored) whose address changes each start and is written to R2 server.json
({url}, via npx wrangler r2 object put). serverInfo tries localhost, then that address. Through the tunnel (header
cf-connecting-ip) the server takes only GET, /locate and /pnp; building or deleting an index is laptop-only (403).

1. 자동 정합 준비 (admin button in the scene, once per place, ~3 min, keep the window in view): autoalign.js buildViews puts
   the camera on a grid over the splat box at standing height, 8 directions, 70° hfov, 640x480; skips views into walls /
   nothing (5 picks); sends JPEG + pose (eye, right, up, fwd) to the server, which indexes them (DINOv2 ViT-S/14 global
   descriptors). FutureLab: 300 views.
2. Photo: after "이 사진이 맞나요?" -> /locate: top 5 views by DINOv2, SuperPoint + LightGlue matches, MAGSAC fundamental
   filter, best 3 views back with pixel pairs. The page renders each view's pose with that view's own projection
   (4:3, aspect manual) and picks every matched pixel -> 3D point. /pnp: OpenCV SQPnP + RANSAC + LM; focal from EXIF
   focal35, else tries 14–85 mm and keeps the most inliers. Then flyTo + 화각; the person confirms or fine-tunes.
   ~5 s per photo.
   Then-and-now panel (#facts, top right): photo day (EXIF DateTimeOriginal; from phones via relay ?date= / X-Date),
   place day (`shot` in places.json, set from the capture video's date by "원본 영상 GPS"), the gap, and
   "위치 정합 정확도 N%" = (1 − mean miss / 1 % of the photo diagonal) × min(1, inliers / 150). IMG_9927: 3.4 px, 235 pts -> 86%.
   (Agreeing-point share was tried first: 54% for a near-perfect fit, because wrong candidate views add points.)
Gotchas (found the hard way): the camera pose must be forced in 'update' AND 'prerender' (splats to draw are chosen
in update; the photo lens there narrows the view); captureFrame puts the viewer's camera back, so view axes are
computed from the pose, not read from the entity; the picker keeps its own aspect, so picks use the view's projection;
modules are cached per ?v=, use a fresh number.

## The place forms from the photo (photo first)

A photo with the automatic fit available (locator server up, place has reference views): the view stays covered
(`body.forming`: black `#cover` under the photo, a scan line `#scan` over it, progress in `#msg`) while autoLocate runs and
standPerson() cuts out and stands the person — no overlay check, no 확정 click. Then reveal.js: the engine's
work-buffer modifier (GSplatComponent#setWorkBufferModifier, WORKBUFFER_UPDATE_ALWAYS; ~28 fps on 5 M splats) fades
each splat by the angle from the photo's eye/direction: the cone opens to the photo's frame under the photo (1.8 s),
the photo fades (2.4 s), then everything around forms while the camera steps back 0.9 and the lens widens to 0.65×
(5.5 s); then the modifier is removed. #cover sits above the whole scene UI (z 12), so nothing of the viewer flashes;
during the reveal body.revealing hides the viewer's controls (.sse-ui) and the bar. No server / place without reference views / no match: visitors get #halt on the cover (a note to ask the staff + 처음으로),
never the by-hand screen; only the admin (adminKey) falls back to the old way (GPS, half-clear photo + align panel).
Not this: the viewer's own stochastic projector (vendor/pc/viewer.js projectorWGSL) only draws in performance mode,
and engine material chunks (scene.gsplat.material gsplatModifyVS) don't reach the work buffer.

## How alignment works

- The photo is fitted (contain) and centred over the canvas, so the lens axis stays at the centre (no projection offset).
- 화각 slider = 35 mm-equivalent focal length of the photo; the camera's vertical fov is set each frame after the viewer's
  update so the photo rectangle covers that field of view: tan(vfov/2) = canvasH / photoDiag(px) · 21.635 / f.
- Confirm: pose = current camera. Feet = where MediaPipe pose landmarker (segment.js feetOf) puts the heels/toes, also when
  a desk or chair hides them (never above the cut-out's bottom). Floor there: the pick if it is floor (within 0.35 of
  scene.ground), else the median height of floor picks around it (captures are not level: FutureLab's floor varies
  ~0.5 units), else scene.ground. The card stands in the vertical plane through the feet, facing the camera; the cut-out
  goes where the photo's rays meet that plane, so hidden legs lift its bottom off the floor and the size is exact.
- All people in a photo become one card (one bounding box).

## Where things stand (2026-12-13, GPS added the same day)

Done, checked in the browser (local): first screen, place list from the Worker, photo dialog with QR, phone page → relay →
screen (no GPS → list → scene → alignment), PLY conversion in the browser (upload refused without the key, as it should be),
alignment / cut-out / billboard (2026-12-10). Worker relay checked with curl (put, take, deleted after taking).

Checked for GPS (local, with a place given geo / align only in the page and a made-up path): EXIF GPS / direction /
35 mm focal read from a test JPEG, the camera goes to the computed pose and direction, 화각 set, GPS 맞추기 drawing,
sliders, top view, 기준점 찍기. Not checked: saving align / track (needs ADMIN_KEY), a real Insta360 track.

Not checked: PLY upload with the real admin key (owner sets ADMIN_KEY first), GPS auto-pick with a real geotagged photo
(no place has GPS yet: set 강남's with 위치), QR from a real phone on the live site.

Open:
- Landmark scenes (광화문 Gate.ply / Square PLY exist, 2.4 GB each) not added yet; Gangnam is the placeholder.
- Segmentation is a selfie model at 256×256: small full-body people may get rough edges; consider a bigger model.
- Ideas: read EXIF FocalLengthIn35mmFilm for the default 화각; per-person selection; fixed (non-turning) card option;
  automatic alignment (feature matching) as a later experiment; sharing a memory.

## Offline demo (no internet)
- `오프라인_준비.bat` (with internet; again after a place changes) runs locator/offline.py: the Worker's list ->
  scenes/places.json and every ready place's R2 files -> scenes/<id>/ (same paths; only changed files fetched). Not in git.
- `오프라인_데모_켜기.bat`: alignment server window + `http.server 8096` (minimized) + opens http://localhost:8096/.
- config.js: on localhost with scenes/places.json present, scenes/thumbs of those places load from scenes/, and the list
  falls back to it when the Worker can't be reached. Still online-only: phone QR relay, admin edits, GPS 맞추기,
  fonts (fall back to system fonts).

## People and their photos (album.js, no accounts)
- 사진 올리기 (home and scene) asks a name first (#who); a switch under it lists names used before (from the saved photos,
  so a name goes with its last photo).
- Each placed photo is kept in this browser's IndexedDB `itf-album` (not sent anywhere; per origin, so localhost and
  Pages keep separate albums): photo, cut-out PNG, person card + photo panel placement, pose, score.
- 화각 (#lens, bottom left, always in the scene): the view's 35 mm-equivalent focal length + horizontal angle, 14–200 mm;
  the lens is on from the start, beginning at the viewer's own fov (photo.focal; the photo's lens when there is one).
- Scene: "사진 목록 N" opens #album (oldest first): 장소만 / 사진 하나 / 모두 함께 (view.mode), 사진 보기 = whole photos
  (view.whole); clicking a photo shows it alone from where it was taken; 사진 삭제 (confirm) removes it for good.
- 사진 위치 수정 (#fixBtn → #adjust): moves / turns / sizes the photo (its card and panel, one group in billboard.js at
  the feet, else the panel's centre) with the engine's gizmos (TranslateGizmo / RotateGizmo / ScaleGizmo uniform; red X,
  green Y, blue Z) or the same numbers; 저장 keeps record.adjust {pos, rot (deg), scale}, applied on load; 취소 restores.
  A press on an arrow is caught in capture on #viewer and handed to the gizmo only (else the camera moves too).
- billboard.js: everything is keyed by photo id; show(keys|null, whole), remove(key).
