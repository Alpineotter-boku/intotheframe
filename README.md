# Into the Frame

**3DGS 공간에 사진 속 기억을 되살리는 몰입형 체험** (HCI Korea 데모)

랜드마크를 3D Gaussian Splatting으로 기록해 두고, 그곳에서 찍은 사진을 올리면 사진과 같은 시점을 맞춘 뒤
배경을 지우고 사람만 잘라 3D 공간의 그 자리에 다시 세웁니다. 사진은 브라우저 밖으로 나가지 않습니다.

Previz의 인물 배치 기능에서 출발했습니다.

## 실행

```
python -m http.server 8096
```
http://localhost:8096 — 빌드 과정 없음. 변환된 장면 파일은 용량 때문에 git이 아니라 Cloudflare R2에 둡니다 (`CLAUDE.md` 참고).

## 사용한 것

- [SuperSplat viewer](https://github.com/playcanvas/supersplat-viewer) · [PlayCanvas](https://github.com/playcanvas/engine) (MIT, `vendor/pc`)
- [MediaPipe Image Segmenter](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter) selfie multiclass 모델 (Apache-2.0, CDN에서 불러옴)
