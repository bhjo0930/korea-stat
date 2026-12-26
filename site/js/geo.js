// 세계 좌표(화면 단위) → 위도·경도. 격자는 EPSG:5179(Korea 2000 통합좌표계, GRS80 횡축 메르카토르)를 meters_per_unit 로 줄인 것이다.
// 역투영은 크뤼거 급수(3차)이고, 지도 범위에서 pyproj 와 1 cm 안으로 맞는다. Korea 2000 과 WGS84 는 이 지도에서 같게 본다.

const A = 6378137, F = 1 / 298.257222101, K0 = 0.9996, LON0 = 127.5, LAT0 = 38, FE = 1000000, FN = 2000000;
const N = F / (2 - F), N2 = N * N, N3 = N2 * N;
const RECT = (A / (1 + N)) * (1 + N2 / 4 + (N2 * N2) / 64);
const RAD = Math.PI / 180;
// 등각 위도 ↔ 등거리 위도의 계수
const ALPHA = [N / 2 - (2 / 3) * N2 + (5 / 16) * N3, (13 / 48) * N2 - (3 / 5) * N3, (61 / 240) * N3];
const BETA = [N / 2 - (2 / 3) * N2 + (37 / 96) * N3, N2 / 48 + N3 / 15, (17 / 480) * N3];
const DELTA = [2 * N - (2 / 3) * N2 - 2 * N3, (7 / 3) * N2 - (8 / 5) * N3, (56 / 15) * N3];

// 원점 위도의 자오선 호 길이 (급수의 북쪽 값)
const XI0 = (() => {
  const e = Math.sqrt(F * (2 - F)), s = Math.sin(LAT0 * RAD);
  const t = Math.sinh(Math.atanh(s) - e * Math.atanh(e * s)), xi = Math.atan(t);
  return xi + ALPHA.reduce((v, a, j) => v + a * Math.sin(2 * (j + 1) * xi), 0);
})();

// EPSG:5179 의 동·북(m) -> [위도, 경도] (도)
export function fromTM(e, n) {
  const xi = (n - FN) / (K0 * RECT) + XI0, eta = (e - FE) / (K0 * RECT);
  let x = xi, h = eta;
  BETA.forEach((b, j) => {
    const k = 2 * (j + 1);
    x -= b * Math.sin(k * xi) * Math.cosh(k * eta);
    h -= b * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  const chi = Math.asin(Math.sin(x) / Math.cosh(h));
  const lat = chi + DELTA.reduce((v, d, j) => v + d * Math.sin(2 * (j + 1) * chi), 0);
  return [lat / RAD, LON0 + Math.atan2(Math.sinh(h), Math.cos(x)) / RAD];
}

export function toLatLng(world, x, y) {
  const [ox, oy] = world.origin_5179, m = world.meters_per_unit;
  return fromTM(ox + x * m, oy - y * m);
}

// 웹 메르카토르(구글 지도)의 세계 화소 좌표와, 그 위도에서 줌 z 의 CSS px 하나가 땅에서 몇 m 인지
export function mercator(lat, lng, z) {
  const k = 256 * 2 ** z, s = Math.sin(lat * RAD);
  return [(lng / 360 + 0.5) * k, (0.5 - Math.atanh(s) / (2 * Math.PI)) * k];
}
export const metersPerPx = (lat, z) => (2 * Math.PI * A * Math.cos(lat * RAD)) / (256 * 2 ** z);
export const zoomFor = (lat, mpp) => Math.log2(metersPerPx(lat, 0) / mpp);
