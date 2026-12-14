"""Opens the alignment server (localhost:8765) to other computers through a Cloudflare quick tunnel and publishes the
address as server.json in R2, where the page looks when there is no server on its own computer.
Run (정합서버_켜기.bat starts it):  python locator/tunnel.py      needs locator/bin/cloudflared.exe and wrangler login.
shortcut: a quick tunnel's address changes every start (hence server.json); a fixed one needs a domain on Cloudflare."""
import atexit, json, re, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXE = ROOT / 'locator' / 'bin' / 'cloudflared.exe'


def publish(url):
    f = Path(tempfile.gettempdir()) / 'itf-server.json'
    f.write_text(json.dumps({'url': url}), encoding='utf-8')
    r = subprocess.run(f'npx --no-install wrangler r2 object put intotheframe-scenes/server.json --file "{f}" '
                       '--content-type application/json --cache-control no-store --remote',
                       cwd=ROOT / 'worker', shell=True, capture_output=True, text=True)
    print('주소 게시 ' + ('완료' if r.returncode == 0 else '실패:\n' + r.stdout + r.stderr), flush=True)


if not EXE.exists():
    sys.exit(f'[터널 없음] {EXE} 가 없어 이 노트북에서만 정합됩니다.')
proc = subprocess.Popen([str(EXE), 'tunnel', '--no-autoupdate', '--url', 'http://localhost:8765'],
                        stderr=subprocess.STDOUT, stdout=subprocess.PIPE, text=True, encoding='utf-8', errors='replace')
atexit.register(lambda: publish(None))   # closing the window takes the address down
for line in proc.stdout:
    m = re.search(r'https://[a-z0-9-]+\.trycloudflare\.com', line)
    if m:
        print('다른 컴퓨터용 정합 주소:', m.group(0), flush=True)
        publish(m.group(0))
        print('이 창을 닫으면 다른 컴퓨터에서는 정합이 꺼집니다.', flush=True)
proc.wait()
