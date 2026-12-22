#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""자개 아이콘 짓기 (다시 돌릴 수 있다) -> site/img/

    python tools/build_icons.py

원본은 tools/icons_src/ 에 있다: 5×5 칸 아이콘 시트 네 장(sheet_a–d). 모두 ChatGPT 로 생성했다
(만든 날·이용조건은 site/img/README.md).
하는 일
  1. 시트마다 이어진 덩어리를 찾아 25칸에 나눠 담고, 여백 없이 잘라 가운데에 놓는다
  2. 회색 외곽선을 어둡게, 자개 빛깔은 조금 짙게 바꾼다 (20 px 안팎으로 줄여도 모양이 살도록)
  3. 10×10 칸 한 장으로 묶는다: icons.webp. 칸 순서는 site/js/ui/icons.js 의 ICON_NAMES 를 그대로 읽어 확인한다
  4. 표지(emblem)와 파비콘을 줄여 내보낸다
"""
import os
import re

from PIL import Image, ImageChops, ImageEnhance, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC = os.path.join(ROOT, 'tools', 'icons_src')
OUT = os.path.join(ROOT, 'site', 'img')
COLS, CELL, PAD = 10, 96, 4


def names():
    js = open(os.path.join(ROOT, 'site', 'js', 'ui', 'icons.js'), encoding='utf-8').read()
    return re.findall(r"'([a-z]+)'", re.search(r'ICON_NAMES = \[(.*?)\];', js, re.S).group(1))


def tune(im):
    """회색 선(밝기 130 안팎)은 어둡게 누르고 자개 면(190 이상)은 밝게 편다."""
    a = im.getchannel('A')
    rgb = ImageEnhance.Color(im.convert('RGB')).enhance(1.9)
    lum = im.convert('L')

    def curve(v):
        t = min(1.0, max(0.0, (v - 125) / 60))
        return round(255 * (0.27 + 0.73 * t * t * (3 - 2 * t)))
    m = lum.point([curve(v) for v in range(256)])
    rgb = ImageChops.multiply(rgb, Image.merge('RGB', (m, m, m)))
    rgb = rgb.point([min(255, round(v * 1.1)) for v in range(256)] * 3)
    return Image.merge('RGBA', (*rgb.split(), a))


def cells():
    """칸 경계를 조금 넘는 그림이 있어 자로 자르지 않는다: 이어진 덩어리마다 중심이 든 칸에 넣는다."""
    q = 3   # 덩어리는 1/3 로 줄인 투명도 판에서 찾는다
    for s in 'abcd':
        sheet = Image.open(os.path.join(SRC, f'sheet_{s}.webp')).convert('RGBA')
        W, H = sheet.width // q, sheet.height // q
        a = sheet.getchannel('A').resize((W, H), Image.BOX).tobytes()
        seen, groups = bytearray(W * H), [[] for _ in range(25)]
        for st in range(W * H):
            if seen[st] or a[st] < 40:
                continue
            seen[st], comp, stack = 1, [], [st]
            while stack:
                v = stack.pop()
                comp.append(v)
                x, y = v % W, v // W
                for nx in (x - 1, x, x + 1):
                    for ny in (y - 1, y, y + 1):
                        n = ny * W + nx
                        if 0 <= nx < W and 0 <= ny < H and not seen[n] and a[n] >= 40:
                            seen[n] = 1
                            stack.append(n)
            if len(comp) < 4:
                continue   # 티끌
            xs, ys = [v % W for v in comp], [v // W for v in comp]
            cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
            groups[int(cy * 5 // H) * 5 + int(cx * 5 // W)] += comp
        for g in groups:
            m = bytearray(W * H)
            for v in g:
                m[v] = 255
            mask = Image.frombytes('L', (W, H), bytes(m)).filter(ImageFilter.MaxFilter(3)).resize(sheet.size, Image.BILINEAR)
            c = sheet.copy()
            c.putalpha(ImageChops.multiply(sheet.getchannel('A'), mask))
            yield c.crop(mask.point(lambda v: 255 if v > 200 else 0).getbbox())


def main():
    os.makedirs(OUT, exist_ok=True)
    order = names()
    pics = list(cells())
    if len(order) != len(pics) or len(set(order)) != len(order):
        raise SystemExit(f'이름 {len(order)}개, 그림 {len(pics)}개 — icons.js 의 ICON_NAMES 와 시트가 맞지 않는다')
    atlas = Image.new('RGBA', (COLS * CELL, len(order) // COLS * CELL))
    for k, (name, p) in enumerate(zip(order, pics)):
        inner = CELL - 2 * PAD
        z = inner / max(p.size)
        p = tune(p).resize((max(1, round(p.width * z)), max(1, round(p.height * z))), Image.LANCZOS)
        atlas.paste(p, (k % COLS * CELL + (CELL - p.width) // 2, k // COLS * CELL + (CELL - p.height) // 2))
        if name == 'emblem':
            fav = Image.new('RGBA', (64, 64))
            q = p.resize((60, round(60 * p.height / p.width)), Image.LANCZOS)
            fav.paste(q, ((64 - q.width) // 2, (64 - q.height) // 2))
            fav.save(os.path.join(OUT, 'favicon.png'), optimize=True)
    raw = pics[order.index('emblem')]
    tune(raw).resize((264, round(264 * raw.height / raw.width)), Image.LANCZOS).save(os.path.join(OUT, 'emblem.webp'), quality=88, method=6)
    atlas.save(os.path.join(OUT, 'icons.webp'), quality=88, method=6)
    for f in sorted(os.listdir(OUT)):
        print(f, os.path.getsize(os.path.join(OUT, f)))


if __name__ == '__main__':
    main()
