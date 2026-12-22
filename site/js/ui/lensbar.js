// 렌즈 선택(왼쪽 레일, 좁은 화면에서는 아래 띠)과 범례. 묶음 단추를 누르면 옆 서랍에 그 묶음의 렌즈 목록이 열린다.

import { LensScale, formatValue } from '../render/lens.js';
import { CITY_SHARE } from '../render/terrain.js';
import { swatchStyle } from '../render/tileart.js';
import { lodCaption } from '../lod.js';
import { ico, GROUP_ICON, lensIcon } from './icons.js';

export const TERRAIN_KEY = [
  ['#8cbc5c', '평지'], ['#86ad57', '구릉', 'hill'], ['#a3916a', '산', 'mtn'], ['#d9d6cf', '고봉', 'peak'],
  ['#64904a', '활엽수림', 'cv-forest'], ['#2c5a46', '침엽수림', 'cv-conifer'], ['#4b7546', '혼효림', 'cv-mixed'],
  ['#b8d05c', '논', 'cv-paddy'], ['#d0b46e', '밭', 'cv-field'], ['#9b9440', '과수원', 'cv-orchard'], ['#d8d8ce', '시설재배지', 'cv-greenhouse'],
  ['#b0a098', '시가지', 'cv-built'],
  ['#3aa0b4', '호수·저수지'], ['#94886c', '갯벌', 'cv-tidal'],
  ['#2fb3aa', '연안', 'cv-shallow'], ['#065a64', '먼바다', 'cv-deep'], ['#949c86', '외국 땅'],
];
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const LOD_OPTS = [['auto', '배율 따라'], ['sido', '시도'], ['sgg', '시군구'], ['hex', '칸'], ['emd', '읍면동']];

export class LensBar {
  constructor(app) {
    this.app = app;
    this.bar = document.getElementById('lensbar');
    this.legend = document.getElementById('legend');
    this.openGroup = null;
    this.render();
    // 범례 접기: 넓은 화면은 펼친 채로(shut 이면 접힘), 좁은 화면은 제목 한 줄로 접힌 채로(open 이면 펼침) 시작한다
    this.legend.addEventListener('click', (e) => {
      if (!e.target.closest('h5')) return;
      this.legend.classList.toggle('open');
      this.legend.classList.toggle('shut');
      this.markFold();
    });
    window.addEventListener('resize', () => this.markFold());
    this.bar.addEventListener('click', (e) => {
      const g = e.target.closest('[data-group]');
      if (g) {
        const id = g.dataset.group;
        this.openGroup = this.openGroup === id ? null : id;
        this.render();
        return;
      }
      if (e.target.closest('[data-shut]')) return this.closeDrawer();
      const b = e.target.closest('[data-lens]');
      if (!b) return;
      // 지형으로 돌아가거나 좁은 화면에서 고르면 서랍을 닫아 지도를 보인다
      if (!b.dataset.lens || window.innerWidth <= 700) this.openGroup = null;
      app.setLens(b.dataset.lens || null);
    });
  }

  closeDrawer() {
    if (!this.openGroup) return false;
    const id = this.openGroup, inside = this.bar.contains(document.activeElement);
    this.openGroup = null;
    this.render();
    if (inside) { const b = this.bar.querySelector(`[data-group="${id}"]`); if (b) b.focus({ preventScroll: true }); }
    return true;
  }

  markFold() {
    const b = this.legend.querySelector('h5 .fold');
    if (!b) return;
    const p = this.legend.querySelector('h5 ~ *');
    b.setAttribute('aria-expanded', String(!!p && getComputedStyle(p).display !== 'none'));
  }

