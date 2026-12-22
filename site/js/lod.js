// 단계별 지역 표시 (docs/SPEC_LOD.md).
// 렌즈마다 자료의 고유 단위(level)와 합치는 규칙(agg)이 있고, 지도 배율로 표시 단위(시도·시군구·칸·읍면동)를 고른다.
// 표시 단위가 고유 단위보다 크면 합칠 수 있을 때만 합치고, 작으면 쪼개지 않는다(고유 단위 그대로).
// 빌드가 큰 단위 값을 실은 렌즈(by_sido·by_sgg: 분자 합 ÷ 분모 합)는 그 값을 쓰고, 국가유산(건수 합)과 토지피복(육지 넓이 가중 평균)은 여기서 합친다.

export const LEVEL_KO = { sido: '시도', sgg: '시군구', emd: '읍면동', hex: '칸', point: '지점' };
const RANK = { sido: 0, sgg: 1, emd: 2, hex: 3, point: 4 };

// 표시 단위. 'emd' 는 읍면동 자료(js/local.js)를 불러와 작은 칸으로 그린다
export const VIEW_LEVELS = ['sido', 'sgg', 'hex', 'emd'];
const VR = Object.fromEntries(VIEW_LEVELS.map((k, i) => [k, i]));
// 지금 칸의 화면 반지름(CSS px) 문턱. 오르내릴 때 깜박이지 않게 문턱마다 ±10% 이력을 둔다
export const LOD_THRESHOLDS = [6.8, 17, 24];
const HYST = 0.1;

export function levelForRc(rc, prev) {
  const T = LOD_THRESHOLDS;
  let k = 0;
  while (k < T.length && rc >= T[k]) k++;
  const p = VIEW_LEVELS.indexOf(prev);
  if (p >= 0 && p !== k) {
    const lo = p === 0 ? -Infinity : T[p - 1] * (1 - HYST);
    const hi = p === T.length ? Infinity : T[p] * (1 + HYST);
    if (rc >= lo && rc < hi) k = p;
  }
  return VIEW_LEVELS[k];
}

// 빌드가 lens.level·lens.agg 를 쓰기 전(L2 전)의 칸 값 렌즈 단위. 시군구 값(by_county) 렌즈는 시군구다.
const LAND_META = {
  density: { level: 'emd', agg: 'ratio' },
  over65: { level: 'emd', agg: 'ratio' },
  extinction: { level: 'emd', agg: 'ratio' },
  pm25: { level: 'point', agg: 'area_mean' },
  heritage: { level: 'point', agg: 'sum' },
  forest: { level: 'hex', agg: 'area_mean' },
  cropland: { level: 'hex', agg: 'area_mean' },
  paddy_share: { level: 'hex', agg: 'area_mean' },
  built: { level: 'hex', agg: 'area_mean' },
};

// 지금 자료로 정확히 합칠 수 있는 셈법. 없으면 합치지 않는다
const HOW = {
  heritage: { kind: 'sum', text: '건수 합' },
  forest: { kind: 'area_mean', text: '육지 넓이 가중 평균' },
  cropland: { kind: 'area_mean', text: '육지 넓이 가중 평균' },
  paddy_share: { kind: 'area_mean', text: '육지 넓이 가중 평균' },
  built: { kind: 'area_mean', text: '육지 넓이 가중 평균' },
};

// 건수 합 렌즈의 구간: 합친 단위가 커지면 구간 경계를 곱한다 (국가유산 시군구 중앙값 3건, 시도 중앙값 80건)
const SUM_FACTOR = { sgg: 2, sido: 16 };

// raw: lenses.json 의 렌즈 기록. isCounty: 시군구 값(by_county) 렌즈인지
export function lensLod(raw, isCounty) {
  const m = LAND_META[raw.id] || {};
  // level 은 빌드가 쓰는 고유 단위(L2). 사이트 자료에 실린 가장 가는 단위(avail)는 시군구 값 렌즈면 시군구, 칸 값 렌즈면 칸이다
  const level = RANK[raw.level] != null ? raw.level : isCounty ? 'sgg' : m.level || 'hex';
  const avail = isCounty ? 'sgg' : 'hex';
  return { level, avail, agg: raw.agg || (isCounty ? null : m.agg || null), how: isCounty ? null : HOW[raw.id] || null };
}

