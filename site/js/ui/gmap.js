// 칸을 오른쪽 단추로(터치는 길게) 누르면 그 자리의 구글 지도를 같은 축척으로 띄우는 작은 창.
// 구글에는 창을 열 때만 접속한다 (이 사이트에서 바깥으로 나가는 유일한 요청). 보내는 것은 좌표와 배율뿐이고 리퍼러는 보내지 않는다.
//
// 축척: 이 지도의 화면 1 px 이 땅에서 m 미터이면 구글 줌은 log2(156543·cos φ / m) 이다. 임베드 지도는 정수 줌으로만 그려지므로
// 가까운 정수 줌으로 부르고, 남는 비율은 iframe 을 CSS 로 키우거나 줄여 맞춘다.

import { mercator, metersPerPx, toLatLng, zoomFor } from '../geo.js';
import { ico } from './icons.js';
import { waterName } from './tooltip.js';

const W = 460, H = 340, GAP = 14, EDGE = 8;
// 임베드 주소의 거리(1d)는 세로 화각 13.1° 인 카메라의 높이다: 지도 높이(m) = 2·거리·tan(13.1°/2)
const FOV = 13.1, FOV_K = 2 * Math.tan((FOV / 2) * (Math.PI / 180));

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// 구글 지도의 정수 줌과 남는 확대 비율. 줄이면 글자가 작아지므로 0.8–1.6 배 사이에서 키우는 쪽을 고른다
export function fitZoom(lat, mpp) {
  const z = zoomFor(lat, mpp), zi = Math.max(1, Math.min(21, Math.round(z - 0.18)));
  return { z, zi, k: 2 ** (z - zi) };
}

export function embedUrl(lat, lng, zi, w, h) {
  const d = (metersPerPx(lat, zi) * h) / FOV_K, at = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  return `https://www.google.com/maps/embed?pb=!1m17!1m12!1m3!1d${d.toFixed(3)}!2d${lng.toFixed(6)}!3d${lat.toFixed(6)}!2m3!1f0!2f0!3f0!3m2!1i${w}!2i${h}!4f${FOV}!3m2!1m1!2s${at}!5e0!3m2!1sko!2skr`;
}

