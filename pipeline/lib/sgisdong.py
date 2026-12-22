"""SGIS 행정구역 통계(가구·주택·사업체·종사자) -> 지금 행정동.

원자료: data/raw/sgis/admin/sgis_admin_15129688.zip — 공공데이터포털 15129688 'SGIS 행정구역 통계 및 경계'
(이용허락범위 제한 없음, 로그인 없이 받는다). 통계는 2024년, 동 경계는 2025년 2분기 기준이다.

경계 맞추기: SGIS 동 코드는 행정기관코드와 다르고 그 뒤 동이 합치고 나뉘었으므로, 코드가 아니라 경계가 겹치는 넓이로 옮긴다.
SGIS 동의 넓이가 지금 동 하나에 거의 다 들거나 이름이 같고 서로 대부분 겹치면 통째로 그 동의 값이고,
아니면 (경계가 바뀐 곳) 겹치는 지금 동들에 1 km 격자 인구 비율로 나눈 추정이다.

비밀보호: 원자료의 'N/A'(적은 값)는 같은 동의 합계에서 남는 몫이 1 % 이하일 때만 0 으로 보고, 더 크면 '자료 없음'으로 둔다.
"""
import collections
import csv
import io
import struct
import zipfile

import numpy as np
import shapely

FILE = ("sgis", "admin", "sgis_admin_15129688.zip")
KEY = "sgis_admin_2024"
YEAR = "2024"
BOUNDARY = "2025년 2분기 행정동 경계"
WHOLE = 0.9      # 넓이가 한 동에 이만큼 넘게 들면 통째로 옮긴다
SAME = 0.75      # 이름이 같은 동은 서로 이만큼 겹치면 같은 동으로 본다 (경계선을 그린 정밀도 차이)
SLIVER = 0.05    # 이보다 작은 몫은 경계선이 어긋난 것으로 보고 버린다
HIDDEN = 0.01    # 비공개 항목을 0 으로 볼 수 있는, 합계에서 남는 몫의 한도


def codes(prefix, count):
    return [f"{prefix}_{k:03d}" for k in range(1, count + 1)]


# 이름: (합계 항목, 나눔 항목)
PARTS = {
    "hh": ("to_ga_001", codes("ga_sd", 6)),        # 세대구성: 1·2·3·4세대, 1인, 비친족
    "kind": ("to_ho_001", codes("ho_gb", 5)),      # 다세대, 단독, 아파트, 연립, 영업용 건물 내 (주택이외 거처는 총주택에 없음)
    "area": ("to_ho_001", codes("ho_ar", 9)),      # ~20, ~40, ~60, ~85, ~100, ~130, ~165, ~230, 230 m² 초과
    "year": ("to_ho_001", codes("ho_yr", 20)),     # 1979 이전, 1980년대, 1990년대, ...
    "biz": ("to_fa_010", codes("cp_bnu", 19)),     # 11차 산업 대분류 사업체
    "emp": ("to_em_020", codes("cp_bem", 19)),     # 11차 산업 대분류 종사자
}
SINGLE = ["to_ga_002"]                             # 평균 가구원수

INDUSTRIES = ["농림어업", "광업", "제조업", "전기·가스", "수도·환경", "건설업", "도소매업", "운수·창고", "숙박·음식점", "정보통신",
              "금융·보험", "부동산업", "전문·과학·기술", "사업지원·임대", "공공행정", "교육", "보건·복지", "예술·여가", "협회·수리·개인"]
COLORS = ["#7cb342", "#8d6e63", "#5d4037", "#f9a825", "#26a69a", "#ef6c00", "#ffd54f", "#5c6bc0", "#e57373", "#29b6f6",
          "#1e88e5", "#ab47bc", "#7e57c2", "#bcaaa4", "#546e7a", "#9ccc65", "#ec407a", "#ff8a65", "#90a4ae"]


def _name(info):
    return info.filename if info.flag_bits & 0x800 else info.filename.encode("cp437").decode("cp949")


