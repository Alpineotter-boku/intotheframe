# Into the Frame — notes for working on this repo

"Into the Frame: 3DGS 공간에 사진 속 기억을 되살리는 몰입형 체험". HCI Korea demo: landmarks (광화문·경복궁·남산·한강 …)
recorded as 3DGS; a visitor uploads a photo taken there, lines the 3D view up with it, and the people in the photo are cut
out and stood in the scene where they were. Talk to the owner in Korean; keep UI text Korean.

- **Anonymous review**: no real name, homepage, Previz link or personal contact on any page of the demo.
- Separate from Previz (own repo / Pages / backend if one is ever needed). Don't modify the Previz repo or original PLY files.
- Plain static site, no build. GitHub Pages: repo `Alpineotter-boku/intotheframe` (public), `main` root → https://alpineotter-boku.github.io/intotheframe/
  Push only when the owner asks.
- `index.html` has `noindex, nofollow`; remove when the owner wants it public.
- Bump `?v=` on style.css / app.js in index.html when they change (cache).

## How it fits together

| File | What it does |
|---|---|
| index.html · style.css | place list (`?` no params) or scene (`?s=<id>`): viewer, photo overlay, alignment panel |
| app.js | viewer setup (copied from Previz viewer.js: createViewer, no gaming controls / pointer lock, picker, level), photo upload (shrunk to ≤2048 px, local only), manual alignment, confirm → cut out → floor → billboard, "사진 시점으로" |
| billboard.js | cut-out cards in PlayCanvas (from Previz people3d.js): alpha test, writes depth, turns to the camera about the vertical |
| segment.js | people segmentation in the browser: MediaPipe tasks-vision 0.10.14 selfie_multiclass_256x256 (CDN, CPU) |
| scenes/index.json | the places: id, name, place, file (lod-meta.json), thumb, view {eye, target}, ground (y of the floor plane), level (Previz ground.level or null) |
| scenes/<id>/ | local copy of a converted scene, **gitignored**. The site reads scenes from R2 (below) |
| vendor/pc | PlayCanvas + supersplat-viewer, copied from Previz vendor/pc (rebuild there with tools/build.mjs) |

## How alignment works

- The photo is fitted (contain) and centred over the canvas, so the lens axis stays at the centre (no projection offset).
- 화각 slider = 35 mm-equivalent focal length of the photo; the camera's vertical fov is set each frame after the viewer's
  update so the photo rectangle covers that field of view: tan(vfov/2) = canvasH / photoDiag(px) · 21.635 / f.
- Confirm: pose = current camera. Feet = bottom middle of the people's bounding box → `viewer.picker.pickSurface`; if no hit
  below the eye, ray onto the plane y = scene.ground. Height = box height / photo height · 2 · depth · tan(photo vfov/2).
- All people in a photo become one card (one bounding box).

## Scene files: Cloudflare R2 (separate from Previz)

- Bucket `intotheframe-scenes`, public dev URL https://pub-86752644e08c4be5b4d86ca6102dd995.r2.dev (no Worker).
  Keys: `<scene id>/lod-meta.json`, `<scene id>/<level>_<n>/…`, `<scene id>/thumb.jpg`.
- CORS: GET/HEAD from https://alpineotter-boku.github.io and http://localhost:8096 (local test port). Another local port
  needs a CORS change: `npx wrangler r2 bucket cors set intotheframe-scenes --file cors.json`.
- r2.dev is rate-limited ("for development"); attach a custom domain to the bucket if the demo needs more.
- Upload with wrangler (`npx wrangler login` once per computer), one `r2 object put <bucket>/<key> --file … --remote` per file.

## Adding a place

1. Convert the PLY with Previz (local `python server.py` → upload; the browser converter writes `library/<id>/scene/`).
2. Copy `library/<id>/scene/*` to `scenes/<name>/` and `thumb.jpg` next to it; take `view` and `view.ground` from its meta.json,
   `ground.level` if set.
3. Upload `scenes/<name>/` to R2 under `<name>/`.
4. Add an entry to `scenes/index.json` with the R2 URLs.

## Where things stand (2026-12-10)

Done (checked in the browser with a test photo made from the scene + a sample person): place list (1 scene:
Gangnam), upload, overlay with opacity + focal sliders, confirm, cut-out, billboard on the floor, back to the photo view.

Open:
- Landmark scenes (광화문 Gate.ply / Square PLY exist, 2.4 GB each) not converted yet; Gangnam is the placeholder.
- Segmentation is a selfie model at 256×256: small full-body people may get rough edges; consider a bigger model.
- Ideas: read EXIF FocalLengthIn35mmFilm for the default 화각; per-person selection; fixed (non-turning) card option;
  automatic alignment (feature matching) as a later experiment; sharing a memory (needs a backend).
