// 지형 그리기: 바다 · 갯벌 · 외국 땅 · 대한민국 땅(표고 + 피복 바탕, 피복 무늬, 기복 무늬) · 호수 · 강 · 해안 · 시군구/시도 경계 · 휴전선 · 렌즈 색.
// 화면 밖 캔버스에 512 px 조각(tile)으로 그려 두고, 이동할 때는 복사만 한다. 확대 비율이나 렌즈가 바뀌면 다시 그린다.
// 피복(기후에너지환경부 세분류 토지피복지도 도엽 통계를 칸에 나눈 값, 두 판 공용): 바탕색은 표고색과 칸의 세부 피복 비율(활엽·침엽·혼효림, 논·밭·과수원·시설재배지 …)을
// 섞은 색이고, 그 위에 대표 피복의 바닥 무늬와 작은 풍경 그림(tileart.js)을 얹는다: 숲은 활엽·침엽·혼효, 농경지는 논·밭·과수원·시설재배지, 시가지는 마을·도심.
// 도엽 통계가 닿지 않는 칸(cover_src 'esa')은 대분류 비율만 있어 종류 없는 숲·농경지 그림으로 그린다.
// 렌즈를 켜면 피복 무늬와 수면 폴리곤은 그리지 않는다 (렌즈 색을 가리지 않게). 북한·일본·중국 칸에는 피복을 칠하지 않는다.

import { EDGE_CORNERS } from '../hex.js';
import { LensScale } from './lens.js';
import { drawSprite, groundPattern } from './tileart.js';

export const STATE_COLORS = {
  '11': '#e0473c', '12': '#9a5cc4', '26': '#2f7fd6', '27': '#ff9a1f', '28': '#17a78f', '30': '#d8458f',
  '31': '#46b2e0', '36': '#f2c51a', '41': '#f4b244', '43': '#b7c43a', '44': '#4a6fcf', '47': '#c0503a',
  '48': '#3fae9f', '50': '#f2879e', '51': '#2f9a58', '52': '#d79a33',
};

const TILE = 512;

// 꼭짓점 배열 [x0, y0, x1, y1, …] 의 범위 상자
function bbox(pts) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let k = 0; k < pts.length; k += 2) { x0 = Math.min(x0, pts[k]); x1 = Math.max(x1, pts[k]); y0 = Math.min(y0, pts[k + 1]); y1 = Math.max(y1, pts[k + 1]); }
  return [x0, y0, x1, y1];
}

// 표고(m) -> 바탕색. 낮은 들은 밝은 초록, 산지는 올리브·황토, 높은 곳은 회갈색
const LAND_STOPS = [
  [0, [150, 196, 98]], [40, [140, 188, 92]], [120, [124, 172, 84]], [250, [128, 160, 80]],
  [420, [150, 154, 86]], [650, [166, 145, 94]], [900, [160, 130, 98]], [1200, [150, 132, 116]], [1700, [196, 190, 182]],
];
const FOREIGN_STOPS = [[0, [160, 166, 146]], [300, [146, 152, 134]], [800, [128, 135, 118]], [1500, [154, 160, 148]]];

// 피복 색. 대분류(cover_keys)와 세부(숲 종류·농경지 종류). 세부 비율이 있는 칸(공식 자료)은 세부 색을 섞는다.
export const COVER_RGB = {
  forest: [70, 118, 62], crop: [188, 186, 104], built: [176, 160, 152], grass: [150, 182, 104],
  wetland: [112, 156, 136], bare: [196, 184, 156], water: [96, 156, 190],
  broadleaf: [96, 144, 60], conifer: [34, 86, 66], mixed: [64, 114, 60],
  paddy: [184, 208, 92], field: [208, 180, 110], orchard: [150, 146, 58], greenhouse: [216, 216, 206], crop_other: [186, 164, 96],
};
export const CROP_RGB = { paddy: COVER_RGB.paddy, field: COVER_RGB.field, orchard: COVER_RGB.orchard, greenhouse: COVER_RGB.greenhouse };
// 세부 비율로 색을 섞을 때 쓰는 열 (forest·crop 은 세부로 나눠 섞고, crop 의 나머지는 기타재배지)
const LEAF_KEYS = ['broadleaf', 'conifer', 'mixed', 'paddy', 'field', 'orchard', 'greenhouse', 'built', 'grass', 'wetland', 'bare', 'water'];
export const LAKE_RGB = [58, 160, 180];
export const TIDAL_RGB = [148, 136, 108];
// 비취색 바다: 물가 → 대륙붕(200 m) → 비탈 → 먼바다
const SEA_RGB = { near: [58, 190, 178], shelf: [20, 152, 148], slope: [10, 116, 120], deep: [3, 74, 84] };

// 바닥 무늬의 짙기 (나머지는 표고·피복 비율을 섞은 바탕색)
const GROUND_ALPHA = { paddy: 0.72, field: 0.72, grass: 0.5, built: 0.6, forest: 0.42, bare: 0.6, tidal: 0.6, shallow: 0.3, deep: 0.45 };
// 칸 반지름이 이 화소보다 작으면 멀리 보는 그림 (산만 추려서)
const FAR_RPX = 15;
// 읍면동 단계에서 렌즈를 켰을 때 동 경계 밖(바닷가)의 물빛
const SHORE_RGB = [70, 180, 170];
// 시가지 비율이 이 값 이상인 칸은 도심 그림, 아니면 마을 그림 (연감 '지형 규칙'에 적는다)
export const CITY_SHARE = 0.5;

function ramp(stops, v) {
  if (v <= stops[0][0]) return stops[0][1].slice();
  for (let k = 1; k < stops.length; k++) {
    if (v <= stops[k][0]) {
      const [a, ca] = stops[k - 1], [b, cb] = stops[k];
      const u = (v - a) / (b - a);
      return [ca[0] + (cb[0] - ca[0]) * u, ca[1] + (cb[1] - ca[1]) * u, ca[2] + (cb[2] - ca[2]) * u];
    }
  }
  return stops[stops.length - 1][1].slice();
}

