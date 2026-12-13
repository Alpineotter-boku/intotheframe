"""Copy every place (list + converted scene files) from the Worker / R2 into scenes/, so the demo runs without the internet.

    python locator/offline.py        (or double-click 오프라인_준비.bat)

scenes/places.json = the Worker's list as it is; scenes/<id>/... = the same paths as in R2 (lod-meta.json, its chunk
folders, thumb.jpg, track.json). Files already here with the same size are skipped, so running it again only fetches
what changed. The page falls back to these when the Worker can't be reached (config.js).
"""
import json
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

API = 'https://intotheframe-api.filmbybok.workers.dev'
FILES = 'https://pub-86752644e08c4be5b4d86ca6102dd995.r2.dev'
OUT = Path(__file__).resolve().parent.parent / 'scenes'


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'intotheframe-offline'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read(), r.headers.get('Content-Length')


def files_in(meta):
    """every file a chunk meta.json names: strings inside any "files" list, at any depth"""
    out = []
    if isinstance(meta, dict):
        for k, v in meta.items():
            if k == 'files' and isinstance(v, list):
                out += [x for x in v if isinstance(x, str)]
            else:
                out += files_in(v)
    elif isinstance(meta, list):
        for v in meta:
            out += files_in(v)
    return out


def fetch(rel, optional=False):
    """R2 file -> scenes/rel (skipped when the same size is already here); -> bytes or None"""
    dst = OUT / rel
    try:
        data, size = get(f'{FILES}/{rel}')
    except urllib.error.HTTPError as e:
        if optional and e.code == 404:
            return None
        raise
    if not (dst.exists() and size and dst.stat().st_size == int(size)):
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(data)
    return data


def place(p):
    pid = p['id']
    meta = json.loads(fetch(f'{pid}/lod-meta.json'))
    chunks = meta['filenames']                     # e.g. 0_0/meta.json
    names = []
    for c in chunks:
        folder = c.rsplit('/', 1)[0]
        names += [f'{pid}/{folder}/{f}' for f in files_in(json.loads(fetch(f'{pid}/{c}')))]
    done = 0
    with ThreadPoolExecutor(8) as ex:
        for _ in ex.map(fetch, names):
            done += 1
            print(f'\r  {p["name"]}: {done}/{len(names)}', end='', flush=True)
    for extra in ('thumb.jpg', 'track.json'):
        fetch(f'{pid}/{extra}', optional=True)
    print()


def main():
    places, _ = get(f'{API}/places')
    ready = [p for p in json.loads(places) if p.get('status') == 'ready']
    OUT.mkdir(exist_ok=True)
    print(f'장소 {len(ready)}곳을 내려받습니다 -> {OUT}')
    for p in ready:
        place(p)
    (OUT / 'places.json').write_bytes(json.dumps(ready, ensure_ascii=False).encode('utf-8'))
    print('완료: 인터넷 없이도 이 장소들을 열 수 있습니다.')


if __name__ == '__main__':
    assert files_in({'means': {'files': ['a.webp', 'b.webp']}, 'x': [{'files': ['c.webp']}]}) == ['a.webp', 'b.webp', 'c.webp']
    try:
        main()
    except Exception as e:  # readable for a double-click run
        print(f'\n[오류] {e}  (인터넷 연결을 확인해 주세요)')
        sys.exit(1)
