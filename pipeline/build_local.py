"""읍면동 단계: 행정동마다의 인구·세대·가게·의료기관·정류장·학교 -> site/data/local/{dongs,grid}.json, lenses.json 의 '동네' 묶음.

지도를 크게 확대했을 때만 불러오는 자료다 (첫 화면 자료의 크기 상한과 따로 잡는다).
  dongs.json : 행정동 목록과 셈한 값(수), 렌즈마다의 읍면동 값
  grid.json  : 지금 칸을 가로·세로 9등분한 가는 칸(넓이 1/81, 약 0.25 km²)이 어느 행정동에 드는지. 줄마다 이어 붙인 묶음으로 적는다.
화면은 이 격자를 두 단계로 쓴다: 작은 칸(지금 칸의 1/9 넓이)은 가운데 가는 칸의 동을 따르고, 더 확대하면 가는 칸 그대로 그린다.

필요한 원자료 (모두 로그인·인증키 없이 받는다):
  python pipeline/collect_keyless.py boundary local
  python pipeline/collect_population.py emd --month 202609
사이트에 이미 있는 world.json·lenses.json 위에 덧붙이므로 나머지 원자료가 없어도 따로 돌릴 수 있다 (몇 번 돌려도 결과가 같다).

실행: KOREA_STAT_PROFILE=public python pipeline/build_local.py
"""
import collections
import csv
import glob
import io
import math
import os
import re
import sys
import zipfile

import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import shape

from lib import popstats
from lib.common import SITE_DATA, load_json, raw, rnd, save_json, site
from lib.profile import check_output

SPLIT = 9                 # 지금 칸의 반지름을 이만큼 나눈다
MIN_POP = 500             # 인구가 이보다 적은 동은 '인구당' 값을 내지 않는다
MIN_HH = 100
TO5179 = Transformer.from_crs("EPSG:4326", "EPSG:5179", always_xy=True)
GROUP = {"id": "local", "name": "동네"}
SQRT3 = math.sqrt(3.0)

SHOP_KINDS = ["음식", "소매", "수리·개인", "교육", "과학·기술", "시설관리·임대", "예술·스포츠", "부동산", "보건의료", "숙박"]
CLINIC = {"의원": "clinic", "병원": "hospital", "종합병원": "hospital", "상급종합": "hospital", "요양병원": "care_hosp", "정신병원": "care_hosp",
          "치과의원": "dental", "치과병원": "dental", "한의원": "korean_med", "한방병원": "korean_med",
          "보건소": "public_health", "보건지소": "public_health", "보건진료소": "public_health", "보건의료원": "public_health"}
SCHOOL = {"초등학교": "elem", "중학교": "middle", "고등학교": "high"}


def log(*a):
    print("[local]", *a, flush=True)


def one(key):
    """data.go.kr 파일 번호 -> 받은 파일 하나."""
    got = [p for p in glob.glob(raw("datagokr", "local", f"{key}_*")) if not os.path.basename(p).startswith("._")]
    if len(got) != 1:
        raise SystemExit(f"원자료 {key} 가 {len(got)}개 — 먼저 python pipeline/collect_keyless.py local")
    return got[0]


