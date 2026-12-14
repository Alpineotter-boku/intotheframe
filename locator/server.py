"""Into the Frame — 자동 위치 정합 서버 (데모 노트북, GPU).

The browser renders reference views ("기준 장면") of a place from the 3DGS scene and sends them here once.
For a visitor's photo: find the most similar reference views (DINOv2), match points (SuperPoint + LightGlue),
send the matched points back. The browser looks up each point's 3D position in the scene (its picker) and
sends 3D–2D pairs to /pnp, which solves the photo's camera (OpenCV PnP + RANSAC).

Run:  conda activate itf ;  python locator/server.py      (http://localhost:8765)
Data: locator/data/<place id>/  kf_0000.jpg … + views.json (poses) + index.pt (descriptors). Not in git.
"""
import io, json, math, re, threading
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from lightglue import LightGlue, SuperPoint
from lightglue.utils import rbd
from PIL import Image, ImageOps

DATA = Path(__file__).parent / 'data'
DEV = 'cuda' if torch.cuda.is_available() else 'cpu'
MAX_SIDE = 1024          # matching resolution
TOP_K = 5                # reference views matched per photo
RETURN = 3               # reference views whose points go back to the browser
DIAG35 = math.hypot(36, 24)

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=['*'], allow_methods=['*'], allow_headers=['*'])


@app.middleware('http')
async def private_network(request: Request, call_next):
    # through the tunnel (others' computers) only reading and locating; building or deleting an index stays on this laptop
    if 'cf-connecting-ip' in request.headers and request.method not in ('GET', 'OPTIONS') \
            and not (request.url.path.endswith('/locate') or request.url.path == '/pnp'):
        return JSONResponse({'detail': 'only on the demo laptop'}, status_code=403)
    # Chrome asks before a public https page (GitHub Pages) may call localhost
    resp = await call_next(request)
    resp.headers['Access-Control-Allow-Private-Network'] = 'true'
    return resp


lock = threading.Lock()   # one GPU job at a time
_models = {}


def models():
    if not _models:
        _models['sp'] = SuperPoint(max_num_keypoints=2048).eval().to(DEV)
        _models['lg'] = LightGlue(features='superpoint').eval().to(DEV)
        _models['dino'] = torch.hub.load('facebookresearch/dinov2', 'dinov2_vits14').eval().to(DEV)
    return _models


def place_dir(pid):
    if not re.fullmatch(r'[\w-]{1,64}', pid):
        raise HTTPException(400, 'bad place id')
    return DATA / pid


def load_rgb(data: bytes):
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert('RGB')
    return img


def to_tensor(img, max_side=MAX_SIDE):
    k = min(1.0, max_side / max(img.size))
    if k < 1:
        img = img.resize((round(img.width * k), round(img.height * k)), Image.BILINEAR)
    t = torch.from_numpy(np.asarray(img)).permute(2, 0, 1).float().div(255)
    return t.to(DEV), k