  render() {
    const L = this.app.lenses, cur = this.app.lens ? this.app.lens.id : null;
    const top = this.bar.querySelector('.drawer ul') ? this.bar.querySelector('.drawer ul').scrollTop : 0, was = this.shown;
    let html = `<div class="rail"><button data-lens="" class="lb ${cur ? '' : 'on'}" aria-pressed="${!cur}">${ico('map')}<span>지형</span></button>`;
    let drawer = '';
    for (const g of L.groups) {
      const items = L.lenses.filter((x) => x.group === g.id);
      if (!items.length) continue;
      const open = this.openGroup === g.id;
      const has = items.some((x) => x.id === cur);
      html += `<button data-group="${esc(g.id)}" class="grp ${open ? 'open' : ''} ${has ? 'has' : ''}" aria-expanded="${open}" title="${esc(items.map((x) => x.name).join(', '))}">${ico(GROUP_ICON[g.id] || 'map')}<span>${esc(g.name)}</span></button>`;
      if (open) {
        drawer = `<div class="drawer" role="group" aria-label="${esc(g.name)} 렌즈"><p class="dh">${esc(g.name)} <small>렌즈 ${items.length}종</small><button type="button" class="x" data-shut aria-label="렌즈 목록 닫기">${ico('close')}</button></p>
          <ul>${items.map((l) => `<li><button data-lens="${esc(l.id)}" class="lb ${l.id === cur ? 'on' : ''}" aria-pressed="${l.id === cur}" title="${esc(l.description)}">${ico(lensIcon(l))}<span>${esc(l.name)}<small>${esc(l.unit || '범주')}</small></span></button></li>`).join('')}</ul></div>`;
      }
    }
    // 다시 그려도 키보드 초점이 같은 단추에 남게
    const f = this.bar.contains(document.activeElement) ? document.activeElement.dataset : null;
    this.bar.innerHTML = html + '</div>' + drawer;
    if (f) { const b = this.bar.querySelector(f.group ? `[data-group="${f.group}"]` : f.lens !== undefined ? `[data-lens="${f.lens}"]` : '[data-shut]'); if (b) b.focus({ preventScroll: true }); }
    document.body.classList.toggle('drawer-open', !!drawer);
    this.shown = this.openGroup;
    const ul = this.bar.querySelector('.drawer ul');
    if (ul && was === this.openGroup) ul.scrollTop = top;
  }

