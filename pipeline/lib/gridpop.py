"""SGIS 1 km 격자 인구 -> 칸 표본점 가중치.

원자료: data/raw/sgis/stat_pop_2024_1k.zip — SGIS 자료신청(로그인 필요)으로 받은 격자통계(인구), 2024년 등록센서스.
격자 코드는 좌표를 담는다: '다사5265' = 100 km 칸 글자 두 개(동서·남북, '가' = 700 km·1300 km 부터 100 km 씩)
+ 그 안의 km 좌표(동 52, 북 65). EPSG:5179. SGIS 1 km 격자 경계 107,680칸의 왼쪽 아래 좌표와 모두 같음을 확인했다.
작은 값은 비밀보호 처리되어 있다(0 또는 5). 여기서는 인구수가 아니라 칸에 나누는 비율로만 쓴다.
"""
import csv
import io
import zipfile

import numpy as np

FILE = ("sgis", "stat_pop_2024_1k.zip")
KEY = "sgis_grid_pop_2024"
ITEM = "to_in_001"          # 총인구
LETTERS = "가나다라마바사아"
EAST0, NORTH0 = 700_000, 1_300_000


def cell_index(code):
    """격자 코드 -> (동, 북) km 번호. 왼쪽 아래 좌표 = 번호 × 1000 m."""
    if len(code) != 6 or code[0] not in LETTERS or code[1] not in LETTERS or not code[2:].isdigit():
        raise ValueError(f"SGIS 1 km 격자 코드 형식 오류: {code!r}")
    return (EAST0 // 1000 + 100 * LETTERS.index(code[0]) + int(code[2:4]),
            NORTH0 // 1000 + 100 * LETTERS.index(code[1]) + int(code[4:6]))


def load(path):
    """압축 안의 CSV(cp949, 열: 년도·격자·항목·값)에서 총인구만 읽는다 -> {(동, 북): 인구}."""
    pop = {}
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            for row in csv.reader(io.TextIOWrapper(z.open(info), "cp949")):
                if len(row) < 4 or row[2] != ITEM:
                    continue
                k = cell_index(row[1])
                if k in pop:
                    raise ValueError(f"격자가 두 번 나옴: {row[1]}")
                pop[k] = float(row[3])
    if not pop:
        raise ValueError(f"{path}: 총인구({ITEM}) 행이 없음")
    return pop


def point_weights(pop, east, north):
    """EPSG:5179 점마다 그 점이 든 1 km 격자의 인구 (격자 자료에 없으면 0). 표본점 넓이가 같으므로 비율로 쓰면 된다."""
    ix = np.floor(np.asarray(east) / 1000).astype(np.int64)
    iy = np.floor(np.asarray(north) / 1000).astype(np.int64)
    keys = ix * 10_000 + iy
    have = np.array(sorted(x * 10_000 + y for x, y in pop), np.int64)
    val = np.array([pop[(int(k // 10_000), int(k % 10_000))] for k in have], float)
    pos = np.minimum(np.searchsorted(have, keys), len(have) - 1)
    return np.where(have[pos] == keys, val[pos], 0.0)
