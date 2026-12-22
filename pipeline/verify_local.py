"""읍면동 자료(site/data/local/, build_local.py) 검사. 원자료 없이 사이트 파일만으로 돈다. validate.py 도 같은 검사를 부른다.

실행: python pipeline/verify_local.py
"""
import os
import sys

from lib.common import load_json, site

SIZE_MB = 2.2  # 두 파일 합 (첫 화면에는 불러오지 않는다)


def checks():
    """-> [(이름, 통과, 설명)]"""
    W, L, D, G = (load_json(site(f)) for f in ("world.json", "lenses.json", "local/dongs.json", "local/grid.json"))
    n, nc, ns = D["n"], len(W["counties"]), len(W["states"])
    out = []

    bad = [k for k in ("code", "name", "sgg", "sido", "x", "y", "area", "pop", "mean_age", "decades", "old", "kid", "w2039", "hh", "hh1",
                       "shops", "cafe", "conv", "med", "stop", "school") if len(D[k]) != n]
    bad += [f"렌즈 {k}" for k, v in D["lenses"].items() if len(v) != n]
    bad += [f"census {k}" for k, v in D.get("census", {}).items() if k not in ("industries", "house_kinds") and len(v) != n]
    if len(set(D["code"])) != n:
        bad.append("행정동 코드 중복")
    bad += [D["code"][k] for k in range(n) if W["counties"][D["sgg"][k]]["code"] != D["code"][k][:5] or W["states"][D["sido"][k]]["code"] != D["code"][k][:2]][:5]
    out.append(("L1. 읍면동 배열 길이와 코드, 소속 시군구·시도가 맞음", not bad, f"{n:,}개" + (f" / 어긋남 {bad}" if bad else "")))

    bad = []
    cp = sum(v for v in L["cell_pop"] if v)
    if sum(D["pop"]) != cp:
        bad.append(f"인구 합 {sum(D['pop']):,} ≠ 칸 인구 합 {cp:,}")
    bad += [D["code"][k] for k in range(n) if sum(D["decades"][k]) != D["pop"][k] or D["hh1"][k] is not None and D["hh1"][k] > D["hh"][k]][:5]
    out.append(("L2. 읍면동 인구 합 = 칸 인구 합, 나이 합 = 인구, 1인 세대 ≤ 세대", not bad, f"{sum(D['pop']):,}명" + (f" / 어긋남 {bad}" if bad else "")))

    g, bad, seen, land = W["grid"], [], set(), 0
    if G["cols"] != g["cols"] * G["split"] or G["rows"] != g["rows"] * G["split"] or len(G["runs"]) != G["rows"]:
        bad.append("격자 크기")
    for r, row in enumerate(G["runs"]):
        c = 0
        for t in range(0, len(row), 3):
            gap, ln, d = row[t:t + 3]
            if gap < 0 or ln < 1 or not 0 <= d < n:
                bad.append(f"줄 {r}")
                break
            c += gap + ln
            land += ln
            seen.add(d)
        if c > G["cols"]:
            bad.append(f"줄 {r} 넘침")
    if len(seen) != n:
        bad.append(f"칸 없는 동 {n - len(seen)}개")
    km2 = land * W["hex_km2"] / G["split"] ** 2
    if abs(km2 / sum(D["area"]) - 1) > 0.01:
        bad.append(f"넓이 {km2:,.0f} ≠ {sum(D['area']):,.0f} km²")
    out.append(("L3. 가는 칸 격자: 모든 동에 칸이 있고 넓이가 경계 넓이와 1% 안", not bad, f"{land:,}칸 {km2:,.0f} km²" + (f" / 어긋남 {bad[:5]}" if bad else "")))

    bad, lz = [], {x["id"]: x for x in L["lenses"]}
    emd = {k for k, x in lz.items() if x.get("level") == "emd"}
    if emd != set(D["lenses"]):
        bad.append(f"렌즈 목록 {emd ^ set(D['lenses'])}")
    ratio = {"local_single": ("hh1", "hh", 100, 100), "local_kids": ("kid", "pop", 100, 500), "over65": ("old", "pop", 100, 0), "extinction": ("w2039", "old", 1, 0),
             "density": ("pop", "area", 1, 0), "local_cafe": ("cafe", "pop", 1e4, 500), "local_conv": ("conv", "pop", 1e4, 500), "local_bus": ("stop", "area", 1, 0)}
    for k in emd & set(D["lenses"]):
        x = lz[k]
        up = x.get("by_county") or x.get("by_sgg") or []
        if len(up) != nc or len(x.get("by_sido") or []) != ns:
            bad.append(f"{k} 큰 단위 값 길이")
            continue
        if k not in ratio:
            continue
        a, b, mul, floor = ratio[k]
        step = 0.501 if x["format"] == "int" else 0.051  # 실을 때의 반올림
        # 큰 단위 값이 동 값의 분자 합 ÷ 분모 합과 같은가 (넓이는 반올림해 실었으므로 1% 여유)
        for key, vals, m in (("sgg", up, nc), ("sido", x["by_sido"], ns)):
            A, B = [0.0] * m, [0.0] * m
            for i in range(n):
                if D[a][i] is not None and D[b][i] is not None:
                    A[D[key][i]] += D[a][i]
                    B[D[key][i]] += D[b][i]
            for i in range(m):
                want = mul * A[i] / B[i] if B[i] >= max(floor, 1e-9) else None
                if (want is None) != (vals[i] is None) or want is not None and abs(vals[i] - want) > step + 0.01 * abs(want):
                    bad.append(f"{k} {key} {i}: {vals[i]} ≠ {want}")
        for i in range(n):
            if floor and D[b][i] is not None and D[b][i] < floor and D["lenses"][k][i] is not None:
                bad.append(f"{k} {D['name'][i]}: 분모가 작은데 값이 있음")
    out.append(("L4. 시도·시군구 값 = 동 분자 합 ÷ 분모 합, 분모가 작은 동은 값 없음", not bad, f"렌즈 {len(emd)}개" + (f" / 어긋남 {bad[:5]}" if bad else "")))

    mb = sum(os.path.getsize(site(f)) for f in ("local/dongs.json", "local/grid.json")) / 1e6
    out.append((f"L5. 읍면동 파일 크기 합 ≤ {SIZE_MB} MB", mb <= SIZE_MB, f"{mb:.2f} MB"))
    return out


if __name__ == "__main__":
    res = checks()
    for name, ok, info in res:
        print(("통과 " if ok else "실패 ") + name + " — " + info)
    sys.exit(0 if all(ok for _, ok, _ in res) else 1)
