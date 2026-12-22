// 읍면동 단계 (docs/SPEC_LOD.md §3, L3): 크게 확대했을 때만 불러오는 행정동 자료와 가는 칸 격자.
// 격자는 지금 칸의 반지름을 9로 나눈 가는 칸(1/81 넓이)이 드는 행정동 번호다. 화면은 두 단계로 쓴다:
//   split 3 = 작은 칸(1/9 넓이). 가운데에 겹치는 가는 칸의 동을 따른다.  split 9 = 가는 칸 그대로.
// 지금 칸 (c, r) 의 중심은 작은 칸 (3c + (r&1), 3r) 의 중심과 겹친다. 원점 여백은 지금 칸과 같다.

const SQRT3 = Math.sqrt(3);
const NB_EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const NB_ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];
const EDGE = [[0, 1], [5, 0], [4, 5], [3, 4], [2, 3], [1, 2]];
// 작은 칸에서 가는 칸으로 바꾸는 지금 칸의 화면 반지름 (CSS px)
export const FINE_RC = 52;

export async function loadLocal(world, grid) {
  const get = async (f) => {
    const r = await fetch(`data/local/${f}.json`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`local/${f}.json (${r.status})`);
    return r.json();
  };
  const [dongs, g] = await Promise.all([get('dongs'), get('grid')]);
  return new Local(dongs, g, world, grid);
}

export class Local {
  constructor(dongs, g, world, grid) {
    if (g.split !== 9 || g.cols !== grid.cols * 9 || g.rows !== grid.rows * 9 || g.runs.length !== g.rows) throw new Error('local/grid.json 이 지도 격자와 맞지 않음');
    Object.assign(this, dongs);
    this.world = world;
    this.R0 = grid.R;
    this.W0 = grid.W;
    const own = (this.own = new Int16Array(g.cols * g.rows).fill(-1));
    this.cells = new Array(this.n);  // 동마다 가는 칸의 [처음 번호, 길이, …]
    for (let k = 0; k < this.n; k++) this.cells[k] = [];
    g.runs.forEach((row, r) => {
      let c = 0;
      for (let t = 0; t < row.length; t += 3) {
        c += row[t];
        const at = r * g.cols + c, len = row[t + 1], d = row[t + 2];
        own.fill(d, at, at + len);
        this.cells[d].push(at, len);
        c += len;
      }
    });
    this.levels = { 3: this.level(3), 9: this.level(9) };
    this.byCode = new Map(this.code.map((c, k) => [c, k]));
    this.outlines = new Map();
  }

  level(split) {
    const R = this.R0 / split, W = SQRT3 * R, corner = [];
    for (let k = 0; k < 6; k++) { const a = (Math.PI / 180) * (60 * k - 30); corner.push([R * Math.cos(a), R * Math.sin(a)]); }
    return { split, R, W, corner, cols: this.world.grid.cols * split, rows: this.world.grid.rows * split };
  }

  splitFor(rc) { return rc >= FINE_RC ? 9 : 3; }

  // 칸 (c, r) 이 든 행정동 번호. 격자 밖·바다는 -1
  dong(L, c, r) {
    if (c < 0 || r < 0 || c >= L.cols || r >= L.rows) return -1;
    if (L.split === 9) return this.own[r * L.cols + c];
    const F = this.levels[9], cc = 3 * c + (r & 1);
    return cc < F.cols ? this.own[3 * r * F.cols + cc] : -1;
  }

  cx(L, c, r) { return L.W * (c + 0.5 * (r & 1)) + this.W0 / 2; }
  cy(L, r) { return 1.5 * L.R * r + this.R0; }

  // 세계 좌표 -> 칸 [c, r] (hex.js pointToCell 과 같은 반올림)
  cellAt(L, x, y) {
    const px = x - this.W0 / 2, py = y - this.R0;
    const q = ((SQRT3 / 3) * px - py / 3) / L.R, s = ((2 / 3) * py) / L.R;
    let rx = Math.round(q), rz = Math.round(s), ry = Math.round(-q - s);
    const dx = Math.abs(rx - q), dy = Math.abs(ry + q + s), dz = Math.abs(rz - s);
    if (dx > dy && dx > dz) rx = -ry - rz;
    else if (dy > dz) ry = -rx - rz;
    else rz = -rx - ry;
    return [rx + ((rz - (rz & 1)) >> 1), rz];
  }

