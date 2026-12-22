// 자개 아이콘: 한 장의 그림(img/icons.webp, 10×10 칸)에서 칸을 골라 쓴다. 이모지는 쓰지 않는다.
// 그림의 출처와 만드는 법: img/README.md. 칸 순서는 tools/build_icons.py 의 NAMES 와 같아야 한다.
// HTML 에서는 ico('rice'), DOM 노드로는 icoEl('rice'), 캔버스에는 drawIcon(ctx, 'rice', x, y, 크기).

const COLS = 10;
export const ICON_NAMES = [
  'map', 'people', 'purse', 'factory', 'house', 'gradcap', 'field', 'rice', 'gear', 'coin',
  'flask', 'mask', 'search', 'book', 'share', 'help', 'layers', 'link', 'image', 'warning',
  'rank', 'pin', 'gate', 'funnel', 'emblem', 'crowd', 'growth', 'cradle', 'elder', 'hourglass',
  'globe', 'medal', 'coins', 'envelope', 'briefcase', 'hall', 'care', 'trophy', 'robot', 'ship',
  'solo', 'key', 'train', 'stethoscope', 'dust', 'heart', 'diploma', 'ruler', 'pray', 'lotus',
  'pine', 'tractor', 'paddy', 'city', 'pagoda', 'storm', 'laurel', 'atom', 'mountain', 'pavilion',
  'plant', 'anchor', 'dam', 'pickaxe', 'cooling', 'coal', 'gas', 'oil', 'turbine', 'solar',
  'wind', 'crane', 'plane', 'station', 'seal', 'cow', 'pig', 'refinery', 'molecule', 'ingot',
  'chip', 'car', 'shipyard', 'export', 'helmet', 'star', 'rhombus', 'compass', 'plus', 'minus',
  'close', 'backpack', 'docs', 'truck', 'fence', 'roadrail', 'pyramid', 'clock', 'download', 'twin',
];
const INDEX = new Map(ICON_NAMES.map((n, k) => [n, k]));

export const GROUP_ICON = { people: 'people', living: 'purse', industry: 'factory', daily: 'house', local: 'pin', learn: 'gradcap', land: 'field' };
export const YIELD_ICON = { food: 'rice', production: 'gear', gold: 'coin', science: 'flask', culture: 'mask' };
export const LENS_ICON = {
  density: 'crowd', growth: 'growth', fertility: 'cradle', over65: 'elder', extinction: 'hourglass', foreign: 'globe', veterans: 'medal',
  gdp_pc: 'coins', wage: 'envelope', employment: 'briefcase', fiscal: 'hall', assistance: 'care',
  top_industry: 'trophy', manufacturing_share: 'robot', export_pc: 'ship',
  single: 'solo', owner: 'key', long_commute: 'train', doctors: 'stethoscope', pm25: 'dust', health: 'heart',
  local_single: 'solo', local_kids: 'cradle', local_shops: 'purse', local_food: 'rice', local_cafe: 'pavilion', local_conv: 'coin',
  local_care: 'stethoscope', local_pharmacy: 'flask', local_bus: 'roadrail',
  local_hh1: 'solo', local_hhsize: 'people', local_apt: 'city', local_detached: 'house', local_oldhouse: 'clock', local_smallhouse: 'key',
  local_biz: 'hall', local_jobs: 'briefcase', local_mfg: 'robot', local_industry: 'trophy',
  degree: 'diploma', academies: 'ruler', religion: 'pray', religion_top: 'lotus',
  forest: 'pine', cropland: 'tractor', paddy_share: 'paddy', built: 'city', heritage: 'pagoda', disaster: 'storm',
};
export const REPORT_ICON = { population: 'people', over65: 'elder', extinction: 'hourglass', ...YIELD_ICON };
export const KIND_ICON = {
  world_heritage: 'laurel', knowledge: 'gradcap', national_park: 'mountain', heritage_cluster: 'pavilion',
  industrial_national: 'plant', port: 'anchor', dam: 'dam', mine: 'pickaxe', nuclear: 'cooling',
  power_coal: 'coal', power_gas: 'gas', power_oil: 'oil', power_hydro: 'turbine', power_solar: 'solar', power_wind: 'wind',
  trade_port: 'crane', airport: 'plane', station: 'station', gi: 'seal', rice: 'rice', cattle: 'cow', pigs: 'pig',
  ind_c19: 'refinery', ind_c20: 'molecule', ind_c24: 'ingot', ind_c26: 'chip', ind_c30: 'car', ind_c31: 'shipyard', export_hub: 'export',
};
// 렌즈 아이콘: 새 렌즈에 아직 그림이 없으면 묶음 그림으로
export const lensIcon = (l) => LENS_ICON[l.id] || GROUP_ICON[l.group] || 'map';

const pos = (k) => `--ix:${k % COLS};--iy:${Math.floor(k / COLS)}`;

// 장식 그림이라 화면 낭독기에는 읽히지 않는다 (뜻은 늘 옆의 글이 전한다)
export function ico(name, cls = '') {
  const k = INDEX.get(name);
  return k === undefined ? '' : `<i class="ico${cls ? ' ' + cls : ''}" style="${pos(k)}" aria-hidden="true"></i>`;
}
export function icoEl(name, cls = '') {
  const e = document.createElement('i'), k = INDEX.get(name);
  e.className = 'ico' + (cls ? ' ' + cls : '');
  e.setAttribute('aria-hidden', 'true');
  if (k !== undefined) { e.style.setProperty('--ix', k % COLS); e.style.setProperty('--iy', Math.floor(k / COLS)); }
  return e;
}

let sheet = null, cell = 0;
// 캔버스용 그림을 미리 받는다. 실패해도 지도는 뜬다 (아이콘 자리만 비고, 배지의 모양과 색은 남는다)
export function loadIcons(url = 'img/icons.webp') {
  return new Promise((done) => {
    const im = new Image();
    im.onload = () => { sheet = im; cell = im.naturalWidth / COLS; done(true); };
    im.onerror = () => { console.warn('아이콘 그림을 불러오지 못했습니다:', url); done(false); };
    im.src = url;
  });
}

// 작은 크기로 바로 줄이면 거칠어지므로 반씩 줄여 두고 다시 쓴다 (이름·화소 크기마다 한 번)
const cache = new Map();
function scaled(name, px) {
  const key = name + px;
  if (cache.has(key)) return cache.get(key);
  const k = INDEX.get(name);
  let src = sheet, sx = (k % COLS) * cell, sy = Math.floor(k / COLS) * cell, s = cell;
  for (;;) {
    const t = s / 2 > px ? Math.ceil(s / 2) : px;
    const cv = document.createElement('canvas');
    cv.width = cv.height = t;
    const c = cv.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(src, sx, sy, s, s, 0, 0, t, t);
    if (t === px) { cache.set(key, cv); return cv; }
    src = cv; sx = sy = 0; s = t;
  }
}

export function drawIcon(ctx, name, cx, cy, size) {
  if (!sheet || !INDEX.has(name)) return;
  const z = ctx.getTransform().a || 1;
  const px = Math.max(4, Math.round(size * z));
  ctx.drawImage(scaled(name, px), cx - size / 2, cy - size / 2, size, size);
}