// 표시 단위 문맥: 칸마다 시도·시군구 번호, 육지 넓이(km²), 칸 인구
export function lodContext({ owner, county, landFrac, hexKm2, cellPop, stateNames, countyNames }) {
  const n = owner.length, area = new Float64Array(n);
  for (let i = 0; i < n; i++) area[i] = owner[i] >= 0 ? hexKm2 * (landFrac[i] || 0) : 0;
  return { owner, county, area, pop: cellPop || null, n, stateNames: stateNames || [], countyNames: countyNames || [], cache: new WeakMap() };
}

// 읍면동 값이 있는 렌즈인가 (빌드가 level 을 적는다)
const hasEmd = (raw) => raw.level === 'emd';

function binLabels(breaks, unit) {
  const out = [], u = unit || '';
  const rng = (a, b) => (a === b ? `${a}${u}` : `${a}–${b}${u}`);
  out.push(rng(0, breaks[0] - 1));
  for (let k = 1; k < breaks.length; k++) out.push(rng(breaks[k - 1], breaks[k] - 1));
  out.push(`${breaks[breaks.length - 1]}${u} 이상`);
  return out;
}

// 표시 단위 view 에서 칠할 값. values: 고유 값을 칸에 펼친 배열(두 판의 ensureValues·lensValues).
// 반환: { view, shown(실제로 칠한 단위), native(고유 단위), aggregated, values, how, note, bins(건수 합의 새 구간) }
export function lodView(raw, values, isCounty, ctx, view) {
  const meta = lensLod(raw, isCounty);
  const native = meta.level, avail = meta.avail;
  let per = ctx.cache.get(raw);
  if (!per) ctx.cache.set(raw, (per = {}));
  if (per[view]) return per[view];
  const base = { view, native, agg: meta.agg, how: meta.how, aggregated: false, values, shown: avail, note: '', bins: null };
  if (view === 'emd') {
    const D = ctx.local;
    if (!D) return { ...base, note: ctx.localFailed ? '읍면동 자료를 불러오지 못함' : '읍면동 자료를 불러오는 중' };
    if (D.lenses[raw.id]) return (per[view] = { ...base, shown: 'emd', emd: D.lenses[raw.id], domain: raw.emd_domain || null, note: raw.emd_text || '' });
    // 시군구까지만 공표된 렌즈: 동 경계 모양으로 칠하되 값은 시군구 값 그대로
    if (isCounty) return (per[view] = { ...base, emd: D.sgg.map((k) => raw.by_county[k]), note: '시군구까지만 공표된 자료 — 시군구 값 그대로' });
    base.note = `${LEVEL_KO[avail]}보다 잘게 나누지 않음 — ${LEVEL_KO[avail]} 값 그대로`;
    return (per[view] = base);
  }
  const pre = view === 'sido' ? raw.by_sido : view === 'sgg' && !isCounty ? raw.by_sgg : null;
  if (pre) {
    const key = view === 'sido' ? ctx.owner : ctx.county, out = new Array(ctx.n).fill(null);
    for (let i = 0; i < ctx.n; i++) if (ctx.owner[i] >= 0) out[i] = pre[key[i]];
    return (per[view] = { ...base, aggregated: true, shown: view, values: out, groupValues: pre, groupKey: key, missingCells: 0, note: `${LEVEL_KO[view]} 값 (${raw.agg_text || '분자 합 ÷ 분모 합'})` });
  }
  if (VR[view] >= VR[avail]) {
    base.note = hasEmd(raw) && isCounty ? (view === 'hex' ? '더 확대하면 읍면동 값' : '') : VR[view] > VR[avail] ? `${LEVEL_KO[avail]}보다 잘게 나누지 않음 — ${LEVEL_KO[avail]} 값 그대로` : '';
    return (per[view] = base);
  }
  if (!meta.how) {
    base.note = `${LEVEL_KO[view]} 합산은 아직 없음 — ${LEVEL_KO[avail]} 값 그대로`;
    return (per[view] = base);
  }
  const key = view === 'sido' ? ctx.owner : ctx.county;
  let G = 0;
  for (let i = 0; i < ctx.n; i++) if (ctx.owner[i] >= 0 && key[i] + 1 > G) G = key[i] + 1;
  const num = new Float64Array(G), den = new Float64Array(G), cnt = new Int32Array(G), miss = new Int32Array(G);
  const kind = meta.how.kind;
  for (let i = 0; i < ctx.n; i++) {
    if (ctx.owner[i] < 0) continue;
    const g = key[i], v = values[i];
    if (v == null || !Number.isFinite(v)) miss[g]++;
    else if (kind === 'sum') { num[g] += v; cnt[g]++; }
    else { num[g] += v * ctx.area[i]; den[g] += ctx.area[i]; cnt[g]++; }
  }
  const gv = new Array(G).fill(null);
  for (let g = 0; g < G; g++) {
    if (!cnt[g]) continue;
    if (kind === 'sum') gv[g] = num[g];
    else if (den[g] > 0) gv[g] = num[g] / den[g];
  }
  const out = new Array(ctx.n).fill(null);
  for (let i = 0; i < ctx.n; i++) if (ctx.owner[i] >= 0) out[i] = gv[key[i]];
  let missing = 0;
  for (let g = 0; g < G; g++) missing += miss[g];
  const r = { ...base, aggregated: true, shown: view, values: out, groupValues: gv, groupKey: key, missingCells: missing };
  r.note = `${LEVEL_KO[view]} 합산 (${meta.how.text})${missing ? ` · 값 없는 칸 ${missing}개는 빼고 셈` : ''}`;
  if (kind === 'sum' && Array.isArray(raw.breaks) && raw.breaks.length) {
    const f = SUM_FACTOR[view] || 1;
    const breaks = raw.breaks.map((b) => b * f);
    r.bins = { breaks, labels: binLabels(breaks, raw.unit), domain: [0, breaks[breaks.length - 1]] };
  }
  return (per[view] = r);
}

