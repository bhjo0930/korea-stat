// 지형 타일 그림: 작은 풍경 조각(img/tiles.webp, 8×6 칸)과 땅바닥 무늬(img/ground.webp, 3×3 칸).
// 만든 법은 tools/build_tiles.py, 출처와 이용조건은 site/img/README.md. 아래 순서는 그림 파일의 칸 순서와 같아야 한다.

const COLS = 8, ROWS = 6;
const SPRITES = [['hill', 4], ['mountain', 8], ['peak', 4], ['broadleaf', 4], ['conifer', 4], ['mixed', 4], ['orchard', 2], ['wetland', 1], ['grass', 1],
  ['town', 4], ['city', 4], ['greenhouse', 2], ['bare', 2], ['wave', 4]];
const GROUNDS = ['paddy', 'field', 'grass', 'built', 'forest', 'bare', 'tidal', 'shallow', 'deep'];
const FIRST = {}, COUNT = {};
SPRITES.reduce((k, [name, n]) => { FIRST[name] = k; COUNT[name] = n; return k + n; }, 0);

let tiles = null, ground = null;

function load(url) {
  return new Promise((done) => {
    const im = new Image();
    im.onload = () => done(im);
    im.onerror = () => { console.warn('타일 그림을 불러오지 못했습니다:', url); done(null); };
    im.src = url;
  });
}

// 그림이 없어도 지도는 바탕색만으로 그려진다
export async function loadTileArt() {
  [tiles, ground] = await Promise.all([load('img/tiles.webp'), load('img/ground.webp')]);
}

function canvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  return [cv, ctx];
}

// 한 번에 많이 줄이면 거칠어지므로 반씩 줄인다
function shrink(src, w, h) {
  let cur = src, cw = src.naturalWidth || src.width, ch = src.naturalHeight || src.height;
  do {
    const nw = Math.max(w, Math.ceil(cw / 2)), nh = Math.max(h, Math.ceil(ch / 2));
    const [cv, ctx] = canvas(nw, nh);
    ctx.drawImage(cur, 0, 0, cw, ch, 0, 0, nw, nh);
    cur = cv; cw = nw; ch = nh;
  } while (cw > w || ch > h);
  return cur;
}

// 크기·빛깔마다 줄여 둔 그림. 확대하는 동안 쌓이지 않게 최근 것만 남긴다
const cache = new Map();
function kept(key, make) {
  let v = cache.get(key);
  if (v) cache.delete(key); else v = make();
  cache.set(key, v);
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  return v;
}

// 칸 한 변이 px 인 조각 묶음. tone: '' 그대로, 'foreign' 빛바랜 색(외국 땅), 'lens' 잿빛(렌즈 아래)
function sheet(px, tone) {
  return kept(`t${px}${tone}`, () => {
    const cv = shrink(tiles, COLS * px, ROWS * px);
    if (!tone) return cv;
    const [out, ctx] = canvas(cv.width, cv.height);
    ctx.drawImage(cv, 0, 0);
    ctx.globalCompositeOperation = 'color';
    ctx.globalAlpha = tone === 'lens' ? 1 : 0.8;
    ctx.fillStyle = tone === 'lens' ? '#777' : '#968c7a';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(cv, 0, 0);
    return out;
  });
}

// 조각 하나를 (x, y)를 바닥 가운데로 놓고 그린다. size 는 칸 한 변의 화소, pick 은 0..1 (모양 고르기)
export function drawSprite(ctx, name, x, y, size, pick, tone = '') {
  if (!tiles) return;
  const px = Math.max(4, Math.round(size));
  const k = FIRST[name] + Math.min(COUNT[name] - 1, Math.floor(pick * COUNT[name]));
  ctx.drawImage(sheet(px, tone), (k % COLS) * px, Math.floor(k / COLS) * px, px, px, Math.round(x - px / 2), Math.round(y - px), px, px);
}

// 바닥 무늬. period 는 무늬 한 장의 화소 크기, (px, py)는 조각의 지도 위 화소 자리: 조각이 달라도 무늬가 이어진다
export function groundPattern(ctx, name, period, px, py) {
  if (!ground) return null;
  const p = Math.max(8, Math.round(period));
  const pic = kept(`g${p}${name}`, () => {
    const k = GROUNDS.indexOf(name), c = ground.naturalWidth / 3;
    const [cut, cx] = canvas(c, c);
    cx.drawImage(ground, (k % 3) * c, Math.floor(k / 3) * c, c, c, 0, 0, c, c);
    return shrink(cut, p, p);
  });
  const pat = ctx.createPattern(pic, 'repeat');
  pat.setTransform(new DOMMatrix([1, 0, 0, 1, -(((px % p) + p) % p), -(((py % p) + p) % p)]));
  return pat;
}

// 범례 견본: 같은 그림을 CSS 배경으로 (w×h 화소 상자)
const LEGEND = { hill: 'hill', mtn: 'mountain', peak: 'peak', 'cv-forest': 'broadleaf', 'cv-conifer': 'conifer', 'cv-mixed': 'mixed', 'cv-orchard': 'orchard', 'cv-greenhouse': 'greenhouse', 'cv-built': 'town' };
const LEGEND_GROUND = { 'cv-paddy': 'paddy', 'cv-field': 'field', 'cv-tidal': 'tidal', 'cv-shallow': 'shallow', 'cv-deep': 'deep' };
export function swatchStyle(cls, w, h) {
  if (LEGEND[cls]) {
    const k = FIRST[LEGEND[cls]];
    return `background-image:url(img/tiles.webp);background-size:${COLS * w}px ${ROWS * w}px;background-position:${-(k % COLS) * w}px ${-((Math.floor(k / COLS) + 1) * w - h)}px`;
  }
  if (LEGEND_GROUND[cls]) {
    const k = GROUNDS.indexOf(LEGEND_GROUND[cls]), z = w * 1.6;
    return `background-image:url(img/ground.webp);background-size:${3 * z}px ${3 * z}px;background-position:${-(k % 3) * z - 3}px ${-Math.floor(k / 3) * z - 3}px`;
  }
  return '';
}