export class GoogleMap {
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('gmap');
    this.cell = -1;
    this.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) this.close(); });
    window.addEventListener('resize', () => { if (this.isOpen()) this.place(); });
  }

  isOpen() { return !this.el.hidden; }

  // 화면 점 (sx, sy) 의 칸. byKey 이면 닫기 단추에 초점을 둔다
  openAt(sx, sy, byKey = false) {
    const a = this.app, cam = a.cam, w = a.world;
    const [wx, wy] = cam.toWorld(sx, sy), cell = a.grid.pointToCell(wx, wy);
    if (cell < 0) return this.close();
    a.stopFly();
    a.tooltip.hide();
    // 읍면동이 보일 만큼 확대했으면 칸 하나가 창만 하므로 누른 자리를, 아니면 칸의 가운데를 창 가운데에 둔다
    const near = a.emdOn();
    const cx = near ? wx : a.grid.cx[cell], cy = near ? wy : a.grid.cy[cell];
    const [lat, lng] = toLatLng(w, cx, cy);
    const mpp = w.meters_per_unit / cam.scale, { z, zi, k } = fitZoom(lat, mpp);
    this.cell = cell;
    this.byKey = byKey;

    const vw = Math.min(W, window.innerWidth - 2 * EDGE), vh = Math.min(H, Math.round(window.innerHeight * 0.46));
    const iw = Math.round(vw / k), ih = Math.round(vh / k);
    const [title, sub] = this.names(cell, near ? a.local.dongAt(wx, wy, a.dongSplit()) : -1);
    const big = `https://www.google.com/maps/@?api=1&map_action=map&center=${lat.toFixed(6)}%2C${lng.toFixed(6)}&zoom=${Math.round(z)}`;
    this.el.setAttribute('aria-label', `구글 지도: ${title}`);
    this.el.innerHTML = `<header><h3>${esc(title)}${sub ? ` <small>${esc(sub)}</small>` : ''}</h3><button type="button" class="x" data-close title="닫기 (Esc)" aria-label="구글 지도 창 닫기">${ico('close')}</button></header>
      <div class="gm" style="height:${vh}px"><p>구글 지도를 불러오는 중…</p>
        <iframe title="구글 지도 — ${esc(title)}" width="${iw}" height="${ih}" style="transform:scale(${k.toFixed(5)})" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" allow="fullscreen" src="${esc(embedUrl(lat, lng, zi, iw, ih))}"></iframe>
        <svg width="${vw}" height="${vh}" aria-hidden="true"><path d="${this.hexPath(cell, lat, lng, z, vw, vh)}"/></svg></div>
      <footer><span>${lat.toFixed(4)}, ${lng.toFixed(4)} · 이 지도와 같은 축척</span><a href="${esc(big)}" target="_blank" rel="noopener noreferrer">구글 지도에서 열기</a></footer>`;
    this.el.style.width = `${vw + 2}px`;
    this.el.hidden = false;
    // 칸 테두리는 처음 화면에만 맞는다. 구글 지도를 만지려고 들어오면(옮기거나 확대하면 어긋나므로) 거둔다
    const svg = this.el.querySelector('svg');
    svg.addEventListener('pointerenter', () => svg.remove(), { once: true });
    this.place();
    if (byKey) this.el.querySelector('[data-close]').focus({ preventScroll: true });
    a.announce(`${title} 구글 지도 창.`);
    a.requestDraw();
  }

  close() {
    if (!this.isOpen()) return false;
    const back = this.byKey || this.el.contains(document.activeElement);
    this.el.hidden = true;
    this.el.replaceChildren(); // iframe 을 없애 구글과의 연결도 끝낸다
    this.cell = -1;
    if (back) this.app.canvas.focus({ preventScroll: true });
    this.app.requestDraw();
    return true;
  }

  names(cell, dong) {
    const a = this.app, w = a.world;
    if (dong >= 0) return [a.local.name[dong], a.local.place(dong)];
    if (w.owner[cell] >= 0) return [w.counties[w.county[cell]].name, w.states[w.owner[cell]].name];
    return [w.foreign[cell] ? '외국 땅' : waterName(w, cell), ''];
  }

  // 육각 칸의 꼭짓점을 구글 지도 투영으로 옮긴 테두리 (두 투영의 방위가 조금 달라 화면의 육각형을 그대로 쓰지 않는다)
  hexPath(cell, lat, lng, z, vw, vh) {
    const { grid, world } = this.app, [ox, oy] = mercator(lat, lng, z);
    return `M${grid.corner.map(([dx, dy]) => {
      const [x, y] = mercator(...toLatLng(world, grid.cx[cell] + dx, grid.cy[cell] + dy), z);
      return `${(x - ox + vw / 2).toFixed(1)} ${(y - oy + vh / 2).toFixed(1)}`;
    }).join('L')}Z`;
  }

  // 누른 칸을 가리지 않게 옆(좁은 화면은 위·아래)에 둔다
  place() {
    const { cam, grid, panel } = this.app, el = this.el, w = el.offsetWidth, h = el.offsetHeight;
    const [sx, sy] = cam.toScreen(grid.cx[this.cell], grid.cy[this.cell]), r = grid.R * cam.scale + GAP;
    const top = document.getElementById('topbar').getBoundingClientRect().bottom + EDGE, bottom = window.innerHeight - EDGE;
    const narrow = cam.vw <= 700;
    const x0 = (narrow ? 0 : cam.insets.left) + EDGE;
    const x1 = window.innerWidth - EDGE - (!narrow && !panel.el.hidden ? panel.el.offsetWidth : 0);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    let x, y;
    if (narrow) {
      x = (window.innerWidth - w) / 2;
      y = sy + r + h <= bottom || bottom - sy > sy - top ? sy + r : sy - r - h;
    } else {
      x = sx + r + w <= x1 || x1 - sx > sx - x0 ? sx + r : sx - r - w;
      y = sy - h / 2;
    }
    el.style.left = `${Math.round(clamp(x, Math.min(x0, x1 - w), x1 - w))}px`;
    el.style.top = `${Math.round(clamp(y, top, Math.max(top, bottom - h)))}px`;
  }
}
