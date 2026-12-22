#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""사이트 글꼴 짓기 (다시 돌릴 수 있다) -> site/fonts/

    python tools/build_fonts.py

하는 일
  1. 글자 범위 = KS X 1001 한글 2,350 + ASCII + 기호 + site/data/*.json 의 모든 글자
     + site/js/**, site/sources/**, site/edu/** 의 html·js·css·json 의 모든 글자  -> fonts/charset.txt
  2. Hahmlet(제목) · Pretendard(본문; 내부 이름을 'Yeojido Sans' 로 바꾼 수정본) 를 줄여 WOFF2 로
  3. fonts.json (출처 기록이 읽는 글꼴 목록), 이용허락 원문 복사
원본은 tools/fonts_src/ 에 있다 (없으면 site/fonts/README.md 의 주소에서 받는다).
(신여지도 판을 지우면서 제호 한자·낙관·한자 글꼴 짓기는 뺐다. 옛 판은 커밋 3a0b1ed 의 tools/yeojido/build_fonts.py.)
글꼴마다 '범위에 있으나 원본에 없는 글자'를 찍는다.
"""
import json
import os
import shutil
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SRC = os.path.join(ROOT, 'tools', 'fonts_src')
OUT = os.path.join(ROOT, 'site', 'fonts')
FETCHED = '2026-11-27'


SYMBOLS = (
    ' ·…‥—–−‐×÷±≤≥≈≠∼~→←↑↓↔↗↘▲▼◀▶△▽▴▾◂▸○●◎◯□■◆◇◦•※☆★✓✕'
    '℃°′″‰％㎢㎡㎞㎏㏊㎝㎜㎥ℓ№‘’“”「」『』〈〉《》【】〔〕（）［］｛｝、。，．：；？！／～'
    '¹²³⁰⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉½¼¾©®™§¶†‡₩€$£¥µ'
    '①②③④⑤⑥⑦⑧⑨⑩ⅠⅡⅢⅣⅤ⌘⇧⏎␣'
)


def ks_hangul():
    out = []
    for hi in range(0xB0, 0xC9):
        for lo in range(0xA1, 0xFF):
            try:
                out.append(bytes([hi, lo]).decode('euc_kr'))
            except UnicodeDecodeError:
                pass
    return out


def walk_strings(v, acc):
    if isinstance(v, str):
        acc.update(v)
    elif isinstance(v, dict):
        for k, x in v.items():
            acc.update(k)
            walk_strings(x, acc)
    elif isinstance(v, list):
        for x in v:
            walk_strings(x, acc)


def collect_charset():
    cs = set(chr(c) for c in range(0x20, 0x7F))
    cs.update(chr(c) for c in range(0xA0, 0x100))
    cs.update(ks_hangul())
    cs.update(chr(c) for c in range(0x3131, 0x3164))  # 호환 자모 (찾기 입력 중)
    cs.update(SYMBOLS)
    used = set()
    ddir = os.path.join(ROOT, 'site', 'data')
    for fn in sorted(os.listdir(ddir)):
        if not fn.endswith('.json'):
            continue
        try:
            with open(os.path.join(ddir, fn), encoding='utf-8') as f:
                walk_strings(json.load(f), used)
        except Exception as e:  # 다른 작업자가 다시 쓰는 중일 수 있다
            print(f'  ! {fn} 을 읽지 못함: {e}')
    for sub in ('js', 'sources', 'edu'):
        for base, _dirs, files in os.walk(os.path.join(ROOT, 'site', sub)):
            for fn in files:
                if fn.endswith(('.html', '.js', '.css', '.json')):
                    with open(os.path.join(base, fn), encoding='utf-8', errors='ignore') as f:
                        used.update(f.read())
    cs.update(c for c in used if ord(c) >= 0x20 and not (0x7F <= ord(c) < 0xA0))
    cs.discard('﻿')
    return cs, used


def classify(c):
    o = ord(c)
    if 0xAC00 <= o <= 0xD7A3:
        return '한글'
    if 0x3400 <= o <= 0x9FFF or 0xF900 <= o <= 0xFAFF or o >= 0x20000:
        return '한자'
    if o >= 0x1F000 or 0x2600 <= o <= 0x27BF or o in (0xFE0F, 0x200D):
        return '그림문자'
    return '기호'


def report_missing(label, cmap, charset, used):
    miss = sorted(c for c in charset if ord(c) not in cmap and not c.isspace())
    by = {}
    for c in miss:
        by.setdefault(classify(c), []).append(c)
    print(f'  [{label}] 범위 {len(charset)}자 중 원본에 없는 글자 {len(miss)}자')
    for k, v in by.items():
        mark = ''.join(v)
        print(f'    {k} {len(v)}: {mark[:300]}')
    return {k: ''.join(v) for k, v in by.items()}, [c for c in miss if c in used]


def do_subset(src, dst, charset, features, rename=None):
    font = TTFont(src)
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.layout_features = features
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    opts.notdef_outline = True
    opts.glyph_names = False
    opts.drop_tables += ['DSIG']
    opts.hinting = False
    opts.desubroutinize = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=[ord(c) for c in charset])
    sub.subset(font)
    if rename:
        rename(font)
    font.flavor = 'woff2'
    font.save(dst)
    return os.path.getsize(dst)


def rename_sans(font):
    """OFL 1.1 제3조: 수정본은 예약 글꼴 이름(Pretendard)을 쓸 수 없다.
    줄인 파일은 수정본이므로 글꼴 이름 레코드를 모두 'Yeojido Sans' 로 바꾼다.
    저작권(0)·상표(7)·디자이너(8,9)·이용허락(13,14) 레코드는 OFL 제2조에 따라 그대로 둔다."""
    fam, ps = 'Yeojido Sans', 'YeojidoSans'
    name = font['name']
    repl = {1: fam, 4: fam, 6: ps + '-Regular', 16: fam, 25: ps,
            3: '1.309;YJD;' + ps + ';subset-' + FETCHED,
            10: 'Modified Version (character subset, renamed) of an OFL-1.1 font by Kil Hyung-jin. '
                'Renamed because the Original Version declares a Reserved Font Name.'}
    for rec in list(name.names):
        if rec.nameID in repl:
            name.removeNames(nameID=rec.nameID, platformID=rec.platformID, platEncID=rec.platEncID, langID=rec.langID)
    for nid, s in repl.items():
        name.setName(s, nid, 3, 1, 0x409)
        name.setName(s, nid, 1, 0, 0)
    for rec in list(name.names):  # fvar 인스턴스의 PostScript 이름 (PretendardVariable-Bold …)
        u = rec.toUnicode()
        if rec.nameID >= 256 and 'pretendard' in u.lower():
            name.setName(u.replace('PretendardVariable', ps).replace('Pretendard', ps), rec.nameID, rec.platformID, rec.platEncID, rec.langID)
    name.names.sort(key=lambda r: (r.platformID, r.platEncID, r.langID, r.nameID))  # 이름 레코드는 정렬돼 있어야 한다 (Firefox 경고)
    bad = [(r.nameID, r.toUnicode()) for r in name.names
           if 'pretendard' in r.toUnicode().lower() and r.nameID not in (0, 7, 8, 9, 11, 12, 13, 14)]
    if bad:
        raise SystemExit(f'이름 레코드에 예약 이름이 남아 있다: {bad}')


def main():
    os.makedirs(OUT, exist_ok=True)
    charset, used = collect_charset()
    with open(os.path.join(OUT, 'charset.txt'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(''.join(sorted(charset)))
    print(f'글자 범위 {len(charset)}자 (자료·화면에 실제로 나온 글자 {len(used)}자)')

    hah = os.path.join(SRC, 'hahmlet', 'Hahmlet-wght.ttf')
    pre = os.path.join(SRC, 'pretendard', 'PretendardVariable.ttf')
    for p in (hah, pre):
        if not os.path.exists(p):
            raise SystemExit(f'원본이 없다: {p} (site/fonts/README.md 의 주소에서 받는다)')

    miss = {}
    m, used_miss_serif = report_missing('Hahmlet', TTFont(hah, lazy=True).getBestCmap(), charset, used)
    miss['Hahmlet'] = m
    m, used_miss_sans = report_missing('Pretendard(Yeojido Sans)', TTFont(pre, lazy=True).getBestCmap(), charset, used)
    miss['Yeojido Sans'] = m
    both = sorted(set(used_miss_serif) & set(used_miss_sans))
    print(f'  두 글꼴 모두에 없고 실제로 쓰인 글자 {len(both)}자: {"".join(both)[:300]}')

    s1 = do_subset(hah, os.path.join(OUT, 'Hahmlet-VF.subset.woff2'), charset,
                   ['kern', 'mark', 'mkmk', 'ccmp', 'locl', 'liga', 'calt', 'case', 'tnum', 'lnum', 'pnum', 'rvrn'])
    s2 = do_subset(pre, os.path.join(OUT, 'YeojidoSans-VF.subset.woff2'), charset,
                   ['kern', 'mark', 'mkmk', 'ccmp', 'locl', 'calt', 'case', 'tnum', 'pnum', 'ss06', 'zero', 'rlig', 'cpsp'],
                   rename=rename_sans)
    # 확인: 가변 축·tnum·이름
    for fn, need in (('Hahmlet-VF.subset.woff2', 'Hahmlet'), ('YeojidoSans-VF.subset.woff2', 'Yeojido Sans')):
        f = TTFont(os.path.join(OUT, fn))
        ax = [(a.axisTag, a.minValue, a.maxValue) for a in f['fvar'].axes]
        feats = sorted({r.FeatureTag for r in f['GSUB'].table.FeatureList.FeatureRecord})
        fam = f['name'].getDebugName(1)
        assert 'tnum' in feats, fn
        assert fam == need, (fn, fam)
        print(f'  {fn}: {os.path.getsize(os.path.join(OUT, fn)):,} B · 축 {ax} · 이름 "{fam}" · GSUB {feats} · 글리프 {f["maxp"].numGlyphs}')

    for a, b in ((os.path.join(SRC, 'hahmlet', 'OFL.txt'), 'Hahmlet-OFL.txt'),
                 (os.path.join(SRC, 'pretendard', 'LICENSE'), 'YeojidoSans-Pretendard-OFL.txt')):
        shutil.copyfile(a, os.path.join(OUT, b))

    def size(fn):
        return os.path.getsize(os.path.join(OUT, fn))

    fonts = [
        {'role': '지도·출처·수업안 페이지 제목, 지도의 시도 이름', 'css_family': 'Hahmlet', 'family_shown': 'Hahmlet (함렛)',
         'author': 'The Hahmlet Project Authors — 함민주(한글), Mark Frömberg(라틴) / Hypertype',
         'licence': 'SIL Open Font License 1.1', 'reserved_font_name': None, 'licence_file': 'Hahmlet-OFL.txt',
         'source_url': 'https://github.com/google/fonts/tree/main/ofl/hahmlet', 'source_ref': 'google/fonts c1eda92 (2026-03-03), Version 1.002',
         'fetched': FETCHED, 'file': 'Hahmlet-VF.subset.woff2', 'bytes': size('Hahmlet-VF.subset.woff2'),
         'note': '가변 글꼴(굵기 100–900)을 쓰는 글자만 남겨 줄였다. 예약 글꼴 이름이 없어 이름을 그대로 둔다.'},
        {'role': '지도·출처·수업안 페이지 본문 · 표 · 단추', 'css_family': 'Yeojido Sans', 'family_shown': 'Pretendard Variable 1.309 의 수정본 (내부 이름 Yeojido Sans)',
         'author': '길형진 (Kil Hyung-jin). 바탕: Inter (The Inter Project Authors), Source Han Sans (Adobe), M PLUS 1 (The M+ FONTS Project Authors)',
         'licence': 'SIL Open Font License 1.1', 'reserved_font_name': "Pretendard, Source, Inter, M PLUS 1",
         'licence_file': 'YeojidoSans-Pretendard-OFL.txt',
         'source_url': 'https://github.com/orioncactus/pretendard', 'source_ref': 'orioncactus/pretendard 7aeb069 (2025-06-28), packages/pretendard/dist/public/variable/PretendardVariable.ttf, Version 1.309',
         'fetched': FETCHED, 'file': 'YeojidoSans-VF.subset.woff2', 'bytes': size('YeojidoSans-VF.subset.woff2'),
         'note': '글자를 줄인 파일은 OFL 의 수정본이고 원본에 예약 글꼴 이름이 있어, 글꼴 안의 이름을 Yeojido Sans 로 바꿨다 (OFL 제3조). 저작권·이용허락 표시는 그대로 두었다.'},
    ]
    with open(os.path.join(OUT, 'fonts.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump({'built': FETCHED, 'fonts': fonts, 'missing': miss,
                   'missing_used_in_both': ''.join(both)}, f, ensure_ascii=False, indent=1)
    total = sum(size(x) for x in ('Hahmlet-VF.subset.woff2', 'YeojidoSans-VF.subset.woff2'))
    print(f'페이지가 받는 글꼴 합계 {total:,} B')


if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    main()