  // 화면에 칠한 것과 같은 동을 돌려준다. 작은 칸이 바다여도 가는 칸에 동이 있으면(작은 섬) 그 동
  dongAt(x, y, split) {
    const L = this.levels[split], d = this.dong(L, ...this.cellAt(L, x, y));
    return d >= 0 || split === 9 ? d : this.dong(this.levels[9], ...this.cellAt(this.levels[9], x, y));
  }

  // 사각형과 겹칠 수 있는 칸의 범위 [c0, c1, r0, r1]
  range(L, x0, y0, x1, y1) {
    const ox = this.W0 / 2, oy = this.R0;
    return [Math.max(0, Math.floor((x0 - ox) / L.W) - 1), Math.min(L.cols - 1, Math.ceil((x1 - ox) / L.W) + 1),
      Math.max(0, Math.floor((y0 - oy) / (1.5 * L.R)) - 1), Math.min(L.rows - 1, Math.ceil((y1 - oy) / (1.5 * L.R)) + 1)];
  }

  path(ctx, L, c, r, s, ox, oy, k = 1) {
    const x = (this.cx(L, c, r) - ox) * s, y = (this.cy(L, r) - oy) * s, m = s * k, q = L.corner;
    ctx.moveTo(x + q[0][0] * m, y + q[0][1] * m);
    for (let j = 1; j < 6; j++) ctx.lineTo(x + q[j][0] * m, y + q[j][1] * m);
    ctx.closePath();
  }

  // 조각 하나에 드는 칸을 동마다 모아 칠한다. fill(d) -> 색 또는 null(칠하지 않음)
  paint(ctx, split, s, ox, oy, tw, fill) {
    const L = this.levels[split], [c0, c1, r0, r1] = this.range(L, ox, oy, ox + tw, oy + tw);
    if (L.R * s < 3) {
      // 칸이 몇 화소뿐이면 육각형 대신 이어진 칸을 띠로 칠한다
      const h = 1.5 * L.R * s;
      for (let r = r0; r <= r1; r++) {
        const y = (this.cy(L, r) - oy) * s - h / 2;
        for (let c = c0; c <= c1;) {
          const d = this.dong(L, c, r);
          let e = c + 1;
          while (e <= c1 && this.dong(L, e, r) === d) e++;
          const col = d >= 0 ? fill(d) : null;
          if (col) { ctx.fillStyle = col; ctx.fillRect((this.cx(L, c, r) - L.W / 2 - ox) * s, y, (e - c) * L.W * s + 0.6, h + 0.6); }
          c = e;
        }
      }
      return;
    }
    const by = new Map();
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const d = this.dong(L, c, r);
      if (d < 0) continue;
      const a = by.get(d);
      if (a) a.push(c, r); else by.set(d, [c, r]);
    }
    for (const [d, a] of by) {
      const col = fill(d);
      if (!col) continue;
      ctx.beginPath();
      for (let t = 0; t < a.length; t += 2) this.path(ctx, L, a[t], a[t + 1], s, ox, oy, 1.03);
      ctx.fillStyle = col;
      ctx.fill();
    }
  }

  // 경계선: 동 / 시군구 / 시도 / 바닷가로 나눠 모은다
  edges(split, s, ox, oy, tw) {
    const L = this.levels[split], [c0, c1, r0, r1] = this.range(L, ox, oy, ox + tw, oy + tw);
    const P = { dong: new Path2D(), sgg: new Path2D(), sido: new Path2D(), coast: new Path2D() };
    for (let r = r0; r <= r1; r++) {
      const nb = r & 1 ? NB_ODD : NB_EVEN;
      for (let c = c0; c <= c1; c++) {
        const d = this.dong(L, c, r);
        for (let k = 0; k < 3; k++) {
          const e = this.dong(L, c + nb[k][0], r + nb[k][1]);
          if (d === e) continue;
          const p = d < 0 || e < 0 ? P.coast : this.sido[d] !== this.sido[e] ? P.sido : this.sgg[d] !== this.sgg[e] ? P.sgg : P.dong;
          const x = (this.cx(L, c, r) - ox) * s, y = (this.cy(L, r) - oy) * s, [a, b] = EDGE[k];
          p.moveTo(x + L.corner[a][0] * s, y + L.corner[a][1] * s);
          p.lineTo(x + L.corner[b][0] * s, y + L.corner[b][1] * s);
        }
      }
    }
    return P;
  }

  // 동 하나의 테두리 (세계 좌표 선분). 고른 동과 커서 아래 동에 쓴다
  outline(d, split) {
    const key = d * 10 + split;
    if (this.outlines.has(key)) return this.outlines.get(key);
    const F = this.levels[9], L = this.levels[split], cells = [], seen = new Set();
    for (let t = 0; t < this.cells[d].length; t += 2) {
      for (let j = 0; j < this.cells[d][t + 1]; j++) {
        const i = this.cells[d][t] + j, r = Math.floor(i / F.cols), c = i - r * F.cols;
        if (split === 9) cells.push([c, r]);
        else if (r % 3 === 0 && (c - ((r / 3) & 1)) % 3 === 0) cells.push([(c - ((r / 3) & 1)) / 3, r / 3]);
      }
    }
    if (split !== 9 && !cells.length) return this.outline(d, 9);
    for (const [c, r] of cells) seen.add(r * L.cols + c);
    const segs = [];
    for (const [c, r] of cells) {
      const nb = r & 1 ? NB_ODD : NB_EVEN, x = this.cx(L, c, r), y = this.cy(L, r);
      for (let k = 0; k < 6; k++) {
        if (seen.has((r + nb[k][1]) * L.cols + c + nb[k][0])) continue;
        const [a, b] = EDGE[k];
        segs.push([x + L.corner[a][0], y + L.corner[a][1], x + L.corner[b][0], y + L.corner[b][1]]);
      }
    }
    if (this.outlines.size > 60) this.outlines.clear();
    this.outlines.set(key, segs);
    return segs;
  }

  // 동의 범위 상자 (세계 좌표)
  bounds(d) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [ax, ay, bx, by] of this.outline(d, 9)) { x0 = Math.min(x0, ax, bx); x1 = Math.max(x1, ax, bx); y0 = Math.min(y0, ay, by); y1 = Math.max(y1, ay, by); }
    return { x0, y0, x1, y1 };
  }

  place(d) {
    const w = this.world;
    return `${w.states[this.sido[d]].short || w.states[this.sido[d]].name} ${w.counties[this.sgg[d]].name}`;
  }

  siblings(d) {
    const out = [];
    for (let k = 0; k < this.n; k++) if (this.sgg[k] === this.sgg[d]) out.push(k);
    return out;
  }
}

