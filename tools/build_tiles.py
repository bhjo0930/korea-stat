#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""지형 타일 그림 짓기 (다시 돌릴 수 있다) -> site/img/tiles.webp, site/img/ground.webp

    python tools/build_tiles.py

원본은 tools/tiles_src/ 에 있다. 모두 ChatGPT 로 생성했다 (만든 날·이용조건은 site/img/README.md).
  relief·plants·towns.webp : 4×4 칸, 투명 바탕의 작은 풍경 조각
  ground.webp              : 3×3 칸, 위에서 본 땅바닥 무늬
하는 일
  1. 조각 48개를 같은 비율로 줄여 8×6 칸에 담는다. 칸마다 가로는 가운데, 세로는 바닥에 맞춘다
  2. 산과 숲은 조금 밝게 한다 (작게 줄여도 검은 점으로 뭉치지 않게)
  3. 바다(연안·먼바다 무늬, 물결 조각)는 파란 원본의 빛깔만 비취색으로 돌린다
  4. 바닥 무늬 9개는 가장자리를 겹쳐 섞어 이어 붙여도 이음매가 보이지 않게 한다
칸 순서는 site/js/render/tileart.js 의 SPRITES·GROUNDS 와 같아야 한다.
"""
import os

from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC = os.path.join(ROOT, 'tools', 'tiles_src')
OUT = os.path.join(ROOT, 'site', 'img')
CELL, COLS = 160, 8
GROUND, BLEND = 256, 40
JADE_HUE = 125       # 0–255 (약 176°)
WAVES = 4            # 마지막 조각 4개가 물결


def lift(im, g):
    """어두운 쪽을 밝힌다 (작게 줄여도 검은 점으로 뭉치지 않게). g 가 작을수록 밝다."""
    t = [round(255 * (v / 255) ** g) for v in range(256)]
    return im.point(t * 3 + (list(range(256)) if im.mode == 'RGBA' else []))


def jade(im):
    """파란 물빛을 비취색으로: 색상만 바꾸고 밝기와 무늬는 그대로 둔다."""
    h, s, v = im.convert('RGB').convert('HSV').split()
    out = Image.merge('HSV', (h.point([JADE_HUE] * 256), s, v)).convert('RGB')
    if im.mode == 'RGBA':
        out.putalpha(im.getchannel('A'))
    return out


def pieces():
    for name in ('relief', 'plants', 'towns'):
        im = Image.open(os.path.join(SRC, name + '.webp')).convert('RGBA')
        # 옅게 깔린 바탕(투명도 100 이하)을 지우고 나머지를 0–255 로 편다
        im.putalpha(im.getchannel('A').point([0 if v <= 100 else min(255, round((v - 100) * 255 / 140)) for v in range(256)]))
        w, h = im.width / 4, im.height / 4
        for k in range(16):
            c = im.crop((round(k % 4 * w), round(k // 4 * h), round((k % 4 + 1) * w), round((k // 4 + 1) * h)))
            box = c.getchannel('A').point(lambda v: 255 if v > 128 else 0).getbbox()
            yield lift(c.crop(box), 0.92 if name == 'towns' else 0.76), CELL / w


def seamless(t, n, b):
    """n+b 크기 그림의 넘친 b 만큼을 반대쪽 가장자리에 겹쳐 서서히 섞는다."""
    t = t.resize((n + b, n + b), Image.LANCZOS)
    ramp = Image.linear_gradient('L').resize((n + b, b))   # 위 0 → 아래 255
    out = t.crop((0, 0, n + b, n))
    out.paste(Image.composite(t.crop((0, 0, n + b, b)), t.crop((0, n, n + b, n + b)), ramp), (0, 0))
    side = ramp.resize((n, b)).transpose(Image.TRANSPOSE)
    res = out.crop((0, 0, n, n))
    res.paste(Image.composite(out.crop((0, 0, b, n)), out.crop((n, 0, n + b, n)), side), (0, 0))
    return res


def main():
    pics = list(pieces())
    atlas = Image.new('RGBA', (COLS * CELL, len(pics) // COLS * CELL))
    for k, (p, z) in enumerate(pics):
        if k >= len(pics) - WAVES:
            p = jade(p)
        z = min(z, CELL / p.width, CELL / p.height)
        p = p.resize((round(p.width * z), round(p.height * z)), Image.LANCZOS)
        atlas.paste(p, (k % COLS * CELL + (CELL - p.width) // 2, (k // COLS + 1) * CELL - p.height))
    atlas.save(os.path.join(OUT, 'tiles.webp'), quality=84, method=6)
    im = Image.open(os.path.join(SRC, 'ground.webp')).convert('RGB')
    g = Image.new('RGB', (3 * GROUND, 3 * GROUND))
    for k in range(9):
        # 흰 틈과 붓 자국 가장자리를 피해 칸 안쪽만 쓴다
        x, y, s = (0.022 + 0.3295 * (k % 3)) * im.width, (0.022 + 0.3295 * (k // 3)) * im.width, 0.297 * im.width
        t = seamless(im.crop((round(x), round(y), round(x + s), round(y + s))), GROUND, BLEND)
        t = lift(t, 0.72) if k == 4 else jade(t) if k >= 7 else t   # 4 = 숲, 7·8 = 연안·먼바다
        g.paste(t, (k % 3 * GROUND, k // 3 * GROUND))
    g.save(os.path.join(OUT, 'ground.webp'), quality=80, method=6)
    for f in ('tiles.webp', 'ground.webp'):
        print(f, os.path.getsize(os.path.join(OUT, f)))


if __name__ == '__main__':
    main()