def _rings(shp):
    """폴리곤 SHP -> 레코드마다 [고리 좌표 배열]."""
    if struct.unpack("<i", shp[32:36])[0] != 5:
        raise ValueError("행정동 경계 SHP 가 폴리곤이 아님")
    out, at = [], 100
    while at < len(shp):
        size = struct.unpack(">i", shp[at + 4:at + 8])[0] * 2
        rec = memoryview(shp)[at + 8:at + 8 + size]
        kind, = struct.unpack("<i", rec[:4])
        if kind != 5:
            raise ValueError(f"빈 도형이 있음 (형 {kind})")
        parts, points = struct.unpack("<ii", rec[36:44])
        start = list(struct.unpack(f"<{parts}i", rec[44:44 + 4 * parts])) + [points]
        xy = np.frombuffer(rec, "<f8", 2 * points, 44 + 4 * parts).reshape(points, 2)
        out.append([xy[a:b] for a, b in zip(start, start[1:])])
        at += 8 + size
    return out


def _polygon(rings):
    """SHP 고리: 시계 방향은 바깥, 반대는 구멍."""
    outer, hole = [], []
    for r in rings:
        if len(r) < 4:
            continue
        x, y = r[:, 0] - r[0, 0], r[:, 1] - r[0, 1]
        signed = float(np.dot(x[:-1], y[1:]) - np.dot(x[1:], y[:-1]))
        (outer if signed < 0 else hole).append(shapely.make_valid(shapely.polygons(r)))
    g = shapely.union_all(outer)
    return shapely.difference(g, shapely.union_all(hole)) if hole else g


def _dbf(data):
    count, head, width = struct.unpack("<IHH", data[4:12])
    fields, at = [], 32
    while data[at] != 13:
        fields.append((data[at:at + 11].split(b"\0")[0].decode(), data[at + 16]))
        at += 32
    rows = []
    for k in range(count):
        rec, p, row = data[head + k * width + 1:head + (k + 1) * width], 0, {}
        for name, size in fields:
            row[name] = rec[p:p + size].decode("utf-8").strip()
            p += size
        rows.append(row)
    return rows


def load(path):
    """-> (값: {항목: {동 코드: 수 또는 None(비공개)}}, 동 코드, 동 이름, 동 도형(EPSG:5179))"""
    values = collections.defaultdict(dict)
    with zipfile.ZipFile(path) as z:
        names = {_name(i): i for i in z.infolist()}
        for n, info in names.items():
            if not n.endswith(".csv") or "중분류" in n:
                continue
            for row in csv.reader(io.TextIOWrapper(z.open(info), "cp949")):
                if len(row) < 4 or len(row[1]) != 8:
                    continue
                if row[0] != YEAR:
                    raise ValueError(f"{n}: 기준연도 {row[0]}")
                values[row[2]][row[1]] = None if row[3] == "N/A" else float(row[3])
        part = lambda ext: z.read(next(i for n, i in names.items() if "행정동 경계/" in n and n.endswith(ext)))  # noqa: E731
        table, rings = _dbf(part(".dbf")), _rings(part(".shp"))
    if len(table) != len(rings):
        raise ValueError("행정동 경계의 도형과 속성 수가 다름")
    geoms = np.array([_polygon(r) for r in rings], dtype=object)
    geoms = shapely.make_valid(shapely.simplify(geoms, 15.0, preserve_topology=True))
    return values, [r["ADM_CD"] for r in table], [r["ADM_NM"] for r in table], geoms


def _plain(name):
    return "".join(c for c in name if c not in "·.,・ 제")