// 동 이름표: 사람이 많은 동부터, 동의 크기 안에 들고 다른 이름표·깃발과 겹치지 않을 때만. 렌즈를 켜면 값을 한 줄 더 적는다
export function drawDongLabels(ctx, cam, local, avoid, valueText, selected) {
  const s = cam.scale, v = cam.view(), M = local.world.meters_per_unit, list = [];
  for (let d = 0; d < local.n; d++) {
    if (local.x[d] < v.x0 || local.x[d] > v.x1 || local.y[d] < v.y0 || local.y[d] > v.y1) continue;
    list.push(d);
  }
  list.sort((a, b) => (b === selected) - (a === selected) || local.pop[b] - local.pop[a]);
  const boxes = avoid.slice();
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const d of list) {
    const span = (Math.sqrt(local.area[d]) * 1000 / M) * s, val = valueText ? valueText(d) : null;
    const px = Math.min(15, Math.max(11, span / 9));
    ctx.font = `650 ${px}px "Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif`;
    const w = ctx.measureText(local.name[d]).width, h = px * (val ? 2.3 : 1.25);
    if (d !== selected && span < w * 0.62) continue;
    const [x, y] = cam.toScreen(local.x[d], local.y[d]);
    const b = { x0: x - w / 2 - 3, y0: y - h / 2 - 1, x1: x + w / 2 + 3, y1: y + h / 2 + 1 };
    if (boxes.some((o) => o.x0 < b.x1 && o.x1 > b.x0 && o.y0 < b.y1 && o.y1 > b.y0)) continue;
    boxes.push(b);
    const put = (t, dy) => { ctx.strokeText(t, x, y + dy); ctx.fillText(t, x, y + dy); };
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = 'rgba(8,12,16,0.82)';
    ctx.fillStyle = d === selected ? '#ffe08a' : '#f7fbf8';
    put(local.name[d], val ? -px * 0.55 : 0);
    if (val) {
      ctx.font = `500 ${px * 0.9}px "Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif`;
      ctx.fillStyle = '#d5e8e1';
      put(val, px * 0.62);
    }
  }
  ctx.restore();
}