function hash(i) {
  let h = (i * 2654435761) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const css = (c, a = 1) => (a === 1 ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`);
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const gray = (c) => {
  const g = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  return [g, g, g];
};

export class TerrainRenderer {
  constructor(world, grid) {
    this.world = world;
    this.grid = grid;
    const n = grid.n;
    this.owner = Int16Array.from(world.owner);
    this.county = Int16Array.from(world.county);
    this.foreign = Uint8Array.from(world.foreign);
    this.water = Uint8Array.from(world.water);
    this.relief = Uint8Array.from(world.relief);
    this.elev = Float32Array.from(world.elev.map((v) => (v === null ? NaN : v)));
    // 수심 자료가 없는 칸(SRTM30+ 범위 밖 바다, 아주 작은 섬)은 그리기용으로만 주변 자료 칸의 거리 가중 평균을 쓴다
    // (자료에는 null 그대로). 예전에는 이웃 평균을 한 칸씩 번져 나가게 채워, 범위 경계(동경 132°)의 값이 행마다 그대로
    // 동쪽으로 끌려가 독도 동쪽에 가로 줄무늬가 생겼다. 반지름 8칸 창의 역거리 제곱 가중 평균은 행 방향 편향이 없다.
    {
      const known = this.elev.slice();
      const W = grid.W, R8 = 8;
      let gs = 0, gk = 0;
      for (let i = 0; i < n; i++) if (!Number.isNaN(known[i]) && world.owner[i] < 0 && !world.foreign[i]) { gs += known[i]; gk++; }
      const fallback = gk ? gs / gk : 0;
      for (let i = 0; i < n; i++) {
        if (!Number.isNaN(known[i])) continue;
        const r = Math.floor(i / grid.cols), c = i - r * grid.cols;
        const isSea = world.owner[i] < 0 && !world.foreign[i];
        let s = 0, k = 0;
        for (let rr = Math.max(0, r - R8); rr <= Math.min(grid.rows - 1, r + R8); rr++) {
          for (let cc = Math.max(0, c - R8); cc <= Math.min(grid.cols - 1, c + R8); cc++) {
            const j = rr * grid.cols + cc;
            const v = known[j];
            if (Number.isNaN(v)) continue;
            // 바다 칸은 바다 칸 값만 (육지 표고가 수심에 섞이지 않게)
            if (isSea && (world.owner[j] >= 0 || world.foreign[j])) continue;
            const dx = (grid.cx[j] - grid.cx[i]) / W, dy = (grid.cy[j] - grid.cy[i]) / W;
            const wgt = 1 / (1 + dx * dx + dy * dy);
            s += v * wgt;
            k += wgt;
          }
        }
        this.elev[i] = k ? s / k : isSea ? fallback : 0;
      }
    }
    this.stateCode = world.states.map((s) => s.code);
    this.stateRGB = this.stateCode.map((c) => {
      const h = parseInt(STATE_COLORS[c].slice(1), 16);
      return [(h >> 16) & 255, (h >> 8) & 255, h & 255];
    });
    // 피복: 칸별 비율(정수 %), 대표 피복, 출처(me/esa), 농경지·숲 세분, 갯벌 비율
    const keys = world.cover_keys || [];
    this.coverKeys = keys;
    this.cover = Uint8Array.from(world.cover || []);
    const cs = world.cover_share;
    this.shareKeys = cs ? cs.keys || keys : [];
    this.share = {};
    for (const k of this.shareKeys) this.share[k] = new Float32Array(n).fill(NaN);
    if (cs) {
      const lc = cs.land_cells;
      for (const k of this.shareKeys) { const a = cs[k]; for (let t = 0; t < lc.length; t++) if (a[t] != null) this.share[k][lc[t]] = a[t] / 100; }
    }
    this.coverSrc = new Uint8Array(n);   // 0 없음, 1 도엽 통계(me), 2 ESA — 번호가 아니라 kinds 이름으로 읽는다
    const srcKinds = world.cover_src ? world.cover_src.kinds || [] : [];
    if (world.cover_src && cs) world.cover_src.src.forEach((v, t) => { if (v != null) this.coverSrc[cs.land_cells[t]] = srcKinds[v] === 'me' ? 1 : 2; });
    // 옛 공개판 빌드(world.cover_meta.profile 'public', ESA 만)를 읽을 때만 참. 지금 빌드는 두 판 모두 도엽 통계
    this.coverPublic = !!(world.cover_meta && world.cover_meta.profile === 'public');
    this.coverSrcName = world.cover_src ? world.cover_src.kinds : [];
    this.crop = new Array(n).fill(null);     // 'paddy' | 'field' | 'orchard' | 'greenhouse'
    this.cropSrc = new Array(n).fill(null);  // 'me' | 'stats'
    const CK = world.crop_kind;
    if (CK) CK.cells.forEach((c, t) => {
      const k = CK.kind[t], s_ = CK.src[t];
      this.crop[c] = k == null ? null : (CK.keys ? CK.keys[k] : k);
      this.cropSrc[c] = s_ == null ? null : (CK.srcs ? CK.srcs[s_] : s_);
    });
    this.forest = new Array(n).fill(null);   // 'broadleaf' | 'conifer' | 'mixed'
    const FK = world.forest_kind;
    if (FK) FK.cells.forEach((c, t) => { this.forest[c] = FK.keys[FK.kind[t]]; });
    this.tidal = new Float32Array(n);
    if (world.tidal) world.tidal.cells.forEach((c, t) => { this.tidal[c] = world.tidal.share[t]; });
    // 수면 폴리곤(1 km² 이상)과 강의 범위 상자 (조각마다 겹치는 것만 그린다)
    this.lakes = (world.lakes || []).map((l) => ({ ...l, bb: l.rings.map(bbox).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]) }));
    this.rivers = (world.rivers || []).map((r) => ({ ...r, bb: bbox(r.pts) }));
    // 칸 바탕색
    this.base = new Array(n);
    for (let i = 0; i < n; i++) {
      const j = 1 + (hash(i) - 0.5) * 0.05;
      if (this.owner[i] >= 0 && this.water[i] === 3) this.base[i] = LAKE_RGB.slice();
      else if (this.owner[i] >= 0) this.base[i] = mul(mix(ramp(LAND_STOPS, this.elev[i]), this.coverMix(i) || ramp(LAND_STOPS, this.elev[i]), 0.62), j);
      else if (this.foreign[i]) this.base[i] = mul(ramp(FOREIGN_STOPS, this.elev[i]), j);
      else if (this.water[i] === 4) this.base[i] = mul(mix(TIDAL_RGB, SEA_RGB.near, Math.max(0, 1 - this.tidal[i]) * 0.5), j);
      else if (this.water[i] === 1) {
        const d = Math.min(1, (-this.elev[i] - 200) / 2200);
        this.base[i] = mix(SEA_RGB.slope, SEA_RGB.deep, Math.max(0, d));
      } else if (this.water[i] === 3) this.base[i] = LAKE_RGB.slice();
      else {
        const d = Math.min(1, Math.max(0, -this.elev[i] / 200));
        this.base[i] = mix(mix(SEA_RGB.near, SEA_RGB.shelf, d), TIDAL_RGB, Math.min(0.45, this.tidal[i] * 1.2));
      }
    }
    this.nb = new Int32Array(n * 6);
    for (let i = 0; i < n; i++) {
      const s = grid.neighborSlots(i);
      for (let d = 0; d < 6; d++) this.nb[i * 6 + d] = s[d];
    }
    // 음영 기복: 이웃 칸 표고로 기울기를 구해 북서쪽 빛을 받는 쪽은 밝게, 반대쪽은 어둡게
    const dirs = [[1, 0], [0.5, -0.866], [-0.5, -0.866], [-1, 0], [-0.5, 0.866], [0.5, 0.866]];
    const light = [-0.6, -0.8];
    const spacing = grid.W * world.meters_per_unit; // 이웃 중심 사이 거리 (m)
    for (let i = 0; i < n; i++) {
      const landish = this.owner[i] >= 0 || this.foreign[i];
      if (!landish) continue;
      let gx = 0, gy = 0;
      const e0 = Math.max(0, this.elev[i]);
      for (let d = 0; d < 6; d++) {
        const j = this.nb[i * 6 + d];
        const ej = j >= 0 ? Math.max(0, this.elev[j]) : e0;
        gx += (ej - e0) * dirs[d][0];
        gy += (ej - e0) * dirs[d][1];
      }
      gx /= 3 * spacing;
      gy /= 3 * spacing;
      // 빛 쪽으로 오르막이면(기울기가 빛 방향과 같으면) 그늘
      const shade = Math.max(-0.22, Math.min(0.22, -(gx * light[0] + gy * light[1]) * 3.2));
      const relief = this.relief[i];
      let c = this.base[i];
      // 산은 바위빛을 조금만 섞어 피복(숲 초록)이 남게 한다. 고봉은 더 섞는다.
      const lakeCell = this.owner[i] >= 0 && this.water[i] === 3;
      if (!lakeCell && relief >= 2 && this.owner[i] >= 0) c = mix(c, [132, 114, 88], relief === 3 ? 0.45 : 0.16);
      else if (!lakeCell && relief === 1 && this.owner[i] >= 0) c = mix(c, [150, 160, 92], 0.08);
      this.base[i] = mul(c, 1 + shade);
    }
    this.isLand = (i) => i >= 0 && (this.owner[i] >= 0 || this.foreign[i] === 1);
    // 멀리서 볼 때 산 그림을 세울 칸: 높은 칸부터, 이미 고른 칸과 맞닿지 않게. 산 칸은 모두 고른 칸이거나 그 이웃이다
    this.summit = new Uint8Array(n);
    const mts = [];
    for (let i = 0; i < n; i++) if (this.relief[i] >= 2 && this.isLand(i)) mts.push(i);
    mts.sort((a, b) => this.elev[b] - this.elev[a]);
    for (const i of mts) {
      let ok = 1;
      for (let d = 0; d < 6; d++) { const j = this.nb[i * 6 + d]; if (j >= 0 && this.summit[j]) ok = 0; }
      this.summit[i] = ok;
    }
    this.cache = new Map();
    this.old = null;
    this.key = '';
    this.lens = null;
    this.lensScale = null;
  }

  // 피복 비율로 섞은 색. 공식 칸은 세부 비율(숲 종류·농경지 종류)로, ESA 보완 칸은 대분류 비율로 (농경지는 crop_kind 색). 비율이 없으면 null
  coverMix(i) {
    let r = 0, g = 0, b = 0, t = 0;
    const add = (c, w) => { if (w > 0) { r += c[0] * w; g += c[1] * w; b += c[2] * w; t += w; } };
    const sh = this.share;
    if (this.coverSrc[i] === 1 && sh.paddy) {
      for (const k of LEAF_KEYS) add(COVER_RGB[k], sh[k][i]);
      add(COVER_RGB.crop_other, sh.crop[i] - sh.paddy[i] - sh.field[i] - sh.orchard[i] - sh.greenhouse[i]);
    } else {
      for (const k of this.coverKeys) {
        const s_ = sh[k] ? sh[k][i] : NaN;
        add(k === 'crop' && this.crop[i] ? CROP_RGB[this.crop[i]] : COVER_RGB[k], s_);
      }
    }
    return t > 0 ? [r / t, g / t, b / t] : null;
  }

  // 대표 피복의 무늬 이름: broadleaf·conifer·mixed·forest(종류 없음), paddy·field·orchard·greenhouse·crop(종류 없음), built, …
  coverKind(i) {
    const c = this.cover[i];
    if (!c) return null;
    const k = this.coverKeys[c - 1];
    if (k === 'crop') return this.crop[i] || 'crop';
    if (k === 'forest') return this.forest[i] || 'forest';
    return k;
  }

  // 범례 구간 고르기 (6단계 A4): filter(v) 가 false 인 칸은 렌즈 색을 흐리게. null 이면 모두
  setFilter(fn) {
    if (fn === this.filter) return;
    this.filter = fn;
    this.invalidate();
  }

  // 공유 그림: 캐시를 쓰지 않고 보이는 조각을 모두 그린다
  drawAll(ctx, cam, dpr) {
    this.blit(ctx, cam, dpr, cam.scale * dpr, new Map(), cam.view(), true, Infinity);
  }

  setLens(lens) {
    this.lens = lens;
    this.filter = null;
    this.lensScale = lens ? new LensScale(lens) : null;
    this.invalidate();
  }

  // 읍면동 단계: {local, split, values(동마다의 값) 또는 null, coast} 또는 null. 값이 있으면 렌즈를 작은 칸으로 칠하고, 없으면 경계만 긋는다
  setLocal(v) {
    const o = this.loc;
    if (o === v || (o && v && o.split === v.split && o.values === v.values && o.local === v.local)) return;
    this.loc = v;
    this.invalidate();
  }

  invalidate() {
    this.old = null;
    this.cache = new Map();
    this.key = '';
  }

  // 매 프레임: 보이는 조각을 그린다. 없는 조각은 시간 예산 안에서 새로 그리고, 나머지는 예전 축척 조각을 늘려 보여 준다.
  // 반환값: 아직 못 그린 조각 수 (0보다 크면 다음 프레임을 다시 요청)
  draw(ctx, cam, dpr, settled) {
    const want = cam.scale * dpr;
    if (!this.cache.size) this.s = want;
    else if (want !== this.s && settled) {
      this.old = { s: this.s, tiles: this.cache };
      this.cache = new Map();
      this.s = want;
    }
    const v = cam.view();
    const t0 = performance.now();
    if (this.old) this.blit(ctx, cam, dpr, this.old.s, this.old.tiles, v, false);
    const missing = this.blit(ctx, cam, dpr, this.s, this.cache, v, true, t0);
    if (!missing && this.old) this.old = null;
    return missing + (want !== this.s ? 1 : 0);
  }

  blit(ctx, cam, dpr, s, tiles, v, create, t0) {
    const tw = TILE / s;
    const tx0 = Math.floor(v.x0 / tw), tx1 = Math.floor(v.x1 / tw);
    const ty0 = Math.floor(v.y0 / tw), ty1 = Math.floor(v.y1 / tw);
    const k = (cam.scale * dpr) / s;
    let missing = 0;
    ctx.imageSmoothingEnabled = true;
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const id = tx + ',' + ty;
        let c = tiles.get(id);
        // 쓴 조각을 Map 의 맨 뒤로 옮긴다 (맨 앞이 가장 오래 안 쓴 조각)
        if (c && create) { tiles.delete(id); tiles.set(id, c); }
        if (!c && create) {
          if (performance.now() - t0 > 30 && tiles.size > 0) {
            missing++;
            continue;
          }
          c = this.renderTile(tx, ty, s);
          tiles.set(id, c);
        }
        if (!c) continue;
        const wx = tx * tw, wy = ty * tw;
        const sx = ((wx - cam.x) * cam.scale + cam.vw / 2) * dpr;
        const sy = ((wy - cam.y) * cam.scale + cam.vh / 2) * dpr;
        ctx.drawImage(c, Math.round(sx), Math.round(sy), Math.ceil(TILE * k) + 1, Math.ceil(TILE * k) + 1);
      }
    }
    // 조각 상한: 보이는 조각 × 1.6 + 4. 같은 축척에서 지도를 오래 옮겨도 메모리가 늘지 않게 오래 안 쓴 조각부터 버린다
    if (create && Number.isFinite(t0)) {
      const cap = Math.max(8, Math.ceil((tx1 - tx0 + 1) * (ty1 - ty0 + 1) * 1.6) + 4);
      for (const id of tiles.keys()) { if (tiles.size <= cap) break; tiles.delete(id); }
    }
    return missing;
  }

  renderTile(tx, ty, s) {
    const cv = document.createElement('canvas');
    cv.width = TILE;
    cv.height = TILE;
    const ctx = cv.getContext('2d');
    const tw = TILE / s;
    const ox = tx * tw, oy = ty * tw;
    const G = this.grid;
    const [c0, c1, r0, r1] = G.range(ox - G.W, oy - G.R * 2, ox + tw + G.W, oy + tw + G.R * 2);
    const cells = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push(r * G.cols + c);
    const rpx = G.R * s; // 칸 반지름 (px)
    const lens = this.lensScale;
    const lensVals = this.lens ? this.lens.values : null;
    const loc = this.loc, locVals = loc && lens ? loc.values : null;
    const locEdges = loc && loc.local.levels[loc.split].R * s >= 3;

    // 1. 바탕. 멀리서는 칸 가장자리의 반투명 화소가 겹치지 않아 줄로 비치므로, 이웃 칸과 0.6 px 은 겹치게 키운다
    const grow = Math.max(1.02, 1 + 0.6 / rpx);
    for (const i of cells) {
      let col = this.base[i];
      const land = this.owner[i] >= 0;
      // 읍면동 단계에서는 동 경계 안쪽만 렌즈 색을 칠하므로 바닷가 칸의 나머지는 물빛으로 둔다
      if (locVals && land) col = SHORE_RGB;
      else if (lens && land) col = mix(gray(col), [236, 232, 222], 0.35);
      ctx.beginPath();
      G.pathHex(ctx, i, s, ox, oy, grow);
      ctx.fillStyle = css(col);
      ctx.fill();
    }
    // 바닥 무늬: 대표 피복과 물의 깊이마다 한 장. 렌즈를 켜면 바다만
    this.drawGround(ctx, cells, s, ox, oy, tx, ty, rpx, !!lens);
    // 수면 폴리곤 (1 km² 이상, OpenStreetMap 대체 자료). 렌즈를 켜면 그리지 않는다
    if (!lens) this.drawLakes(ctx, s, ox, oy, tw, rpx);
    // 2. 렌즈 색
    if (locVals) {
      loc.local.paint(ctx, loc.split, s, ox, oy, tw, (d) => {
        const v = locVals[d], c = lens.rgb(v);
        return this.filter && !(c && this.filter(v)) ? 'rgb(74,76,82)' : c ? css(c) : 'rgb(158,157,153)';
      });
    } else if (lens) {
      for (const i of cells) {
        if (this.owner[i] < 0) continue;
        const v = lensVals[i];
        const c = lens.rgb(v);
        ctx.beginPath();
        G.pathHex(ctx, i, s, ox, oy, 1.02);
        const out = this.filter && !(c && this.filter(v));
        ctx.fillStyle = out ? 'rgba(70,72,78,0.82)' : c ? css(c, 0.9) : 'rgba(150,150,150,0.55)';
        ctx.fill();
        if (!c && !out && rpx > 6) { // 자료 없음: 빗금
          ctx.save();
          ctx.clip();
          ctx.strokeStyle = 'rgba(90,90,90,0.5)';
          ctx.lineWidth = 1;
          const x = (G.cx[i] - ox) * s, y = (G.cy[i] - oy) * s;
          for (let d = -rpx; d <= rpx; d += Math.max(3, rpx / 3)) {
            ctx.beginPath();
            ctx.moveTo(x + d - rpx, y + rpx);
            ctx.lineTo(x + d + rpx, y - rpx);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }
    // 칸 테두리 (아주 옅게)
    if (rpx > 5 && !locVals) {
      ctx.strokeStyle = lens ? 'rgba(40,30,20,0.10)' : 'rgba(30,40,20,0.10)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const i of cells) if (this.isLand(i)) G.pathHex(ctx, i, s, ox, oy);
      ctx.stroke();
    }
    // 3. 산줄기 (계산한 분수계, ridges.json) — 강이 그 위로 지나가게 강보다 먼저
    this.drawRidges(ctx, s, ox, oy, rpx, !!lens, tw);
    // 4. 강
    this.drawRivers(ctx, s, ox, oy, rpx, !!lens, tw);
    // 4b. 풍경 그림: 산·숲·마을. 선이 그림 뒤로 지나가 서 있는 것처럼 보인다
    this.drawScenery(ctx, cells, s, ox, oy, rpx, !!lens);
    // 5. 해안선·경계
    this.drawEdges(ctx, cells, s, ox, oy, rpx, !!lens, locEdges ? (locVals ? 'none' : 'coast') : 'all');
    if (locEdges) this.drawLocalEdges(ctx, s, ox, oy, tw, !!locVals);
    return cv;
  }

  // 바닥 무늬 이름. 외국 땅·호수 칸과 피복이 없는 칸은 null (바탕색만)
  groundKind(i) {
    if (this.owner[i] < 0) return this.foreign[i] || this.water[i] === 3 ? null : this.water[i] === 4 ? 'tidal' : this.water[i] === 1 ? 'deep' : 'shallow';
    if (this.isLakeCell(i)) return null;
    const k = this.coverKind(i);
    if (k === 'broadleaf' || k === 'conifer' || k === 'mixed') return 'forest';
    if (k === 'crop') return 'paddy';
    if (k === 'orchard' || k === 'wetland') return 'grass';
    if (k === 'greenhouse') return 'field';
    return GROUND_ALPHA[k] ? k : null;
  }

  // 같은 무늬의 칸을 한 길로 모아 한 번에 칠한다. 멀리서는 옅게 (바탕색이 읽히게), 가까이서는 또렷하게
  drawGround(ctx, cells, s, ox, oy, tx, ty, rpx, lensOn) {
    const near = Math.min(1, Math.max(0, (rpx - 7) / 9));
    if (!near) return;
    const G = this.grid;
    const groups = new Map();
    for (const i of cells) {
      if (lensOn && this.owner[i] >= 0) continue;
      const k = this.groundKind(i);
      if (!k) continue;
      let a = groups.get(k);
      if (!a) groups.set(k, (a = []));
      a.push(i);
    }
    ctx.save();
    for (const [k, list] of groups) {
      const pat = groundPattern(ctx, k, G.R * s * (k === 'deep' || k === 'shallow' ? 7 : k === 'tidal' ? 4.5 : 3.6), tx * TILE, ty * TILE);
      if (!pat) break;
      ctx.beginPath();
      for (const i of list) G.pathHex(ctx, i, s, ox, oy, 1.01);
      ctx.globalAlpha = GROUND_ALPHA[k] * near;
      ctx.fillStyle = pat;
      ctx.fill();
    }
    ctx.restore();
  }

  // 풍경 그림. 칸 번호가 위에서 아래로 늘어나므로 아래 칸의 그림이 위 칸을 가린다.
  // 멀리서는 산과 고봉만 추려서 크게(summit), 확대하면 구릉·숲·과수원·시설재배지·시가지·습지·나지까지. 렌즈를 켜면 기복만 옅은 잿빛으로
  drawScenery(ctx, cells, s, ox, oy, rpx, lensOn) {
    if (this.loc && lensOn && this.loc.values) return; // 읍면동 색 위에는 칸 그림을 얹지 않는다
    const G = this.grid;
    const near = rpx >= FAR_RPX;
    ctx.save();
    if (lensOn) ctx.globalAlpha = 0.3;
    for (const i of cells) {
      const x = (G.cx[i] - ox) * s + (hash(i + 11) - 0.5) * rpx * 0.22, y = (G.cy[i] - oy) * s + (hash(i + 13) - 0.5) * rpx * 0.16;
      const h = hash(i + 5);
      const put = (name, dx, dy, size, tone = '') => drawSprite(ctx, name, x + dx * rpx, y + dy * rpx, size * rpx, h, tone);
      if (!this.isLand(i)) {
        // 먼바다에 드문드문 물결
        if (near && !lensOn && this.water[i] === 1 && hash(i + 7) < 0.05) { ctx.globalAlpha = 0.55; put('wave', 0, 0.4, 1); ctx.globalAlpha = 1; }
        continue;
      }
      if (this.isLakeCell(i)) continue;
      const rl = this.relief[i];
      const tone = lensOn ? 'lens' : this.foreign[i] ? 'foreign' : '';
      if (rl >= 2 && (near || this.summit[i])) put(rl === 3 ? 'peak' : 'mountain', 0, near ? 0.78 : 1.1, near ? 1.95 : 3.1, tone);
      else if (rl === 1 && near) put('hill', 0, 0.42, 1.6, tone);
      if (!near || lensOn || this.owner[i] < 0) continue;
      const k = this.coverKind(i);
      if (k === 'forest' || k === 'broadleaf' || k === 'conifer' || k === 'mixed') {
        // 산은 그림 자체가 숲이라 종류를 알리는 나무만 아래 귀퉁이에 작게
        const kind = k === 'forest' ? 'broadleaf' : k;
        if (rl >= 2) put(kind, h < 0.5 ? -0.42 : 0.42, 0.86, 0.85);
        else if (rl === 1) put(kind, h < 0.5 ? -0.3 : 0.3, 0.72, 1.05);
        else put(kind, 0, 0.55, 1.45);
      } else if (k === 'built') put(this.share.built && this.share.built[i] >= CITY_SHARE ? 'city' : 'town', 0, rl ? 0.8 : 0.66, rl ? 1.3 : 1.65);
      else if (k === 'greenhouse') put('greenhouse', 0, 0.6, 1.4);
      else if (k === 'orchard') put('orchard', 0, 0.55, 1.35);
      else if (k === 'wetland' || k === 'grass' || k === 'bare') put(k, 0, 0.5, 1.25);
    }
    ctx.restore();
  }

  // 산줄기 자료 (ridges.json, 없으면 그리지 않음). 꼭짓점마다 굵기 몫(0..1)을 미리 셈한다:
  // 표고가 높을수록 굵게, 다른 선과 닿지 않는 끝은 가늘게 뺀다 (신여지도 판의 붓 리본을 옮겨 왔다)
  setRidges(R) {
    this.ridges = [];
    if (R && Array.isArray(R.lines)) {
      const cell = 12, idx = new Map();
      const key = (x, y) => Math.floor(x / cell) + ':' + Math.floor(y / cell);
      R.lines.forEach((l, li) => { for (let q = 0; q < l.pts.length; q += 2) { const k = key(l.pts[q], l.pts[q + 1]); let a = idx.get(k); if (!a) idx.set(k, (a = [])); a.push(li, l.pts[q], l.pts[q + 1]); } });
      const touches = (li, x, y) => {
        const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const a = idx.get((cx + dx) + ':' + (cy + dy));
          if (!a) continue;
          for (let q = 0; q < a.length; q += 3) if (a[q] !== li && Math.hypot(a[q + 1] - x, a[q + 2] - y) < 10) return true;
        }
        return false;
      };
      R.lines.forEach((l, li) => {
        const n = l.pts.length / 2;
        if (n < 2) return;
        const z = l.z || [];
        let zmin = 1e9, zmax = -1e9;
        for (const v of z) { if (v < zmin) zmin = v; if (v > zmax) zmax = v; }
        const len = new Float32Array(n);
        for (let k = 1; k < n; k++) len[k] = len[k - 1] + Math.hypot(l.pts[2 * k] - l.pts[2 * k - 2], l.pts[2 * k + 1] - l.pts[2 * k - 1]);
        const total = len[n - 1] || 1;
        const j0 = touches(li, l.pts[0], l.pts[1]), j1 = touches(li, l.pts[2 * n - 2], l.pts[2 * n - 1]);
        const taper = Math.min(total * 0.45, 46);
        const f = new Float32Array(n);
        for (let k = 0; k < n; k++) {
          const zk = z[k] ?? zmin;
          const rel = zmax > zmin ? (zk - zmin) / (zmax - zmin) : 0.5;
          const abs = Math.min(1, Math.max(0, (zk - 120) / 1100));
          let w = 0.5 + 0.5 * (0.45 * rel + 0.55 * abs);
          if (!j0) w *= 0.25 + 0.75 * Math.min(1, len[k] / taper);
          if (!j1) w *= 0.25 + 0.75 * Math.min(1, (total - len[k]) / taper);
          f[k] = w;
        }
        this.ridges.push({ t: l.t, pts: l.pts, n, f, bb: l.bb || bbox(l.pts) });
      });
    }
    this.invalidate();
  }

  // 산줄기 한 줄을 굵기가 변하는 띠로 ctx 경로에 더한다 (조각 좌표)
  ridgeRibbon(ctx, r, s, ox, oy, wpx) {
    const { pts, n, f } = r;
    const L = new Float32Array(2 * n), Rt = new Float32Array(2 * n);
    for (let k = 0; k < n; k++) {
      const x = (pts[2 * k] - ox) * s, y = (pts[2 * k + 1] - oy) * s;
      const a = k > 0 ? k - 1 : k, b = k < n - 1 ? k + 1 : k;
      let tx = pts[2 * b] - pts[2 * a], ty = pts[2 * b + 1] - pts[2 * a + 1];
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      const hw = Math.max(0.2, wpx * f[k]) / 2;
      L[2 * k] = x - ty * hw; L[2 * k + 1] = y + tx * hw;
      Rt[2 * k] = x + ty * hw; Rt[2 * k + 1] = y - tx * hw;
    }
    ctx.moveTo(L[0], L[1]);
    for (let k = 1; k < n; k++) ctx.lineTo(L[2 * k], L[2 * k + 1]);
    for (let k = n - 1; k >= 0; k--) ctx.lineTo(Rt[2 * k], Rt[2 * k + 1]);
    ctx.closePath();
  }

  // 산줄기: 큰 분수계(3)·큰 줄기(2)는 전국 화면부터, 고을 줄기(1)는 조금 확대하면, 작은 줄기(0)는 많이 확대하면.
  // 렌즈를 켜면 옅게 (렌즈 색을 가리지 않게)
  drawRidges(ctx, s, ox, oy, rpx, lensOn, tw) {
    if (!this.ridges || !this.ridges.length) return;
    const show = [rpx >= 10, rpx >= 3.6, true, true];
    const wid = [Math.max(1, rpx * 0.1), Math.max(1.2, rpx * 0.13), Math.max(1.8, rpx * 0.15), Math.max(2.6, rpx * 0.2)];
    // 가까이서는 풍경 그림과 다투지 않게 옅게
    const alpha = [0.6, 0.7, 0.85, 0.95].map((x) => x * (lensOn ? 0.45 : rpx >= 20 ? 0.6 : 1));
    const m = 8;
    for (let t = 0; t <= 3; t++) {
      if (!show[t]) continue;
      const list = this.ridges.filter((r) => r.t === t && !(r.bb[2] < ox - m || r.bb[0] > ox + tw + m || r.bb[3] < oy - m || r.bb[1] > oy + tw + m));
      if (!list.length) continue;
      // 밝은 테두리 (산 무늬·숲 위에서도 선이 읽히게), 그 위에 짙은 밤색 띠
      for (const [grow, fill] of [[1, `rgba(246,232,200,${0.45 * alpha[t]})`], [0, `rgba(66,42,24,${alpha[t]})`]]) {
        ctx.beginPath();
        for (const r of list) this.ridgeRibbon(ctx, r, s, ox, oy, wid[t] + grow * Math.max(1.4, rpx * 0.08));
        ctx.fillStyle = fill;
        ctx.fill();
      }
    }
  }

  isLakeCell(i) { return this.owner[i] >= 0 && this.water[i] === 3; }

  // 강: 국가하천은 전국 화면부터 (대권역 본류는 굵게), 지방하천(20 km 이상)은 확대했을 때만
  drawRivers(ctx, s, ox, oy, rpx, lensOn, tw) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const showLocal = rpx >= 8;
    const m = 4;
    const vis = this.rivers.filter((rv) => (rv.tier === 1 || showLocal) && rv.bb[2] >= ox - m && rv.bb[0] <= ox + tw + m && rv.bb[3] >= oy - m && rv.bb[1] <= oy + tw + m);
    const width = (rv) => (rv.main ? Math.max(1.7, rpx * 0.16) : rv.tier === 1 ? Math.max(1.1, rpx * 0.12) : Math.max(0.7, rpx * 0.07));
    for (const pass of [0, 1]) {
      for (const rv of vis) {
        if (pass === 0 && rv.tier === 2) continue; // 지방하천은 밝은 테두리 없이 가늘게
        const p = rv.pts;
        ctx.beginPath();
        ctx.moveTo((p[0] - ox) * s, (p[1] - oy) * s);
        for (let k = 2; k < p.length; k += 2) ctx.lineTo((p[k] - ox) * s, (p[k + 1] - oy) * s);
        const ww = width(rv);
        if (pass === 0) {
          ctx.strokeStyle = lensOn ? 'rgba(255,255,255,0.45)' : 'rgba(225,240,250,0.5)';
          ctx.lineWidth = ww + Math.max(0.8, rpx * 0.06);
        } else {
          ctx.strokeStyle = lensOn ? 'rgba(40,110,170,0.8)' : rv.tier === 2 ? 'rgba(52,122,184,0.85)' : '#3d85c2';
          ctx.lineWidth = ww;
        }
        ctx.stroke();
      }
    }
  }

  // 수면 폴리곤: 짝홀 규칙으로 섬(구멍)을 남긴다
  drawLakes(ctx, s, ox, oy, tw, rpx) {
    const m = 2;
    ctx.save();
    ctx.lineJoin = 'round';
    for (const l of this.lakes) {
      if (l.bb[2] < ox - m || l.bb[0] > ox + tw + m || l.bb[3] < oy - m || l.bb[1] > oy + tw + m) continue;
      const path = new Path2D();
      for (const r of l.rings) {
        path.moveTo((r[0] - ox) * s, (r[1] - oy) * s);
        for (let k = 2; k < r.length; k += 2) path.lineTo((r[k] - ox) * s, (r[k + 1] - oy) * s);
        path.closePath();
      }
      ctx.fillStyle = css(LAKE_RGB);
      ctx.fill(path, 'evenodd');
      if (rpx > 4) {
        ctx.strokeStyle = 'rgba(40,90,130,0.55)';
        ctx.lineWidth = Math.max(0.6, rpx * 0.03);
        ctx.stroke(path);
      }
    }
    ctx.restore();
  }

  // 읍면동 단계의 경계선: 바닷가(렌즈를 켰을 때) · 읍면동 · 시군구 · 시도 순으로 굵어진다
  drawLocalEdges(ctx, s, ox, oy, tw, coast) {
    const { local, split } = this.loc, P = local.edges(split, s, ox, oy, tw), k = Math.min(2, Math.max(1, (this.grid.R * s) / 60));
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const line = (p, color, w) => { ctx.strokeStyle = color; ctx.lineWidth = w * k; ctx.stroke(p); };
    if (coast) line(P.coast, 'rgba(255,255,255,0.75)', 1.4);
    line(P.dong, coast ? 'rgba(255,255,255,0.55)' : 'rgba(20,24,14,0.45)', coast ? 0.9 : 2.2);
    if (!coast) line(P.dong, 'rgba(255,250,228,0.8)', 0.9);
    line(P.sgg, 'rgba(20,18,14,0.75)', 3);
    line(P.sgg, 'rgba(255,246,214,0.95)', 1.3);
    line(P.sido, 'rgba(20,18,14,0.9)', 4.6);
    line(P.sido, '#ffd978', 2);
    ctx.restore();
  }

  // mode: 'all' 전부, 'coast' 해안선과 휴전선만(읍면동 경계를 따로 그릴 때), 'none' 휴전선만
  drawEdges(ctx, cells, s, ox, oy, rpx, lensOn, mode = 'all') {
    const G = this.grid;
    const own = this.owner, cnty = this.county;
    const corner = G.corner;
    const seg = (i, d, inset) => {
      const [a, b] = EDGE_CORNERS[d];
      const cx = (G.cx[i] - ox) * s, cy = (G.cy[i] - oy) * s;
      const k = s * (1 - inset);
      return [cx + corner[a][0] * k, cy + corner[a][1] * k, cx + corner[b][0] * k, cy + corner[b][1] * k];
    };
    ctx.lineCap = 'round';
    // 해안선: 육지 칸과 바다 칸 사이 (모래빛)
    ctx.beginPath();
    for (const i of cells) {
      if (!this.isLand(i) || (mode === 'none' && this.owner[i] >= 0)) continue;
      for (let d = 0; d < 6; d++) {
        const j = this.nb[i * 6 + d];
        if (j >= 0 && !this.isLand(j)) {
          const [x0, y0, x1, y1] = seg(i, d, 0);
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
        }
      }
    }
    ctx.strokeStyle = lensOn ? 'rgba(255,255,255,0.7)' : 'rgba(236,224,180,0.85)';
    ctx.lineWidth = Math.max(1, rpx * 0.09);
    ctx.stroke();
    // 시군구 경계 (확대했을 때만)
    if (rpx >= 11 && mode === 'all') {
      ctx.beginPath();
      for (const i of cells) {
        if (own[i] < 0) continue;
        for (let d = 0; d < 3; d++) { // 한 변을 한 번만
          const j = this.nb[i * 6 + d];
          if (j >= 0 && own[j] === own[i] && cnty[j] !== cnty[i]) {
            const [x0, y0, x1, y1] = seg(i, d, 0);
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
          }
        }
      }
      // 짙은 밑선 위에 밝은 점선: 초록·산 무늬 위에서도 읽히게
      ctx.strokeStyle = lensOn ? 'rgba(20,20,20,0.35)' : 'rgba(40,34,20,0.35)';
      ctx.lineWidth = Math.max(1.5, rpx * 0.09);
      ctx.stroke();
      ctx.setLineDash([Math.max(3, rpx * 0.3), Math.max(2, rpx * 0.16)]);
      ctx.strokeStyle = lensOn ? 'rgba(255,255,255,0.75)' : 'rgba(255,246,214,0.8)';
      ctx.lineWidth = Math.max(1, rpx * 0.05);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // 시도 경계: 칸마다 자기 쪽 안으로 들인 띠를 시도 색으로 (양쪽 색이 나란히 보인다)
    const band = Math.max(1.2, rpx * 0.15);
    const inset = Math.min(0.2, (band / 2 + 0.5) / rpx);
    for (const i of cells) {
      const o = own[i];
      if (o < 0 || mode !== 'all') continue;
      let path = null;
      for (let d = 0; d < 6; d++) {
        const j = this.nb[i * 6 + d];
        if (j >= 0 && own[j] === o) continue;
        if (!path) path = new Path2D();
        const [x0, y0, x1, y1] = seg(i, d, inset);
        path.moveTo(x0, y0);
        path.lineTo(x1, y1);
      }
      if (path) {
        ctx.strokeStyle = css(this.stateRGB[o], lensOn ? 0.75 : 0.9);
        ctx.lineWidth = band;
        ctx.stroke(path);
      }
    }
    // 시도 사이의 경계선 (가운데 짙은 선)
    ctx.beginPath();
    for (const i of cells) {
      if (own[i] < 0 || mode !== 'all') continue;
      for (let d = 0; d < 3; d++) {
        const j = this.nb[i * 6 + d];
        if (j >= 0 && own[j] >= 0 && own[j] !== own[i]) {
          const [x0, y0, x1, y1] = seg(i, d, 0);
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
        }
      }
    }
    ctx.strokeStyle = 'rgba(30,24,18,0.8)';
    ctx.lineWidth = Math.max(1, rpx * 0.05);
    ctx.stroke();
    // 휴전선: 대한민국 칸과 외국 땅(북한) 칸이 맞닿은 변
    ctx.beginPath();
    for (const i of cells) {
      if (own[i] < 0) continue;
      for (let d = 0; d < 6; d++) {
        const j = this.nb[i * 6 + d];
        if (j >= 0 && this.foreign[j] === 1) {
          const [x0, y0, x1, y1] = seg(i, d, 0);
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
        }
      }
    }
    const lw = Math.max(1.5, rpx * 0.12);
    ctx.strokeStyle = 'rgba(120,20,20,0.9)';
    ctx.lineWidth = lw + 1.5;
    ctx.stroke();
    ctx.setLineDash([lw * 1.6, lw * 1.2]);
    ctx.strokeStyle = '#f6efe0';
    ctx.lineWidth = lw;
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