def transfer(geoms, names, cur_geoms, cur_names, east, north, owner, weight):
    """SGIS 동마다 {지금 동 번호: 몫}. east·north·owner·weight 는 지금 행정동의 육지 표본점과 그 인구 무게.

    넓이로 겹침을 재서 (1) SGIS 동이 지금 동 하나에 거의 다 들면, 또는 이름이 같고 서로 대부분 겹치면 통째로 옮기고
    (2) 나머지(나뉘었거나 경계가 바뀐 곳)는 겹치는 지금 동들에 인구 비율로 나눈다.
    """
    cur = shapely.make_valid(shapely.simplify(cur_geoms, 15.0, preserve_topology=True))
    si, ci = shapely.STRtree(cur).query(geoms, predicate="intersects")
    inter = shapely.area(shapely.intersection(geoms[si], cur[ci]))
    a = inter / shapely.area(geoms)[si]      # SGIS 동 가운데 겹친 몫
    b = inter / shapely.area(cur)[ci]        # 지금 동 가운데 겹친 몫
    points = shapely.STRtree(shapely.points(east, north))
    out = []
    for s, g in enumerate(geoms):
        mine = np.nonzero((si == s) & (a >= SLIVER))[0]
        if not len(mine):
            out.append({})
            continue
        top = mine[a[mine].argmax()]
        same = _plain(names[s]) == _plain(cur_names[ci[top]]) and a[top] >= SAME and b[top] >= SAME
        if a[top] >= WHOLE or same or len(mine) == 1:
            out.append({int(ci[top]): 1.0})
            continue
        cand = ci[mine]
        hit = points.query(g, predicate="intersects")
        w = np.array([weight[hit][owner[hit] == c].sum() for c in cand])
        w = w / w.sum() if w.sum() else a[mine] / a[mine].sum()
        keep = w >= SLIVER
        out.append({int(c): float(v) for c, v in zip(cand[keep], w[keep] / w[keep].sum())})
    return out


def convert(values, dong_codes, xfer, n):
    """-> (지금 동마다의 수: {이름: 배열(n) 또는 (n, k)}, 나눠 옮긴 동 표시(n)). 모르는 값은 nan."""
    out = {}
    base = {"hh": "to_ga_001", "kind": "to_ho_001", "biz": "to_fa_010", "emp": "to_em_020"}
    got = np.zeros(n)
    split = np.zeros(n, bool)
    for s, share in enumerate(xfer):
        for c, w in share.items():
            got[c] += w
            split[c] |= w < 1
    none = got == 0

    def move(vec):
        """SGIS 동마다의 벡터 (m, k) -> 지금 동 (n, k). 더한 것 가운데 nan 이 있으면 nan."""
        a = np.zeros((n, vec.shape[1]))
        for s, share in enumerate(xfer):
            for c, w in share.items():
                a[c] += w * vec[s]
        a[none] = np.nan
        return a

    for name, tot_code in base.items():
        out[f"{name}_total"] = move(np.array([[values[tot_code].get(d, np.nan)] for d in dong_codes], float))[:, 0]
    for name, (tot_code, items) in PARTS.items():
        vec = np.zeros((len(dong_codes), len(items)))
        for s, d in enumerate(dong_codes):
            total = values[tot_code].get(d)
            row = [values[i].get(d, 0.0) for i in items]
            left = None if total is None else max(total - sum(v for v in row if v is not None), 0.0)
            zero = left is not None and left <= HIDDEN * total
            vec[s] = [(0.0 if zero else np.nan) if v is None else v for v in row]
        out[name] = move(vec)
    size = np.array([[values["to_ga_002"].get(d, np.nan) * values["to_ga_001"].get(d, np.nan)] for d in dong_codes], float)
    out["people_hh"] = move(size)[:, 0]    # 평균 가구원수 × 가구 수 = 가구원 수
    return out, split | none


def top_industry(emp, total, some_hidden=None):
    """종사자 (n, 19)·합계 -> 가장 많은 산업 번호(n). 비공개 산업이 1위일 수 있으면 nan."""
    known = np.nan_to_num(emp)
    best = known.max(1)
    if some_hidden is None:
        some_hidden = np.isnan(emp).any(1)
    hidden = some_hidden & (total - known.sum(1) >= best)
    return np.where(np.isfinite(total) & (best > 0) & ~hidden, known.argmax(1), np.nan)