// 칸 i 가 든 표시 단위의 이름 (합쳐 보일 때만)
export function lodPlace(v, ctx, i) {
  if (!v || !v.aggregated || i < 0 || ctx.owner[i] < 0) return '';
  if (v.shown === 'sido') return ctx.stateNames[ctx.owner[i]] || '';
  const s = ctx.stateNames[ctx.owner[i]] || '', c = ctx.countyNames[ctx.county[i]] || '';
  return [s, c].filter(Boolean).join(' ');
}

// 범례 한 줄: "단위: 읍면동 · 보기: 시도 합산 (…)"
export function lodCaption(v) {
  if (!v) return '';
  const shown = v.aggregated ? `${LEVEL_KO[v.shown]} 합산` : LEVEL_KO[v.shown];
  return `단위: ${LEVEL_KO[v.native]} · 보기: ${shown}`;
}

// 합쳐 보일 때 단위별 값 목록 [{name, value}] (값 없는 단위는 뺀다). 범례 요약·접근성 글에 쓴다
export function lodGroups(v, ctx) {
  if (!v || !v.aggregated) return [];
  const seen = new Map();
  for (let i = 0; i < ctx.n; i++) {
    if (ctx.owner[i] < 0) continue;
    const g = v.groupKey[i];
    if (!seen.has(g)) seen.set(g, i);
  }
  const out = [];
  for (const [g, i] of seen) if (v.groupValues[g] != null) out.push({ name: lodPlace(v, ctx, i), value: v.groupValues[g] });
  return out;
}