@torch.no_grad()
def global_desc(img):
    t, _ = to_tensor(img, 448)
    h, w = (t.shape[1] // 14) * 14, (t.shape[2] // 14) * 14
    t = F.interpolate(t[None], size=(h, w), mode='bilinear', align_corners=False)
    mean = torch.tensor([0.485, 0.456, 0.406], device=DEV)[:, None, None]
    std = torch.tensor([0.229, 0.224, 0.225], device=DEV)[:, None, None]
    out = models()['dino'].forward_features((t - mean) / std)
    d = torch.cat([out['x_norm_clstoken'][0], out['x_norm_patchtokens'][0].mean(0)])
    return F.normalize(d, dim=0).cpu()


@torch.no_grad()
def local_feats(img):
    t, k = to_tensor(img)
    f = models()['sp'].extract(t)
    return f, k


@app.get('/health')
def health():
    return {'ok': True, 'device': DEV, 'gpu': torch.cuda.get_device_name(0) if DEV == 'cuda' else None,
            'places': sorted(p.name for p in DATA.glob('*') if (p / 'index.pt').exists())}


@app.get('/places/{pid}')
def place_info(pid: str):
    d = place_dir(pid)
    views = json.loads((d / 'views.json').read_text()) if (d / 'views.json').exists() else []
    return {'views': len(views), 'indexed': (d / 'index.pt').exists()}


@app.delete('/places/{pid}')
def reset(pid: str):
    d = place_dir(pid)
    for f in d.glob('*'):
        f.unlink()
    return {'ok': True}


@app.post('/places/{pid}/views')
async def add_view(pid: str, request: Request):
    """body: JPEG; header X-View: JSON {eye, right, up, fwd, hfov} (world, the viewer's frame)"""
    d = place_dir(pid); d.mkdir(parents=True, exist_ok=True)
    pose = json.loads(request.headers['x-view'])
    data = await request.body()
    load_rgb(data)  # rejects a broken image here, not at index time
    vf = d / 'views.json'
    views = json.loads(vf.read_text()) if vf.exists() else []
    name = f'kf_{len(views):04d}.jpg'
    (d / name).write_bytes(data)
    views.append({'file': name, **pose})
    vf.write_text(json.dumps(views))
    (d / 'index.pt').unlink(missing_ok=True)
    return {'n': len(views)}


@app.post('/places/{pid}/index')
def build_index(pid: str):
    d = place_dir(pid)
    views = json.loads((d / 'views.json').read_text())
    with lock:
        descs = torch.stack([global_desc(load_rgb((d / v['file']).read_bytes())) for v in views])
        torch.save({'desc': descs}, d / 'index.pt')
    return {'views': len(views)}


@app.post('/places/{pid}/locate')
async def locate(pid: str, request: Request):
    """body: the photo (JPEG, as shown in the browser). Returns the best reference views and matched points."""
    d = place_dir(pid)
    if not (d / 'index.pt').exists():
        raise HTTPException(404, 'no reference views for this place')
    views = json.loads((d / 'views.json').read_text())
    photo = load_rgb(await request.body())
    with lock:
        desc = torch.load(d / 'index.pt')['desc']
        q = global_desc(photo)
        order = torch.argsort(desc @ q, descending=True)[:TOP_K].tolist()
        fq, kq = local_feats(photo)
        cands = []
        for i in order:
            ref = load_rgb((d / views[i]['file']).read_bytes())
            fr, kr = local_feats(ref)
            m = rbd(models()['lg']({'image0': fr, 'image1': fq}))['matches']
            a = rbd(fr)['keypoints'][m[:, 0]].cpu().numpy() / kr
            b = rbd(fq)['keypoints'][m[:, 1]].cpu().numpy() / kq
            if len(a) >= 8:   # keep only pairs consistent with one 3D scene
                _, inl = cv2.findFundamentalMat(a, b, cv2.USAC_MAGSAC, 2.0, 0.999)
                if inl is not None:
                    a, b = a[inl.ravel() > 0], b[inl.ravel() > 0]
            cands.append({'i': i, 'view': views[i], 'w': ref.width, 'h': ref.height,
                          'pairs': np.hstack([a, b]).round(1).tolist()})
    cands.sort(key=lambda c: -len(c['pairs']))
    return {'w': photo.width, 'h': photo.height, 'cands': cands[:RETURN]}


def solve(p3, p2, w, h, f):
    K = np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]], float)
    ok, rv, tv, inl = cv2.solvePnPRansac(p3, p2, K, None, iterationsCount=2000, reprojectionError=max(4.0, w / 200),
                                         confidence=0.999, flags=cv2.SOLVEPNP_SQPNP)
    if not ok or inl is None or len(inl) < 6:
        return None
    inl = inl.ravel()
    rv, tv = cv2.solvePnPRefineLM(p3[inl], p2[inl], K, None, rv, tv)
    proj, _ = cv2.projectPoints(p3[inl], rv, tv, K, None)
    err = float(np.median(np.linalg.norm(proj.reshape(-1, 2) - p2[inl], axis=1)))
    return {'rv': rv, 'tv': tv, 'inl': len(inl), 'err': err, 'f': f}


@app.post('/pnp')
async def pnp(request: Request):
    """{pts3d: [[x,y,z]…], pts2d: [[u,v]…] (photo pixels), w, h, focal35?} -> the photo's camera in the viewer's frame"""
    body = await request.json()
    p3 = np.asarray(body['pts3d'], float); p2 = np.asarray(body['pts2d'], float)
    w, h = body['w'], body['h']
    if len(p3) < 6 or len(p3) != len(p2):
        raise HTTPException(400, 'not enough points')
    diag = math.hypot(w, h)
    f35 = body.get('focal35')
    # unknown lens: try a range of focal lengths, keep the one most points agree with
    tries = [f35] if f35 else [14, 16, 18, 20, 22, 24, 26, 28, 32, 35, 40, 50, 65, 85]
    best = None
    for mm in tries:
        r = solve(p3, p2, w, h, mm / DIAG35 * diag)
        if r and (not best or (r['inl'], -r['err']) > (best['inl'], -best['err'])):
            best = r
    if not best:
        raise HTTPException(422, 'pose not found')
    R, _ = cv2.Rodrigues(best['rv'])
    eye = (-R.T @ best['tv']).ravel()
    right, down, fwd = R[0], R[1], R[2]  # camera axes in world (OpenCV: x right, y down, z forward)
    return {'eye': eye.tolist(), 'fwd': fwd.tolist(), 'up': (-down).tolist(),
            'focal35': best['f'] / diag * DIAG35, 'inliers': best['inl'], 'points': len(p3), 'err_px': best['err']}


def _selfcheck():
    # a known camera must come back from its own projections
    rng = np.random.default_rng(0)
    p3 = rng.uniform([-3, -1, 4], [3, 2, 9], (80, 3))
    w, h, f = 1000, 750, 800.0
    K = np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]])
    rv0, tv0 = np.array([0.05, -0.2, 0.02]), np.array([0.3, -0.1, 0.5])
    p2 = cv2.projectPoints(p3, rv0, tv0, K, None)[0].reshape(-1, 2)
    r = solve(p3, p2, w, h, f)
    assert r and r['err'] < 0.5 and np.allclose(r['tv'].ravel(), tv0, atol=1e-3), r


if __name__ == '__main__':
    import uvicorn
    _selfcheck()
    DATA.mkdir(exist_ok=True)
    uvicorn.run(app, host='127.0.0.1', port=8765)