def text(data):
    for enc in ("utf-8-sig", "cp949"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            pass
    raise ValueError("글자 부호를 알 수 없는 파일")


def table(data):
    r = csv.reader(io.StringIO(text(data)))
    head = [h.strip("\ufeff").strip() for h in next(r)]
    return head, r


def zip_name(info):
    if info.flag_bits & 0x800:
        return info.filename
    return info.filename.encode("cp437").decode("cp949")


# ---------- 경계 ----------
def read_dongs():
    gj = load_json(sorted(glob.glob(raw("boundary", "HangJeongDong_ver*.geojson")))[-1])
    geoms, dongs = [], []
    for f in sorted(gj["features"], key=lambda f: f["properties"]["adm_cd2"]):
        p = f["properties"]
        if not re.fullmatch(r"\d{10}", p["adm_cd2"]) or p["adm_cd2"][:5] != p["sgg"]:
            raise ValueError(f"행정동 코드 형식 오류: {p}")
        geoms.append(shape(f["geometry"]))
        dongs.append({"code": p["adm_cd2"], "sgg": p["sgg"], "sido": p["sido"], "name": p["adm_nm"].split(" ")[-1]})
    g = shapely.transform(np.array(geoms, dtype=object), lambda xy: np.column_stack(TO5179.transform(xy[:, 0], xy[:, 1])))
    g = shapely.make_valid(g)
    if len({d["code"] for d in dongs}) != len(dongs):
        raise ValueError("행정동 코드 중복")
    return dongs, g


class Places:
    """좌표 -> 행정동 번호. 경계 밖 200 m 안(바닷가·다리)은 가장 가까운 동으로."""

    def __init__(self, geoms):
        self.tree = shapely.STRtree(geoms)

    def of(self, lon, lat, near=200.0):
        lon, lat = np.asarray(lon, float), np.asarray(lat, float)
        out = np.full(len(lon), -1, np.int64)
        ok = np.isfinite(lon) & np.isfinite(lat) & (lon > 124) & (lon < 132.5) & (lat > 32.5) & (lat < 39)
        idx = np.nonzero(ok)[0]
        e, n = TO5179.transform(lon[idx], lat[idx])
        pts = shapely.points(e, n)
        pi, gi = self.tree.query(pts, predicate="intersects")
        out[idx[pi[::-1]]] = gi[::-1]
        miss = np.nonzero(out[idx] < 0)[0]
        if len(miss):
            pi, gi = self.tree.query_nearest(pts[miss], max_distance=near, all_matches=False)
            out[idx[miss[pi]]] = gi
        return out


# ---------- 가는 칸 격자 ----------
def fine_grid(world, dongs, geoms):
    g = world["grid"]
    R0, r = float(g["radius"]), float(g["radius"]) / SPLIT
    cols, rows = g["cols"] * SPLIT, g["rows"] * SPLIT
    W0, w = SQRT3 * R0, SQRT3 * r
    ox, oy = world["origin_5179"]
    mpu = world["meters_per_unit"]
    # 원점 여백은 지금 칸과 같게 (docs/SPEC_LOD.md §3.1): 지금 칸의 중심이 모두 가는 칸의 중심과 겹친다
    rr, cc = np.divmod(np.arange(cols * rows), cols)
    x = w * (cc + 0.5 * (rr & 1)) + W0 / 2
    y = 1.5 * r * rr + R0
    simp = shapely.simplify(geoms, 15.0, preserve_topology=True)
    tree = shapely.STRtree(simp)
    pi, gi = tree.query(shapely.points(ox + x * mpu, oy - y * mpu), predicate="intersects")
    owner = np.full(cols * rows, -1, np.int32)
    owner[pi[::-1]] = gi[::-1]
    # 가는 칸 하나보다 작아 빠진 동은 대표점에 가장 가까운 칸을 하나 준다 (그 칸의 동이 칸을 둘 넘게 가졌을 때만)
    cnt = np.bincount(owner[owner >= 0], minlength=len(dongs))
    rp = shapely.point_on_surface(geoms)
    given = []
    for k in np.nonzero(cnt == 0)[0]:
        px, py = (rp[k].x - ox) / mpu, (oy - rp[k].y) / mpu
        d2 = (x - px) ** 2 + (y - py) ** 2
        for i in np.argpartition(d2, 12)[:12][np.argsort(d2[np.argpartition(d2, 12)[:12]])]:
            j = owner[i]
            if j < 0 or cnt[j] > 2:
                if j >= 0:
                    cnt[j] -= 1
                owner[i] = k
                cnt[k] = 1
                given.append(dongs[k]["name"])
                break
    out = []
    grid = owner.reshape(rows, cols)
    for row in grid:
        line, end = [], 0
        c = 0
        nz = np.nonzero(row >= 0)[0]
        if len(nz):
            cut = np.nonzero((np.diff(nz) != 1) | (np.diff(row[nz]) != 0))[0] + 1
            for part in np.split(nz, cut):
                c = int(part[0])
                line += [c - end, len(part), int(row[c])]
                end = c + len(part)
        out.append(line)
    log(f"가는 칸 {cols}×{rows}, 육지 {(owner >= 0).sum():,}칸, 칸을 따로 준 작은 동 {len(given)}개, 칸 없는 동 {(cnt == 0).sum()}개")
    if (cnt == 0).any():
        raise ValueError("가는 칸이 없는 동이 남음: " + ", ".join(dongs[k]["name"] for k in np.nonzero(cnt == 0)[0]))
    return {"split": SPLIT, "cols": cols, "rows": rows, "runs": out,
            "rule": f"지금 칸 반지름을 {SPLIT}로 나눈 가는 칸(약 {world['hex_km2'] / SPLIT ** 2:.2f} km²)의 가운데 점이 든 행정동. "
                    f"칸 하나보다 작아 빠지는 동 {len(given)}개에는 가장 가까운 칸을 하나 주었다. 줄마다 [빈칸 수, 이어진 칸 수, 동 번호]를 되풀이한다.",
            }, len(given)


# ---------- 셈 ----------
def households(dongs):
    head, rows = table(open(one("15097974"), "rb").read())
    ix = {h: k for k, h in enumerate(head)}
    code = {d["code"]: k for k, d in enumerate(dongs)}
    tot, hh1 = np.zeros(len(dongs)), np.zeros(len(dongs))
    size = np.zeros(len(dongs))
    seen = np.zeros(len(dongs), bool)
    names = ["1인세대", "2인세대", "3인세대", "4인세대", "5인세대", "6인세대", "7인세대", "8인세대", "9인세대", "10인이상세대"]
    stray, month = [], set()
    for r in rows:
        c, t = r[ix["행정기관코드"]], int(r[ix["전체세대수"]])
        month.add(r[ix["기준연월"]][:7])
        k = code.get(c)
        if k is None:  # 출장소·새 동: 같은 시군구에서 이름이 앞부분인 읍면, 없으면 코드가 바로 아래인 동 (popstats 와 같은 규칙)
            if t == 0:
                continue
            same = [(d["code"], j, d["name"]) for j, d in enumerate(dongs) if d["sgg"] == c[:5]]
            pre = [s for s in same if r[ix["읍면동명"]].startswith(s[2])]
            low = [s for s in same if s[0] < c]
            if not (pre or low):
                stray.append(f"{c} {r[ix['읍면동명']]} {t}")
                continue
            k = max(pre, key=lambda s: len(s[2]))[1] if pre else max(low)[1]
        v = [int(r[ix[n]]) for n in names]
        if sum(v) != t:
            raise ValueError(f"세대원수별 합이 전체와 다름: {r}")
        tot[k] += t
        hh1[k] += v[0]
        size[k] += t - v[0]
        seen[k] = True
    if len(month) != 1:
        raise ValueError(f"기준연월이 여럿: {month}")
    log(f"세대: {int(tot.sum()):,} 세대, 자료 없는 동 {(~seen).sum()}개, 놓지 못한 행 {stray}")
    return tot, hh1, seen, month.pop()


def shops(dongs, places):
    code = {d["code"][:8]: k for k, d in enumerate(dongs)}
    n = len(dongs)
    kinds = {k: np.zeros(n, np.int64) for k in SHOP_KINDS}
    cafe, conv = np.zeros(n, np.int64), np.zeros(n, np.int64)
    how = collections.Counter()
    z = zipfile.ZipFile(one("15083033"))
    ym = set()
    for info in z.infolist():
        nm = zip_name(info)
        if not nm.endswith(".csv"):
            continue
        ym.add(re.search(r"(\d{6})\.csv$", nm).group(1))
        r = csv.reader(io.TextIOWrapper(z.open(info), "utf-8-sig"))
        ix = {h: k for k, h in enumerate(next(r))}
        a, b, c, d, e, f = (ix[h] for h in ("행정동코드", "상권업종대분류명", "상권업종소분류명", "경도", "위도", "상권업종중분류명"))
        late = []
        for row in r:
            k = code.get(row[a][:8])
            what = (row[b].strip(), row[c].strip())
            if k is None:
                late.append((what, float(row[d] or "nan"), float(row[e] or "nan")))
                continue
            how["코드"] += 1
            kinds[what[0]][k] += 1
            cafe[k] += what[1] == "카페"
            conv[k] += what[1] == "편의점"
        if late:  # 경계에 없는 옛 행정동 코드는 좌표로
            ks = places.of([x[1] for x in late], [x[2] for x in late])
            for (what, _, _), k in zip(late, ks):
                if k < 0:
                    how["놓지 못함"] += 1
                    continue
                how["좌표"] += 1
                kinds[what[0]][k] += 1
                cafe[k] += what[1] == "카페"
                conv[k] += what[1] == "편의점"
    if len(ym) != 1:
        raise ValueError(f"기준월이 여럿: {ym}")
    if not cafe.sum() or not conv.sum():
        raise ValueError("카페·편의점 업종 이름이 바뀜")
    log(f"상가: {dict(how)}, 카페 {cafe.sum():,}, 편의점 {conv.sum():,}")
    m = ym.pop()
    return kinds, cafe, conv, f"{m[:4]}-{m[4:]}", dict(how)


def points(rows, n, places, lon, lat, kind):
    """점 자료 -> 갈래마다 동별 개수, 놓지 못한 수."""
    rows = list(rows)
    f = lambda s: float(s) if s.strip() else float("nan")  # noqa: E731
    ks = places.of([f(r[lon]) for r in rows], [f(r[lat]) for r in rows])
    out = collections.defaultdict(lambda: np.zeros(n, np.int64))
    miss = 0
    for r, k in zip(rows, ks):
        t = kind(r)
        if t is None:
            continue
        if k < 0:
            miss += 1
        else:
            out[t][k] += 1
    return out, miss


def medical(n, places):
    z = zipfile.ZipFile(one("15051059"))
    names = {zip_name(i): i for i in z.infolist()}
    hosp = next(v for k, v in names.items() if "병원정보" in k)
    phar = next(v for k, v in names.items() if "약국정보" in k)
    vint = re.search(r"\((\d{4})\.\s*(\d{1,2})", zip_name(hosp))
    h, rows = table(z.read(hosp))
    ix = {x: k for k, x in enumerate(h)}
    known = set(CLINIC) | {"조산원"}

    def kind(r):
        t = r[ix["종별코드명"]].strip()
        if t not in known:
            raise ValueError(f"모르는 의료기관 종별: {t}")
        return CLINIC.get(t)
    out, m1 = points(rows, n, places, ix["좌표(X)"], ix["좌표(Y)"], kind)
    h, rows = table(z.read(phar))
    ix2 = {x: k for k, x in enumerate(h)}
    p, m2 = points(rows, n, places, ix2["좌표(X)"], ix2["좌표(Y)"], lambda r: "pharmacy")
    out.update(p)
    log(f"의료: { {k: int(v.sum()) for k, v in out.items()} }, 좌표가 없거나 경계 밖이라 뺀 곳 의료기관 {m1}, 약국 {m2}")
    return out, f"{vint.group(1)}-{int(vint.group(2)):02d}", (m1, m2)


def stops(dongs, places):
    h, rows = table(open(one("15067528"), "rb").read())
    ix = {x: k for k, x in enumerate(h)}
    seen, keep, dates = set(), [], set()
    total = 0
    for r in rows:
        total += 1
        dates.add(r[ix["정보수집일"]][:7])
        try:
            key = (re.sub(r"\s+", "", r[ix["정류장명"]]), round(float(r[ix["경도"]]), 4), round(float(r[ix["위도"]]), 4))
        except ValueError:
            continue
        if key in seen:
            continue
        seen.add(key)
        keep.append(r)
    out, miss = points(keep, len(dongs), places, ix["경도"], ix["위도"], lambda r: "stop")
    v = out["stop"].astype(float)
    # 정류장이 하나도 없는 시군구는 '0곳'이 아니라 자료가 없는 곳으로 본다 (버스정보시스템이 이어지지 않은 지역)
    by = collections.Counter()
    for d, x in zip(dongs, v):
        by[d["sgg"]] += x
    none = sorted(s for s, x in by.items() if x == 0)
    for k, d in enumerate(dongs):
        if d["sgg"] in none:
            v[k] = np.nan
    log(f"정류장: {total:,}행 -> 겹침 뺀 {len(keep):,}곳, 경계 밖 {miss}, 자료 없는 시군구 {none}")
    return v, max(dates), {"rows": total, "kept": len(keep), "outside": miss, "none": none}


def schools(n, places):
    h, rows = table(open(one("15159184"), "rb").read())
    ix = {x: k for k, x in enumerate(h)}
    rows = [r for r in rows if r[ix["운영상태"]] == "운영"]
    out, miss = points(rows, n, places, ix["경도"], ix["위도"], lambda r: SCHOOL.get(r[ix["학교급구분"]]))
    log(f"학교: { {k: int(v.sum()) for k, v in out.items()} }, 놓지 못함 {miss}")
    return out, max(r[ix["데이터기준일자"]] for r in rows)[:7]


# ---------- 렌즈 ----------
def ratio(num, den, mul=1.0, floor=0.0):
    num, den = np.asarray(num, float), np.asarray(den, float)
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where((den > 0) & (den >= floor) & np.isfinite(num), mul * num / den, np.nan)


def grouped(num, den, key, size, mul, floor):
    """큰 단위 값 = 분자 합 ÷ 분모 합. 분자가 없는 동(자료 없음)은 분모에서도 뺀다."""
    ok = np.isfinite(num) & np.isfinite(den)
    a = np.bincount(key[ok], weights=np.asarray(num, float)[ok], minlength=size)
    b = np.bincount(key[ok], weights=np.asarray(den, float)[ok], minlength=size)
    return ratio(a, b, mul, floor)


def as_list(v, nd):
    return [rnd(x, nd) for x in np.asarray(v, float).tolist()]


def domain(v, nd, lo=5, hi=95, positive=False):
    v = v[np.isfinite(v)]
    if positive:
        v = v[v > 0]
    return [rnd(np.percentile(v, lo), nd), rnd(np.percentile(v, hi), nd)]


def main():
    world = load_json(site("world.json"))
    lenses = load_json(site("lenses.json"))
    dongs, geoms = read_dongs()
    n = len(dongs)
    sgg_i = {c["code"]: k for k, c in enumerate(world["counties"])}
    sido_i = {s["code"]: k for k, s in enumerate(world["states"])}
    if {d["sgg"] for d in dongs} != set(sgg_i) or {d["sido"] for d in dongs} != set(sido_i):
        raise ValueError("경계의 시도·시군구가 world.json 과 다름")
    ksgg = np.array([sgg_i[d["sgg"]] for d in dongs])
    ksido = np.array([sido_i[d["sido"]] for d in dongs])
    area = shapely.area(geoms) / 1e6
    places = Places(geoms)
    grid, given = fine_grid(world, dongs, geoms)

    vint = lenses["vintage"]
    f_emd = raw("population", f"jumin_age5_emd_{vint.replace('-', '')}.csv")
    rec, moved = popstats.dong_population(f_emd, dongs)
    recs = [rec[d["code"]] for d in dongs]
    pop = np.array([r["total"] for r in recs], float)
    ages = np.array([r["ages"] for r in recs], float)
    fem = np.array([r["female"] for r in recs], float)
    old, kid, w2039 = ages[:, 13:].sum(1), ages[:, :3].sum(1), fem[:, 4:8].sum(1)
    mean = [popstats.indicators(r)["mean_est"] for r in recs]
    if int(pop.sum()) != sum(v for v in lenses["cell_pop"] if v):
        raise ValueError(f"읍면동 인구 합 {int(pop.sum()):,} 이 칸 인구 합과 다름")
    log(f"인구: {int(pop.sum()):,}명 = 칸 인구 합")

    hh, hh1, hh_ok, hh_v = households(dongs)
    hh, hh1 = np.where(hh_ok, hh, np.nan), np.where(hh_ok, hh1, np.nan)
    kinds, cafe, conv, shop_v, shop_how = shops(dongs, places)
    shop = sum(kinds.values())
    med, med_v, med_miss = medical(n, places)
    stop, stop_v, stop_rep = stops(dongs, places)
    sch, sch_v = schools(n, places)
    care = med["clinic"] + med["hospital"]

    A = {"boundary": "행정동 경계 2026-10-01", "pop": f"행정안전부 주민등록 인구통계 ({vint})"}
    few = f"인구 {MIN_POP}명 미만인 동은 값을 내지 않는다."
    # 렌즈: (id, 이름, 단위, 분자, 분모, 배수, 최소 분모, 소수, 모양)
    warm = ["#fbf3d5", "#f8d58c", "#f3a55a", "#e2683a", "#b8384a", "#7a1f5c", "#3a1149"]
    blue = ["#eef3f9", "#c9d9ec", "#97b8db", "#5f90c4", "#33669f", "#183f70"]
    green = ["#f4f3e2", "#d8ebc0", "#a6d393", "#66b16d", "#318a50", "#135d39"]
    violet = ["#f5f1e6", "#e2d3e6", "#c5a8d3", "#a07cbc", "#7a51a0", "#4f2a7c"]
    teal = ["#eef6f1", "#c4e3d8", "#8fc9bd", "#55a8a2", "#2c7f82", "#135560"]
    specs = [
        dict(id="local_single", name="1인 세대", unit="%", num=hh1, den=hh, mul=100, floor=MIN_HH, nd=1, format="pct1", scale="linear", ramp=violet,
             basis="주민등록 주소지", vintage=hh_v, source=f"행정안전부 지역별(행정동) 세대원수별 주민등록 세대수 ({hh_v})",
             description="주민등록 세대 가운데 세대원이 한 사람인 세대의 비율. 주소를 옮기지 않은 사람이 있어 실제로 혼자 사는 가구(인구총조사 1인 가구)와 다르다. "
                         f"세대 {MIN_HH}곳 미만인 동은 값을 내지 않는다."),
        dict(id="local_kids", name="유소년 인구", unit="%", num=kid, den=pop, mul=100, floor=MIN_POP, nd=1, format="pct1", scale="linear", ramp=green,
             basis="주민등록 주소지", vintage=vint, source=A["pop"], description=f"0–14세 인구의 비율. {few}"),
        dict(id="local_shops", name="가게 밀도", unit="곳/km²", num=shop, den=area, mul=1, floor=0, nd=1, format="f1", scale="log", ramp=warm,
             basis="영업 중인 가게의 위치", vintage=shop_v, source=f"소상공인시장진흥공단 상가(상권)정보 ({shop_v}) · {A['boundary']}",
             description="영업 중인 상가업소 수 ÷ 행정동 경계 넓이. 음식·소매뿐 아니라 교육·수리·부동산·전문 서비스도 들어 있다. 전체 사업체 수가 아니다."),
        dict(id="local_food", name="음식점", unit="곳/천명", num=kinds["음식"], den=pop, mul=1000, floor=MIN_POP, nd=1, format="f1", scale="log", ramp=warm,
             basis="가게의 위치 (분모는 그 동의 주민등록 인구)", vintage=shop_v, source=f"소상공인시장진흥공단 상가(상권)정보 ({shop_v}) · {A['pop']}",
             description=f"음식업(주점·카페·구내식당 포함) 수 ÷ 주민등록 인구 × 1,000. 일터와 관광지처럼 사는 사람보다 오는 사람이 많은 동에서 높다. {few}"),
        dict(id="local_cafe", name="카페", unit="곳/만명", num=cafe, den=pop, mul=1e4, floor=MIN_POP, nd=1, format="f1", scale="log", ramp=warm,
             basis="가게의 위치 (분모는 그 동의 주민등록 인구)", vintage=shop_v, source=f"소상공인시장진흥공단 상가(상권)정보 ({shop_v}) · {A['pop']}",
             description=f"상권업종 '카페' 수 ÷ 주민등록 인구 × 10,000. {few}"),
        dict(id="local_conv", name="편의점", unit="곳/만명", num=conv, den=pop, mul=1e4, floor=MIN_POP, nd=1, format="f1", scale="linear", ramp=teal,
             basis="가게의 위치 (분모는 그 동의 주민등록 인구)", vintage=shop_v, source=f"소상공인시장진흥공단 상가(상권)정보 ({shop_v}) · {A['pop']}",
             description=f"상권업종 '편의점' 수 ÷ 주민등록 인구 × 10,000. {few}"),
        dict(id="local_care", name="의원·병원", unit="곳/만명", num=care, den=pop, mul=1e4, floor=MIN_POP, nd=1, format="f1", scale="linear", ramp=blue,
             basis="의료기관 소재지 (분모는 그 동의 주민등록 인구)", vintage=med_v, source=f"건강보험심사평가원 전국 병의원 및 약국 현황 ({med_v}) · {A['pop']}",
             description=f"의원·병원·종합병원·상급종합병원 수 ÷ 주민등록 인구 × 10,000. 치과·한방·요양·정신병원과 보건소는 넣지 않았다. 규모가 다른 기관을 똑같이 한 곳으로 센다. {few}"),
        dict(id="local_pharmacy", name="약국", unit="곳/만명", num=med["pharmacy"], den=pop, mul=1e4, floor=MIN_POP, nd=1, format="f1", scale="linear", ramp=blue,
             basis="약국 소재지 (분모는 그 동의 주민등록 인구)", vintage=med_v, source=f"건강보험심사평가원 전국 병의원 및 약국 현황 ({med_v}) · {A['pop']}",
             description=f"약국 수 ÷ 주민등록 인구 × 10,000. {few}"),
        dict(id="local_bus", name="버스정류장", unit="곳/km²", num=stop, den=area, mul=1, floor=0, nd=1, format="f1", scale="log", ramp=teal,
             basis="정류장 위치", vintage=stop_v, source=f"국토교통부 전국 버스정류장 위치정보 ({stop_v}) · {A['boundary']}",
             description="버스정류장 수 ÷ 행정동 경계 넓이. 여러 버스정보시스템에 겹쳐 실린 정류장(이름이 같고 좌표가 소수 넷째 자리까지 같음)은 한 번만 셌다. "
                         "길 양쪽 정류장은 따로 센다. 정류장이 하나도 실리지 않은 시군구는 0이 아니라 자료 없음이다."),
    ]
    emd_vals, new = {}, []
    lc = [k for k, o in zip(world["county"], world["owner"]) if o >= 0]
    for s in specs:
        num, den, mul, floor, nd = (s.pop(k) for k in ("num", "den", "mul", "floor", "nd"))
        v = ratio(num, den, mul, floor)
        c = grouped(num, den, ksgg, len(sgg_i), mul, floor)
        emd_vals[s["id"]] = as_list(v, nd)
        cl = as_list(c, nd)
        new.append({"id": s["id"], "group": "local", **{k: x for k, x in s.items() if k != "id"}, "higher_is": "neutral",
                    "level": "emd", "agg": "ratio", "domain": domain(v, nd, positive=s["scale"] == "log"),
                    "by_county": cl, "by_sido": as_list(grouped(num, den, ksido, len(sido_i), mul, floor), nd),
                    "coverage": rnd(sum(cl[k] is not None for k in lc) / len(lc), 4)})
    # 이미 있던 읍면동 렌즈 셋: 시도·시군구 값을 정확히(분자 합 ÷ 분모 합) 싣고, 읍면동 값은 dongs.json 에
    for lid, num, den, mul, floor, nd, how in (("density", pop, area, 1, 0, 0, "인구 합 ÷ 행정동 경계 넓이 합"), ("over65", old, pop, 100, 0, 1, "65세 이상 합 ÷ 인구 합"),
                                               ("extinction", w2039, old, 1, 0, 3, "20–39세 여성 합 ÷ 65세 이상 합")):
        L = next(x for x in lenses["lenses"] if x["id"] == lid)
        emd_vals[lid] = as_list(ratio(num, den, mul, floor), nd)
        L.update(level="emd", agg="ratio", agg_text=how, by_sgg=as_list(grouped(num, den, ksgg, len(sgg_i), mul, floor), nd),
                 by_sido=as_list(grouped(num, den, ksido, len(sido_i), mul, floor), nd))
    # 동 인구밀도는 칸 값보다 훨씬 높다(도심 3만 명/km² 이상). 읍면동으로 볼 때만 쓰는 색 범위를 따로 둔다
    dens = next(x for x in lenses["lenses"] if x["id"] == "density")
    dens["emd_text"] = "읍면동 값: 그 동의 인구 ÷ 행정동 경계 넓이"
    dens["emd_domain"] = domain(ratio(pop, area), 0, positive=True)
    lenses["groups"] = [g for g in lenses["groups"] if g["id"] != "local"]
    at = next(k for k, g in enumerate(lenses["groups"]) if g["id"] == "daily") + 1
    lenses["groups"].insert(at, GROUP)
    rest = [x for x in lenses["lenses"] if x["group"] != "local"]
    # 렌즈 막대 순서(L 글쇠)는 묶음 순서를 따른다
    order = {g["id"]: k for k, g in enumerate(lenses["groups"])}
    lenses["lenses"] = sorted(rest + new, key=lambda x: order[x["group"]])
    lenses["local"] = {"dongs": n, "levels": "읍면동 값은 data/local/dongs.json 에 있고 크게 확대했을 때 불러온다"}

    decade = np.array([[a[2 * k] + a[2 * k + 1] for k in range(8)] + [a[16:].sum()] for a in ages], int)
    rp = shapely.point_on_surface(geoms)
    ox, oy = world["origin_5179"]
    mpu = world["meters_per_unit"]
    ints = lambda v: [None if x != x else int(x) for x in np.asarray(v, float).tolist()]  # noqa: E731
    out = {
        "n": n, "vintage": vint,
        "vintages": {"pop": vint, "hh": hh_v, "shop": shop_v, "med": med_v, "stop": stop_v, "school": sch_v, "boundary": "2026-10-01"},
        "code": [d["code"] for d in dongs], "name": [d["name"] for d in dongs], "sgg": ksgg.tolist(), "sido": ksido.tolist(),
        "x": [rnd((p.x - ox) / mpu, 1) for p in rp], "y": [rnd((oy - p.y) / mpu, 1) for p in rp],
        "area": [rnd(a, 2) for a in area], "pop": ints(pop), "mean_age": [rnd(m, 1) for m in mean],
        "decades": decade.tolist(), "decade_labels": ["0–9", "10대", "20대", "30대", "40대", "50대", "60대", "70대", "80+"],
        "old": ints(old), "kid": ints(kid), "w2039": ints(w2039), "hh": ints(hh), "hh1": ints(hh1),
        "shop_kinds": SHOP_KINDS, "shops": np.column_stack([kinds[k] for k in SHOP_KINDS]).tolist(), "cafe": ints(cafe), "conv": ints(conv),
        "med_keys": ["clinic", "hospital", "care_hosp", "dental", "korean_med", "public_health", "pharmacy"],
        "med_labels": ["의원", "병원·종합병원", "요양·정신병원", "치과", "한의원·한방병원", "보건소·지소·진료소", "약국"],
        "stop": ints(stop), "school_labels": ["초등학교", "중학교", "고등학교"],
        "school": np.column_stack([sch[k] for k in ("elem", "middle", "high")]).tolist(),
        "lenses": emd_vals,
        "notes": [
            f"행정동 {n:,}개. 경계와 이름은 2026-10-01 행정동 경계를 따른다.",
            f"인구는 {vint} 말 주민등록 인구다. 경계에 없는 출장소 행은 상위 읍면에 더했다.",
            f"가게는 소상공인시장진흥공단 상가(상권)정보({shop_v})의 행정동 코드로 세고, 옛 코드는 좌표로 놓았다(놓지 못한 곳 {shop_how.get('놓지 못함', 0):,}).",
            f"의료기관·약국은 건강보험심사평가원 자료({med_v})의 좌표로 놓았다. 좌표가 없거나 경계 밖이라 뺀 곳: 의료기관 {med_miss[0]:,}, 약국 {med_miss[1]:,}.",
            f"정류장은 {stop_rep['rows']:,}행에서 겹친 것을 빼고 {stop_rep['kept']:,}곳을 셌다. 자료가 없는 시군구 {len(stop_rep['none'])}곳은 비워 두었다.",
            "좌표가 바닷가나 다리 위라 경계 밖이면 200 m 안에서 가장 가까운 동에 넣었다.",
        ],
    }
    out["med"] = np.column_stack([med[k] for k in out["med_keys"]]).tolist()
    d = check_output(os.path.join(SITE_DATA, "local"))
    os.makedirs(d, exist_ok=True)
    a = save_json(os.path.join(d, "dongs.json"), out)
    b = save_json(os.path.join(d, "grid.json"), grid)
    c = save_json(site("lenses.json"), lenses)
    log(f"dongs.json {a / 1e6:.2f} MB, grid.json {b / 1e6:.2f} MB, lenses.json {c / 1e6:.2f} MB, 출장소 등 옮긴 행 {len(moved)}")
    for L in new:
        log(f"  {L['id']:15s} 범위 {L['domain']} 시도 {min(x for x in L['by_sido'] if x is not None)}–{max(x for x in L['by_sido'] if x is not None)} 값 있는 동 {sum(x is not None for x in emd_vals[L['id']])}")


if __name__ == "__main__":
    sys.exit(main())
