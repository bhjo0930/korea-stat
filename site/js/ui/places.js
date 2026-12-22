// 글로 읽는 지도 — 캔버스에 닿지 못하는 화면 낭독기·글쇠 사용자를 위한 목록 (#places).
// 지도 한 줄 설명, 켠 렌즈의 높은·낮은 도시 다섯씩, 시도 → 도시 단추. 신여지도 판의 고을 목록을 옮겨 왔다.
// innerHTML 을 쓰지 않고 노드로 짓는다 (자료 글자가 그대로 글자로만 들어간다).

import { ensureValues, valueWithUnit } from '../render/lens.js';

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'onclick') el.addEventListener('click', v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k);
  return el;
}

const int = (v) => Math.round(v).toLocaleString('ko-KR');

export class Places {
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('places');
    if (!this.el) return;
    this.lensBox = h('section', { 'aria-live': 'polite' });
    // 건너뛰기 링크: 주소(#places)를 바꾸지 않고 목록의 제목으로 초점만 옮긴다 (해시는 지도 상태가 쓴다)
    const skip = document.querySelector('a.skip');
    if (skip) skip.addEventListener('click', (e) => { e.preventDefault(); const t = document.getElementById('places-title'); if (t) t.focus(); });
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); app.canvas.focus(); } });
    this.build();
  }

  focusPanel() {
    requestAnimationFrame(() => {
      const p = document.getElementById('panel');
      if (!p || p.hidden) return;
      const t = p.querySelector('h2') || p;
      if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
      t.focus({ preventScroll: true });
    });
  }

  btn(label, fn) {
    return h('button', { type: 'button', onclick: () => { fn(); this.focusPanel(); } }, label);
  }

  build() {
    const a = this.app, w = a.world;
    const land = w.owner.reduce((n, o) => n + (o >= 0 ? 1 : 0), 0);
    const states = a.states.map((s) => {
      const cities = (s.cities || []).map((id) => a.cityById.get(id)).filter(Boolean).sort((x, y) => (y.population || 0) - (x.population || 0));
      return h('li', null,
        h('h3', null, this.btn(s.name, () => a.selectState(s.code, true)),
          h('small', null, ` ${s.population != null ? int(s.population) + '명' : '인구 자료 없음'} · 도시 ${cities.length}곳`)),
        h('ul', { class: 'cities' }, cities.map((c) => h('li', null, this.btn(c.name, () => a.selectCity(c.id, true)),
          h('small', null, c.population != null ? ` ${int(c.population)}명` : ' 인구 자료 없음')))));
    });
    this.el.replaceChildren(
      h('h2', { tabindex: '-1', id: 'places-title' }, '도시 목록 — 지도를 글로 읽기'),
      h('p', null, `대한민국을 넓이 ${w.hex_km2 != null ? w.hex_km2.toFixed(1) : '–'} km² 육각 칸 ${int(land)}개로 나눈 지도입니다. 시도 ${a.states.length}곳, 도시 ${a.cities.length}곳이 있고, 렌즈 ${a.lenses.lenses.length}개로 통계를 칸에 칠해 볼 수 있습니다. 기준 시점은 ${a.nation.vintage ?? '자료 없음'}입니다. 아래 단추를 누르면 그 도시나 시도의 패널이 열립니다.`),
      h('p', null, this.btn('전국 패널 열기', () => a.showNation()), ' ',
        h('button', { type: 'button', onclick: () => a.search.open() }, '이름으로 찾기'), ' ',
        h('button', { type: 'button', onclick: () => a.almanac.open() }, '연감(규칙·출처) 열기'), ' ',
        h('button', { type: 'button', onclick: () => a.canvas.focus() }, '지도로 돌아가기')),
      this.lensBox,
      h('h2', null, '시도와 도시'),
      h('ul', { class: 'states' }, states));
    this.update();
  }

  // 렌즈가 바뀔 때 main.js 가 부른다
  update() {
    if (!this.el) return;
    const a = this.app, lens = a.lens, box = this.lensBox;
    box.replaceChildren(h('h2', null, '렌즈'));
    if (!lens) { box.append(h('p', null, '지금은 렌즈를 켜지 않았습니다 (지형). 렌즈는 화면 아래 렌즈 막대에서 고르거나 L 글쇠로 넘깁니다.')); return; }
    box.append(h('p', null, `켠 렌즈: ${lens.name}${lens.unit ? ' (' + lens.unit + ')' : ''}. ${lens.description || ''}`));
    const vals = ensureValues(lens, a.world);
    const rows = a.cities.map((c) => ({ c, v: vals[c.cell] })).filter((r) => r.v != null);
    const none = a.cities.length - rows.length;
    const pick = (c) => this.btn(c.name, () => a.selectCity(c.id, true));
    const tbl = (cap, list) => h('table', null, h('caption', null, cap),
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, '도시'), h('th', { scope: 'col' }, '값'))),
      h('tbody', null, list.map((r) => h('tr', null, h('th', { scope: 'row' }, pick(r.c)), h('td', null, valueWithUnit(r.v, lens))))));
    if (lens.format !== 'cat' && rows.length) {
      rows.sort((x, y) => y.v - x.v);
      box.append(tbl('값이 높은 도시 다섯 (도시 중심 칸의 값)', rows.slice(0, 5)), tbl('값이 낮은 도시 다섯', rows.slice(-5).reverse()));
    } else if (rows.length) {
      const cnt = new Map();
      for (const r of rows) { const t = valueWithUnit(r.v, lens); cnt.set(t, (cnt.get(t) || 0) + 1); }
      box.append(h('table', null, h('caption', null, '도시 중심 칸의 값으로 센 도시 수'),
        h('tbody', null, [...cnt.entries()].sort((x, y) => y[1] - x[1]).map(([t, n]) => h('tr', null, h('th', { scope: 'row' }, t), h('td', null, `${n}곳`))))));
    }
    box.append(h('p', null, none ? `중심 칸에 값이 없는 도시 ${none}곳은 자료 없음입니다.` : '모든 도시의 중심 칸에 값이 있습니다.'));
  }
}