  update() {
    const a = this.app, lens = a.lens;
    this.render();
    const fold = '<button type="button" class="fold" aria-label="범례 접기·펼치기"></button>';
    if (!lens) {
      const w = a.world.tables.relief;
      const W = a.world;
      // 숲 종류(활엽·침엽·혼효)가 없는 자료(옛 빌드)는 숲 한 칸으로 적는다
      const key = W.forest_kind ? TERRAIN_KEY : TERRAIN_KEY.filter(([, , k]) => !['cv-conifer', 'cv-mixed'].includes(k)).map((x) => (x[2] === 'cv-forest' ? ['#567f4a', '숲', 'cv-forest'] : x));
      // 피복 출처 글은 world.cover_meta.legend (빌드가 숫자를 넣어 만든다)
      const cover = W.cover_meta && W.cover_meta.legend ? `<p class="src">${esc(W.cover_meta.legend)}</p>` : '';
      this.legend.innerHTML = `<h5>${ico('map')}<span>지형</span>${fold}</h5>
        <ul class="steps key">${key.map(([c, t, k]) => `<li><i class="pic" style="background-color:${c};${k ? swatchStyle(k, 24, 16) : ''}"></i>${t}</li>`).join('')}
        <li><i class="dmz"></i>휴전선</li><li><i class="river"></i>국가하천</li>${a.ridges ? '<li title="SRTM30+ 표고와 물줄기로 계산한 분수계 (고유 이름 없음)"><i class="ridge"></i>산줄기</li>' : ''}
        <li><i class="road"></i>고속국도</li><li title="확대하면 나온다"><i class="road2"></i>일반국도</li><li><i class="rail"></i>철도</li></ul>
        <details class="lsrc"><summary>기준·출처</summary><p class="src">도로: 국가교통정보센터 전국표준노드링크 (2026-11-11), 일반국도는 확대 시 · 철도 선 — 초안: Natural Earth 1:10m, 공식 철도망으로 교체 예정</p>
        <p>기복: 칸 안 표고 표준편차 ${w[1].rule.match(/\d+/)[0]} m↑ 구릉, ${w[2].rule.match(/\d+/)[0]} m↑ 산, 평균 1,000 m↑ 고봉. 바탕색은 피복 비율을 섞은 색, 바닥 무늬와 그림은 칸의 대표 피복(확대 시, 산 칸의 숲 종류는 아래 귀퉁이에 작게). 시가지는 비율 ${CITY_SHARE * 100}% 이상이면 도심, 아니면 마을 그림. 멀리서는 산 그림을 추려 크게 그린다. 그림의 모양은 상징이고 실제 풍경이 아니다.</p>
        ${this.restrictNote()}${cover}
        <p class="src">호수·저수지: <b>대체 자료</b> © OpenStreetMap 기여자 (ODbL) · 강: WAMIS 하천 유로선 (지방하천은 확대 시) · 갯벌: 해양수산부 ${a.world.tidal ? esc(a.world.tidal.year) : ''}년 제작</p>
        ${a.ridges ? `<p class="src">산줄기: SRTM30+ 표고와 WAMIS 물줄기로 계산한 분수계. 물줄기를 건너지 않는 선이고, 대간·정맥 같은 고유 이름은 붙이지 않는다 (교과서의 산맥과 다르다).</p>` : ''}
        <p class="src">SRTM30+ · 행정동 경계 2026-10-01 · Natural Earth (국경·철도)</p></details>`;
      this.markFold();
      return;
    }
    // 배율에 따라 합쳐 보이면 범례도 그 값(건수 합이면 새 구간)으로 (docs/SPEC_LOD.md L1)
    const vl = a.viewLens || lens, V = a.lodV;
    const sc = new LensScale(vl);
    const steps = sc.legend(formatValue);
    const discrete = lens.scale === 'bins' || lens.scale === 'category';
    const scaleName = { log: '로그', linear: '선형', diverging: `발산(${esc(lens.center)} 중심)`, bins: `구간 ${esc(lens.ramp.length)}단계`, category: '범주' }[lens.scale];
    const dir = { good: ' · 높을수록 좋음', bad: ' · 낮을수록 좋음' }[lens.higher_is] || '';
    this.legend.innerHTML = `<h5>${ico(lensIcon(lens))}<span>${esc(lens.name)} <small>${esc(lens.unit)}</small></span>${fold}</h5>
      ${V ? `<p class="lod"><span>${esc(lodCaption(V))}</span><select data-lod aria-label="보기 단위">${LOD_OPTS.map(([k, t]) => `<option value="${k}"${a.lodMode === k ? ' selected' : ''}>${t}</option>`).join('')}</select>${V.note ? `<br><small>${esc(V.note)}</small>` : ''}</p>` : ''}
      ${discrete ? `<ul class="steps fsteps ${lens.scale === 'category' ? 'cat' : ''}" aria-label="범례 구간 고르기">${steps.map((s, k) => `<li data-k="${s.k ?? k}" tabindex="0" role="button" aria-pressed="false"><i style="background:${esc(s.color)}"></i>${esc(s.label)}</li>`).join('')}</ul>`
        : `<div class="fbar" tabindex="0" role="group" aria-label="범례 구간 고르기: 왼쪽·오른쪽 화살표로 구간, Esc 로 풀기"><div class="bar" style="background:linear-gradient(90deg,${steps.map((s) => esc(s.color)).join(',')})"></div><div class="selr" hidden></div></div>
           <div class="ticks">${steps.map((s) => `<span>${esc(s.label)}</span>`).join('')}</div>`}
      <p class="fhint">눈금을 가리키거나 끌면 그 구간의 칸만 색이 남는다${discrete ? ' (키보드: 항목에서 Enter)' : ' (놓으면 풀림 · 키보드: 화살표, Esc)'}</p>
      <p><i class="na"></i> 자료 없음 · 척도 ${scaleName}${dir}</p>
      <p class="basis">기준 <b>${esc(lens.vintage ?? a.lenses.vintage)}</b> · 어디서 센 값: <b>${esc(lens.basis ?? '–')}</b></p>
      <p>${esc(lens.description)}</p>
      ${lens.units_note ? `<p class="unitnote">${esc(lens.units_note)}</p>` : ''}
      <p class="src">${esc(lens.source)}</p>${this.restrictNote(lens.id)}`;
    const sel = this.legend.querySelector('[data-lod]');
    if (sel) sel.addEventListener('change', () => a.setLodMode(sel.value));
    this.bindFilter(vl, sc);
    this.markFold();
  }

  // 이용조건 경고 (sources.json restrictions, 감사 02): 지형은 늘, 렌즈는 그 렌즈의 출처에 제한 자료가 있을 때
  restrictNote(lensId) {
    const S = this.app.sources;
    if (!S || !S.restrictions) return '';
    const keys = lensId ? ((S.attribution && S.attribution.lenses[lensId]) || []) : null;
    const rs = S.restrictions.filter((r) => !keys || keys.includes(r.key));
    return rs.map((r) => `<p class="restrict sm" role="note">${ico('warning')}${esc(r.short)} <small>(연감 › 출처)</small></p>`).join('');
  }

  // 범례 구간 고르기: 마우스는 가리키거나 끄는 동안만, 터치는 누르면 남고 두 번 누르면 풀린다
  bindFilter(lens, sc) {
    const a = this.app;
    const set = (fn) => { a.terrain.setFilter(fn); a.requestDraw(); };
    let lastTouchUp = 0;
    const dbl = (e) => e.pointerType !== 'mouse' && performance.now() - lastTouchUp < 380;
    const bar = this.legend.querySelector('.fbar');
    if (bar) {
      const selr = bar.querySelector('.selr');
      const tAt = (e) => { const r = bar.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
      const seg = (t) => { const k = Math.min(4, Math.floor(t * 5)); return [k / 5, (k + 1) / 5]; };
      const apply = (t0, t1) => {
        selr.hidden = false;
        selr.style.left = `${t0 * 100}%`;
        selr.style.width = `${Math.max(1, (t1 - t0) * 100)}%`;
        set((v) => { const t = sc.t(v); if (t == null) return false; const u = Math.min(1, Math.max(0, t)); return u >= t0 - 1e-9 && u <= t1 + 1e-9; });
      };
      const clear = () => { selr.hidden = true; set(null); };
      let drag = null;
      bar.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (dbl(e)) { lastTouchUp = 0; drag = null; return clear(); }
        bar.setPointerCapture(e.pointerId);
        drag = tAt(e);
        apply(...seg(drag));
      });
      bar.addEventListener('pointermove', (e) => {
        const t = tAt(e);
        if (drag != null) {
          const [p0, p1] = seg(drag), [q0, q1] = seg(t);
          apply(Math.min(p0, q0), Math.max(p1, q1));
        } else if (e.pointerType === 'mouse') apply(...seg(t));
      });
      bar.addEventListener('pointerup', (e) => {
        drag = null;
        if (e.pointerType === 'mouse') clear();
        else lastTouchUp = performance.now();
      });
      bar.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && drag == null) clear(); });
      bar.addEventListener('dblclick', clear);
      // 키보드 (감사 10): 화살표로 다섯 구간 가운데 하나, Esc 로 풀기
      let kk = -1;
      bar.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          kk = Math.max(0, Math.min(4, kk + (e.key === 'ArrowRight' ? 1 : -1)));
          apply(kk / 5, (kk + 1) / 5);
          const lo = sc.lo + (sc.hi - sc.lo) * (kk / 5), hi = sc.lo + (sc.hi - sc.lo) * ((kk + 1) / 5);
          a.announce(lens.scale === 'linear' ? `${kk + 1}번째 구간 (${formatValue(lo, lens)}–${formatValue(hi, lens)})의 칸만 색을 남김` : `${kk + 1}번째 구간의 칸만 색을 남김`);
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          kk = -1;
          clear();
        }
      });
      return;
    }
    const ul = this.legend.querySelector('.fsteps');
    if (!ul) return;
    const test = (k) => (lens.scale === 'category' ? (v) => v === k : (v) => { const t = sc.t(v); return t != null && Math.round(t * lens.breaks.length) === k; });
    const mark = (k) => { for (const li of ul.children) { li.classList.toggle('sel', k != null && Number(li.dataset.k) === k); li.classList.toggle('dimmed', k != null && Number(li.dataset.k) !== k); } };
    const pick = (k) => { mark(k); set(k == null ? null : test(k)); };
    let pinned = null;
    ul.addEventListener('pointerover', (e) => { const li = e.target.closest('li[data-k]'); if (li && e.pointerType === 'mouse') pick(Number(li.dataset.k)); });
    ul.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') pick(pinned); });
    ul.addEventListener('pointerdown', (e) => {
      const li = e.target.closest('li[data-k]');
      if (!li) return;
      if (e.pointerType === 'mouse') return;
      if (dbl(e)) { lastTouchUp = 0; pinned = null; return pick(null); }
      pinned = Number(li.dataset.k);
      pick(pinned);
    });
    ul.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') lastTouchUp = performance.now(); });
    ul.addEventListener('dblclick', () => { pinned = null; pick(null); });
    // 키보드 (감사 10): 항목에서 Enter·Space 로 고정·풀기
    ul.addEventListener('keydown', (e) => {
      const li = e.target.closest('li[data-k]');
      if (!li || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      const k = Number(li.dataset.k);
      pinned = pinned === k ? null : k;
      pick(pinned);
      for (const x of ul.children) x.setAttribute('aria-pressed', String(pinned != null && Number(x.dataset.k) === pinned));
      a.announce(pinned == null ? '범례 고르기 풀림' : `${esc(li.textContent)} 칸만 색을 남김`);
    });
  }
}
