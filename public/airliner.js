// Aircraft models built from a type's dimensions: a lofted fuselage, wings with an aerofoil section, engines with fans
// and pylons, landing gear. Their paint is a livery sheet drawn here per airline. aircraft.js moves them.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { TONES } from './world.js';

const DEG = Math.PI / 180;

// ICAO airline prefix -> [name, tail colour, second colour, how the paint is laid out, belly]. Colours only; no logos.
export const AIRLINES = {
  IGO: ['IndiGo', '#1f2f9c', '#ffffff', 'dots', '#1f2f9c'], AIC: ['AIR INDIA', '#b3122f', '#e0a63f', 'window', '#8f1030'], AXB: ['Air India Express', '#f0592a', '#0c8a99', 'split', '#f0592a'],
  IAD: ['Air India Express', '#f0592a', '#0c8a99', 'split', '#f0592a'], AKJ: ['Akasa Air', '#ff6a2b', '#5d2f91', 'sweep', '#5d2f91'], SEJ: ['SpiceJet', '#e0202a', '#f7b733', 'dots', '#e0202a'],
  VTI: ['Vistara', '#5a2a4f', '#b38b4d', 'window'], LLR: ['Alliance Air', '#d8232f', '#f39a2b', 'sweep'], SDG: ['Star Air', '#1f3d7a', '#c9a227', 'sweep'],
  BDA: ['Blue Dart', '#1d3c8f', '#f2b51d', 'sweep', '#1d3c8f'], IFC: ['Indian Air Force', '#6b7c5a', '#ff9933', 'split'],
  KNE: ['flynas', '#00938f', '#8dc63f', 'sweep'], OMS: ['SalamAir', '#7ab929', '#00a3a1', 'sweep'], EVA: ['EVA AIR', '#00704a', '#f47b20', 'disc'], GIA: ['Garuda Indonesia', '#0a6f94', '#4cb8c4', 'sweep'],
  UAE: ['Emirates', '#d71920', '#0d7a3e', 'flag'], QTR: ['QATAR', '#6b0a37', '#a7a9ac', 'sweep', '#c9ccd0'], ETD: ['ETIHAD', '#b88a3c', '#d9c28d', 'window', '#e9e2d2'],
  FDB: ['flydubai', '#f37021', '#1e5fae', 'sweep', '#1e5fae'], ABY: ['Air Arabia', '#e21b23', '#9b9b9b', 'sweep'], GFA: ['GULF AIR', '#b8963e', '#7a1f2b', 'sweep', '#eadfc3'],
  OMA: ['OMAN AIR', '#7fa8a3', '#b8963e', 'sweep'], SVA: ['SAUDIA', '#0e6b4f', '#b89a5a', 'window'], KAC: ['KUWAIT', '#1d5fa8', '#7cb6e0', 'sweep'],
  BAW: ['BRITISH AIRWAYS', '#1b3f8b', '#c8102e', 'flag', '#1b2f63'], VIR: ['virgin atlantic', '#d7142a', '#5b1a4a', 'plain', '#d9dbe0'], DLH: ['Lufthansa', '#0a1d3d', '#f2b51d', 'plain'],
  AFR: ['AIR FRANCE', '#f4f4f2', '#1d2a7b', 'flag'], KLM: ['KLM', '#00a1de', '#ffffff', 'plain', '#00a1de'], SWR: ['SWISS', '#e30613', '#ffffff', 'cross'],
  AUA: ['Austrian', '#e30613', '#ffffff', 'flag'], THY: ['TURKISH AIRLINES', '#d7142a', '#ffffff', 'disc', '#e3e5e8'], FIN: ['FINNAIR', '#f4f4f2', '#0b1560', 'sweep'],
  UAL: ['UNITED', '#0b4ea2', '#6fb1e0', 'sweep', '#0b2f6b'], AAL: ['American', '#c3202f', '#1e4b9b', 'flag', '#c9ced3'], ACA: ['AIR CANADA', '#1d1d1d', '#d7142a', 'disc', '#1d1d1d'],
  SIA: ['SINGAPORE AIRLINES', '#1c2b58', '#f0b323', 'sweep'], THA: ['THAI', '#5a2a82', '#d64f9b', 'sweep'], MAS: ['malaysia', '#0b3d91', '#c8102e', 'sweep'],
  CPA: ['CATHAY PACIFIC', '#006564', '#ffffff', 'sweep', '#c9ced3'], ANA: ['ANA', '#1f3a93', '#3fa9e0', 'sweep'], JAL: ['JAPAN AIRLINES', '#f4f4f2', '#c8102e', 'disc'],
  KAL: ['KOREAN AIR', '#6bb4e1', '#1b3f8b', 'plain'], CCA: ['AIR CHINA', '#f4f4f2', '#c8102e', 'disc'], CES: ['CHINA EASTERN', '#1d2a5b', '#c8102e', 'sweep'],
  AIQ: ['AirAsia', '#e31837', '#ffffff', 'plain', '#e31837'], AXM: ['AirAsia', '#e31837', '#ffffff', 'plain', '#e31837'], UZB: ['UZBEKISTAN', '#1e7bc4', '#3aa655', 'sweep'],
  AFL: ['AEROFLOT', '#1d3c8f', '#d7142a', 'flag', '#c3c8ce'], ETH: ['Ethiopian', '#4c9a2a', '#f2c230', 'split'], RJA: ['ROYAL JORDANIAN', '#2b2b2b', '#b8963e', 'plain'],
  ALK: ['SriLankan', '#1f3a93', '#e07a2f', 'sweep'], BBC: ['BIMAN', '#1a6b3c', '#c8102e', 'disc'], RNA: ['Nepal Airlines', '#c8102e', '#1f3a93', 'flag'],
  DRK: ['DRUKAIR', '#f2a900', '#d9532c', 'split'], KZR: ['air astana', '#a0814e', '#00718f', 'plain'], AHY: ['AZAL', '#00a3e0', '#1b3f8b', 'sweep'],
  JZR: ['JAZEERA', '#1d2a5b', '#f7a823', 'sweep'], MAU: ['AIR MAURITIUS', '#d7142a', '#1f3a93', 'sweep'], KMF: ['Kam Air', '#f37021', '#1d3c8f', 'plain'],
  AFG: ['ARIANA', '#1d3c8f', '#ffffff', 'plain'], ANZ: ['AIR NEW ZEALAND', '#1d1d1d', '#ffffff', 'sweep'], QFA: ['QANTAS', '#e40000', '#ffffff', 'sweep'],
  HVN: ['Vietnam Airlines', '#00627a', '#d9a441', 'plain', '#00738b'], VJC: ['vietjet', '#e2141a', '#ffd200', 'sweep', '#e2141a'], TGW: ['scoot', '#ffe14a', '#1d1d1d', 'sweep'],
  FDX: ['FedEx', '#4d148c', '#ff6600', 'plain'], UPS: ['ups', '#351c15', '#ffb500', 'plain', '#ffb500'], DHK: ['DHL', '#ffcc00', '#d40511', 'plain', '#ffcc00'], BCS: ['DHL', '#ffcc00', '#d40511', 'plain', '#ffcc00'],
  GTI: ['ATLAS AIR', '#1d2a5b', '#d9a441', 'plain'],
};

// Every measurement the model and its livery sheet share, so paint lands where the parts are. f is metres forward of
// the fuselage's middle; the world z of a point is -f.
export function spec(dims) {
  const [L, S, r, kind] = dims, high = kind === 'prop', tee = high || kind === 'rear', wide = L > 50;
  const cy = r * (high ? 1.35 : 1.62), nose = r * 2.7, tail = r * (high ? 5 : 5.6);
  // The fuselage as [f, half width, middle height]: a blunt nose that droops, a tail that sweeps up.
  const sections = [];
  for (const t of [0, 0.03, 0.1, 0.22, 0.4, 0.65, 1]) { const k = Math.sqrt(1 - (1 - t) ** 2.1); sections.push([L / 2 - nose * t, Math.max(0.03, r * k), cy - r * 0.3 * (1 - k)]); }
  for (const t of [0, 0.2, 0.4, 0.6, 0.8, 0.94, 1]) { const k = 1 - 0.93 * t ** 1.55; sections.push([-L / 2 + tail * (1 - t), r * k, cy + r * 0.78 * (1 - k)]); }
  const radius = f => {
    for (let i = 1; i < sections.length; i++) if (f >= sections[i][0]) { const [f0, r0] = sections[i - 1], [f1, r1] = sections[i]; return r0 + (r1 - r0) * (f0 - f) / (f0 - f1); }
    return 0;
  };
  const root = L * (high ? 0.1 : 0.19), wy = high ? cy + r * 0.92 : cy - r * 0.5, f0 = L * (high ? 0.05 : 0.045), sweep = (high ? 3 : 27) * DEG, dihedral = (high ? 1 : 5.5) * DEG;
  // Wing stations out from the middle: [x, leading edge f, chord, height, thickness].
  const station = (x, chord, lead = Math.tan(sweep) * (x - r * 0.6)) => [x, f0 + root / 2 - lead, chord, wy + Math.tan(dihedral) * (x - r * 0.6), chord * 0.11];
  const wing = high
    ? [[0, f0 + root / 2, root, wy, root * 0.13], station(S * 0.25, root * 0.95), station(S * 0.5, root * 0.5)]
    : [[0, f0 + root / 2, root, wy, root * 0.12], station(r * 0.9, root), station(S * 0.18, root * 0.6), station(S * 0.47, root * 0.27), station(S * 0.5, root * 0.2)];
  // Sharklets on narrowbodies, raked tips on the 787 and 777-class, small fences elsewhere.
  const tip = wing.at(-1), raked = L > 55 && S > 58 && kind === 'jet';
  if (!high && !raked) { const h = S * 0.065; wing.push([S * 0.5 + h * 0.22, tip[1] - h * 0.45, tip[2] * 0.8, tip[3] + h * 0.4, 0.12], [S * 0.5 + h * 0.36, tip[1] - h * 1.05, tip[2] * 0.42, tip[3] + h, 0.08]); }
  const finH = r * (tee ? 2.7 : 3.1), finRoot = L * (high ? 0.15 : 0.16), finY = cy + r * 0.72, finF = -L / 2 + finRoot + L * 0.035, lean = Math.tan(39 * DEG);
  const fin = [[0, finF + r * 1.1, finRoot + r * 1.1, 0.14], [finH * 0.16, finF - finH * 0.16 * lean, finRoot * 0.92, finRoot * 0.09], [finH, finF - finH * lean, finRoot * 0.42, finRoot * 0.04]];
  const stabS = S * (tee ? 0.3 : 0.35), stabC = L * 0.095, stabF = tee ? fin[2][1] - 0.1 : -L / 2 + L * 0.115, stabY = tee ? finY + finH : cy + r * 0.42;
  const stab = [[0, stabF, stabC, stabY, stabC * 0.1], [stabS / 2, stabF - Math.tan(31 * DEG) * stabS / 2, stabC * 0.42, stabY + (tee ? 0 : stabS * 0.05), stabC * 0.04]];
  const er = r * (kind === 'quad' ? 0.44 : high ? 0.36 : wide ? 0.6 : 0.56), elen = er * (high ? 5 : 3.3);
  const lead = x => { for (let i = 1; i < wing.length; i++) if (x <= wing[i][0]) { const a = wing[i - 1], b = wing[i], t = (x - a[0]) / (b[0] - a[0]); return [a[1] + (b[1] - a[1]) * t, a[3] + (b[3] - a[3]) * t]; } return [0, wy]; };
  const engines = kind === 'rear'
    ? [-1, 1].map(s => ({ x: s * (r + er * 1.15), y: cy + r * 0.4, f: -L / 2 + L * 0.27 }))
    : (kind === 'quad' ? [0.19, 0.33] : [high ? 0.15 : 0.165]).flatMap(k => [-1, 1].map(s => { const [f, y] = lead(k * S); return { x: s * k * S, y: high ? y - er * 0.35 : y - er * 1.12, f: f + elen * (high ? 0.1 : 0.22) }; }));
  return { dims, L, S, r, kind, high, tee, wide, cy, wy, sections, radius, wing, fin, finH, finY, stab, engines, er, elen, tipX: wing.at(-1)[0], tipY: wing.at(-1)[3], tipF: wing.at(-1)[1], E: 0.53 * Math.max(L, S * 1.03) };
}

// The forward door (and on a widebody the second) on both sides, in world metres at true size, with the way the
// fuselage side faces there; see docking.js.
export function doorsOf({ L, r, cy }, key, x, y, z, hdg) {
  const yaw = -hdg * DEG, c = Math.cos(yaw), s = Math.sin(yaw), out = [];
  for (const [n, f] of [[1, L / 2 - r * 2.4], ...(L > 50 ? [[2, L / 2 - r * 2.4 - L * 0.16]] : [])]) for (const side of [-1, 1]) {
    const lx = side * (r + 0.3), lz = -f;
    out.push({ key: `${key}:${n}`, x: x + lx * c + lz * s, y: y + cy - r * 0.2, z: z - lx * s + lz * c, nx: side * c, nz: -side * s });
  }
  return out;
}

const paintAll = (g, color = '#ffffff') => { const c = new THREE.Color(color); g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => c.toArray()).flat(), 3)); return g; };
const part = (g, color) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); g.computeVertexNormals(); return paintAll(g, color); };

// Skins a run of closed rings, each a list of [x, y, z] with the same count, and caps both ends.
function loft(rings, flip, color) {
  const pos = [], n = rings[0].length, put = (a, b, c) => pos.push(...a, ...(flip ? c : b), ...(flip ? b : c));
  for (let i = 1; i < rings.length; i++) for (let k = 0; k < n; k++) {
    const a = rings[i - 1][k], b = rings[i - 1][(k + 1) % n], c = rings[i][(k + 1) % n], d = rings[i][k];
    put(a, b, c); put(a, c, d);
  }
  for (const [ring, back] of [[rings[0], true], [rings.at(-1), false]]) for (let k = 1; k < n - 1; k++) put(ring[0], ring[back ? k + 1 : k], ring[back ? k : k + 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return paintAll(g, color);
}

// Aerofoil: [share of chord behind the leading edge, share of half thickness above or below].
const FOIL = [[0, 0], [0.06, 0.75], [0.3, 1], [0.68, 0.6], [1, 0.04], [0.68, -0.4], [0.3, -0.75], [0.06, -0.55]];

// Curved skin gets normals averaged across its facets, so it shades as a curve; fins and wings keep theirs.
function smooth(g) { const m = mergeVertices(g.deleteAttribute('normal'), 1e-3); m.computeVertexNormals(); return m.toNonIndexed(); }

function shapeOf(sp) {
  const { L, S, r, kind, cy } = sp;
  if (kind === 'vehicle') return [
    part(new THREE.BoxGeometry(2.4, 1.1, 5.6).translate(0, 1, 0), '#f5b91f'), part(new THREE.BoxGeometry(2.1, 0.9, 2.9).translate(0, 1.95, 0.3), '#34414e'),
    part(new THREE.BoxGeometry(2, 0.12, 2.6).translate(0, 2.45, 0.3), '#f5b91f'), part(new THREE.BoxGeometry(1.4, 0.25, 0.4).translate(0, 2.65, 0.3), '#e0402f'),
  ];
  if (kind === 'heli') return [
    part(new THREE.SphereGeometry(1, 16, 12).scale(r * 1.1, r * 1.15, L * 0.22).translate(0, cy, -L * 0.15), '#eef1f3'), part(new THREE.SphereGeometry(1, 12, 8).scale(r * 0.95, r * 0.8, L * 0.12).translate(0, cy + r * 0.25, -L * 0.27), '#26313d'),
    part(new THREE.CylinderGeometry(0.22, 0.5, L * 0.55, 8).rotateX(-Math.PI / 2).translate(0, cy + r * 0.4, L * 0.25), '#d8232f'), part(new THREE.BoxGeometry(0.2, r * 1.6, 1).translate(0, cy + r, L * 0.5), '#d8232f'),
    ...[0, 1].map(k => part(new THREE.BoxGeometry(S, 0.12, 0.45).rotateY(k * Math.PI / 2 + 0.4).translate(0, cy + r * 1.45, -L * 0.15), '#3a424c')),
    ...[-1, 1].map(s => part(new THREE.BoxGeometry(0.15, 0.15, L * 0.4).translate(s * r, 0.2, -L * 0.12), '#3a424c')),
  ];

  const SIDES = 18, parts = [];
  // The 747 and A380 carry a second deck: their section is taller, the 747's only ahead of the wing.
  const deck = f => (kind !== 'quad' ? 1 : S > 75 ? 1.16 : f > L * 0.17 ? 1.2 : 1 + 0.2 * Math.max(0, 1 - (L * 0.17 - f) / (L * 0.08)));
  parts.push(smooth(loft(sp.sections.map(([f, w, y]) => Array.from({ length: SIDES }, (_, k) => { const t = k / SIDES * Math.PI * 2, up = Math.cos(t); return [Math.sin(t) * w, y + up * w * (up > 0 ? deck(f) : 1), -f]; })), true)));
  const surface = (stations, side) => loft(stations.map(([x, f, chord, y, t]) => FOIL.map(([b, h]) => [side * x, y + h * t / 2, -(f - chord * b)])), side < 0);
  for (const s of [-1, 1]) parts.push(surface(sp.wing, s), surface(sp.stab, s));
  // The belly fairing fills the wing root.
  if (!sp.high) parts.push(smooth(part(new THREE.SphereGeometry(1, 14, 8).scale(r * 1.12, r * 0.62, sp.wing[0][2] * 0.72).translate(0, cy - r * 0.62, -(sp.wing[0][1] - sp.wing[0][2] * 0.55)))));
  else parts.push(...[-1, 1].map(s => part(new THREE.SphereGeometry(1, 10, 6).scale(r * 0.45, r * 0.4, r * 2).translate(s * r * 0.95, cy - r * 0.6, r * 0.2))));
  parts.push(loft(sp.fin.map(([h, f, chord, t]) => FOIL.map(([b, w]) => [w * t / 2, sp.finY + h, -(f - chord * b)])), true));

  const { er, elen } = sp;
  for (const e of sp.engines) {
    const turn = list => new THREE.LatheGeometry(list.map(([a, b]) => new THREE.Vector2(a * er, b * elen)), 16).rotateX(-Math.PI / 2).translate(e.x, e.y, -e.f);
    if (sp.high) {
      parts.push(smooth(part(turn([[0.02, -0.5], [0.55, -0.4], [0.95, -0.1], [1, 0.2], [0.75, 0.45], [0.3, 0.5]]))), part(turn([[0.3, 0.5], [0.25, 0.6], [0.02, 0.66]]), '#2c333b'));
      for (let k = 0; k < 6; k++) parts.push(part(new THREE.BoxGeometry(0.32, r * 1.25, 0.1).translate(0, r * 0.72, 0).rotateZ(k * Math.PI / 3 + 0.3).translate(e.x, e.y, -(e.f + elen * 0.56)), '#343c45'));
      continue;
    }
    parts.push(
      smooth(part(turn([[0.72, -0.42], [0.94, -0.2], [1.06, 0.12], [1.06, 0.36], [1, 0.47], [0.93, 0.5]]))),
      part(turn([[0.93, 0.5], [0.86, 0.46], [0.84, 0.3]]), '#c9d0d6'), part(turn([[0.84, 0.32], [0.24, 0.32]]), '#20262d'), part(turn([[0.24, 0.32], [0.16, 0.4], [0.01, 0.46]]), '#e8ebee'),
      part(turn([[0.02, -0.72], [0.36, -0.52], [0.5, -0.36], [0.74, -0.38]]), '#7d868f'),
    );
    if (kind === 'rear') parts.push(part(new THREE.BoxGeometry(er * 1.4, 0.3, elen * 0.5).translate(e.x - Math.sign(e.x) * er * 1.1, e.y, -e.f)));
    else parts.push(part(new THREE.BoxGeometry(er * 0.24, er * 0.9, elen * 1.05).translate(e.x, e.y + er * 1.1, -(e.f - elen * 0.42))));
  }
  return parts;
}

// Wheels and struts, drawn while the aircraft is low.
function gearOf(sp) {
  const { L, r, wide, cy, high } = sp, wr = wide ? 0.68 : high ? 0.42 : 0.55, parts = [];
  const leg = (x, f, axles, twin) => {
    parts.push(part(new THREE.CylinderGeometry(0.13, 0.13, cy - wr, 6).translate(x, wr + (cy - wr) / 2, -f), '#aab2ba'));
    for (let a = 0; a < axles; a++) for (const s of [-1, 1]) parts.push(part(new THREE.CylinderGeometry(wr, wr, 0.38, 12).rotateZ(Math.PI / 2).translate(x + s * twin, wr, -(f + (a - (axles - 1) / 2) * wr * 2.3)), '#23272c'));
  };
  leg(0, L / 2 - r * 2.5, 1, 0.32);
  for (const s of [-1, 1]) leg(s * r * (wide ? 1.55 : high ? 1.2 : 1.75), high ? 0 : -L * 0.035, wide ? 2 : 1, 0.55);
  return mergeGeometries(parts);
}

// Sheet layout, 2048 x 1024: plan view from above in the left half, nose up; the left side (nose to the left) in the
// top right quarter and the right side (nose to the right) below it. One scale, 512/E pixels a metre, for all three.
function sheetUVs(geometry, E) {
  const p = geometry.attributes.position, uv = new Float32Array(p.count * 2), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a);
    const n = b.cross(c).normalize(), view = Math.abs(n.y) > 0.86 ? 0 : n.x < 0 ? 1 : 2;
    for (let j = i; j < i + 3; j++) {
      const x = p.getX(j), y = p.getY(j), z = p.getZ(j);
      if (view === 0) { uv[j * 2] = (x + E) / (4 * E); uv[j * 2 + 1] = 1 - (z + E) / (2 * E); }
      else if (view === 1) { uv[j * 2] = 0.5 + (z + E) / (4 * E); uv[j * 2 + 1] = 0.5 + y / (2 * E); }
      else { uv[j * 2] = 0.5 + (E - z) / (4 * E); uv[j * 2 + 1] = y / (2 * E); }
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const WHITE = '#fbfbf8', WING = '#cfd5db', LINE = '#98a1aa', GLASS = '#1f2933';

function paintSheet(sp, code) {
  const [name = '', tail = '#8fa3b8', second = '#dfe4e8', style = 'sweep', belly = '#dde2e6'] = AIRLINES[code] ?? [];
  const { L, r, cy, E } = sp, k = 512 / E, pale = tail === '#f4f4f2', ink = pale ? second : tail;
  // Drawn as 2048 x 1024; a narrowbody's is stored at half that, which is still sharper than the closest view.
  const c = document.createElement('canvas'), half = sp.E < 26 ? 0.5 : 1;
  c.width = 2048 * half; c.height = 1024 * half;
  const g = c.getContext('2d');
  g.scale(half, half);
  const path = pts => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
  const shape = (pts, fill, stroke) => { path(pts); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.5; g.stroke(); } };
  g.fillStyle = WHITE;
  g.fillRect(0, 0, 2048, 1024);

  // Plan view: (x, f) to pixels, nose at the top.
  const top = (x, f) => [(x + E) * k, (E - f) * k];
  for (const e of sp.engines) shape([top(e.x - sp.er * 1.1, e.f + sp.elen / 2), top(e.x + sp.er * 1.1, e.f + sp.elen / 2), top(e.x + sp.er, e.f - sp.elen / 2), top(e.x - sp.er, e.f - sp.elen / 2)], pale ? second : belly === '#dde2e6' ? WHITE : tail);
  for (const [parts, tipColor] of [[sp.wing, ink], [sp.stab, null]]) for (const s of [-1, 1]) {
    const lead = parts.map(([x, f]) => top(s * x, f)), trail = parts.map(([x, f, ch]) => top(s * x, f - ch)).reverse();
    shape([...lead, ...trail], WING, LINE);
    // Slats, flaps and ailerons.
    g.strokeStyle = LINE; g.lineWidth = 1.5;
    for (const share of [0.12, 0.7]) { g.beginPath(); parts.slice(1).forEach(([x, f, ch], i) => g[i ? 'lineTo' : 'moveTo'](...top(s * x, f - ch * share))); g.stroke(); }
    if (tipColor && !sp.high) shape([...parts.slice(-2).map(([x, f]) => top(s * x, f)), ...parts.slice(-2).reverse().map(([x, f, ch]) => top(s * x, f - ch))], tipColor);
  }
  const spine = [];
  for (let f = L / 2; f >= -L / 2; f -= L / 60) spine.push(f);
  shape([...spine.map(f => top(sp.radius(f) * 1.02, f)), ...spine.slice().reverse().map(f => top(-sp.radius(f) * 1.02, f))], WHITE);
  if (!pale) shape([top(-r, -L / 2 + L * 0.13), top(r, -L / 2 + L * 0.13), top(r, -L / 2), top(-r, -L / 2)], tail);

  // Side views: (f, height) to pixels; the left side has its nose to the left, the right side to the right.
  for (const [view, dir] of [[(f, y) => [1024 + (E - f) * k, 512 - y * k], -1], [(f, y) => [1024 + (E + f) * k, 1024 - y * k], 1]]) {
    const at = f => { for (let i = 1; i < sp.sections.length; i++) if (f >= sp.sections[i][0]) { const a = sp.sections[i - 1], b = sp.sections[i], t = (a[0] - f) / (a[0] - b[0]); return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; } return [0.1, cy]; };
    const fs = [];
    for (let f = L / 2; f >= -L / 2; f -= L / 90) fs.push(f);
    const outline = [...fs.map(f => { const [w, y] = at(f); return view(f, y + w * 1.25); }), ...fs.slice().reverse().map(f => { const [w, y] = at(f); return view(f, y - w * 1.05); })];
    // The fin first: its root is buried in the fuselage, which paints over it.
    const fin = [...sp.fin.map(([h, f]) => view(f, sp.finY + h)), ...sp.fin.map(([h, f, ch]) => view(f - ch, sp.finY + h)).reverse()];
    shape(fin, tail);
    g.save();
    path(fin);
    g.clip();
    motif(g, style, fin, second, dir);
    g.restore();
    g.save();
    path(outline);
    g.clip();
    g.fillStyle = WHITE;
    g.fillRect(1024, 0, 1024, 1024);
    // The belly colour rises toward the tail and runs into the fin.
    const rear = -L / 2, low = cy - r * 0.42;
    path([view(L / 2, low - r * 0.1), view(rear + L * 0.42, low), view(rear + L * 0.24, cy + r * 0.05), view(rear + L * 0.13, cy + r * 1.3), view(rear - 1, cy + r * 2), view(rear - 1, 0), view(L / 2, 0)]);
    g.fillStyle = belly; g.fill();
    if (!pale) { path([view(rear + L * 0.3, 0), view(rear + L * 0.2, cy + r * 0.1), view(rear + L * 0.1, cy + r * 1.4), view(rear - 1, cy + r * 2), view(rear - 1, 0)]); g.fillStyle = tail; g.fill(); }
    if (style !== 'plain') { g.strokeStyle = second; g.lineWidth = r * 0.2 * k; g.beginPath(); g.moveTo(...view(rear + L * 0.335, 0)); g.lineTo(...view(rear + L * 0.225, cy + r * 0.1)); g.lineTo(...view(rear + L * 0.125, cy + r * 1.4)); g.stroke(); }
    g.restore();

    // Flight deck glass, then cabin windows and doors.
    const [, ny] = at(L / 2 - r * 0.9);
    shape([view(L / 2 - r * 0.42, ny + r * 0.24), view(L / 2 - r * 1.42, ny + r * 0.3), view(L / 2 - r * 1.3, ny + r * 0.62), view(L / 2 - r * 0.72, ny + r * 0.58)], GLASS);
    g.fillStyle = '#34465a';
    for (const row of sp.kind === 'quad' ? [0.02, 0.5] : [0.06]) for (let f = L / 2 - r * 3.1; f > (row > 0.5 && sp.S < 75 ? L * 0.17 : rear + L * 0.2); f -= 1.05) {
      const [x, y] = view(f, cy + r * row);
      g.fillRect(x - 0.2 * k, y - 0.27 * k, 0.4 * k, 0.54 * k);
    }
    for (const f of [L / 2 - r * 2.4, rear + L * 0.19, ...(L > 50 ? [L / 2 - r * 2.4 - L * 0.16, -L * 0.14] : [])]) shape([view(f + 0.5, cy - r * 0.42), view(f - 0.5, cy - r * 0.42), view(f - 0.5, cy + r * 0.45), view(f + 0.5, cy + r * 0.45)], null, '#7f8891');
    // The name sits above the windows; ground crews and spotters read it from both sides.
    g.fillStyle = code === 'IGO' ? tail : ink;
    g.font = `800 ${r * 0.74 * k}px "Anek Latin", Inter, system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const [tx, ty] = view(L * (sp.wide ? 0.24 : 0.2), cy + r * (sp.kind === 'quad' ? 0.86 : 0.57));
    g.fillText(name, tx, ty, L * 0.36 * k);

    for (const e of sp.engines) shape([view(e.f + sp.elen / 2, e.y + sp.er * 1.1), view(e.f - sp.elen / 2, e.y + sp.er * 1.1), view(e.f - sp.elen / 2, e.y - sp.er * 1.1), view(e.f + sp.elen / 2, e.y - sp.er * 1.1)], pale ? second : belly === '#dde2e6' ? WHITE : tail);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// A simple pattern on the fin in the airline's second colour; no logos. `dir` is 1 when the nose is to the right.
function motif(g, style, fin, color, dir) {
  const xs = fin.map(p => p[0]), ys = fin.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), w = x1 - x0, h = y1 - y0;
  // Along the fin: 0 at its trailing edge, 1 at the nose side.
  const px = t => (dir > 0 ? x0 + t * w : x1 - t * w);
  g.fillStyle = g.strokeStyle = color;
  if (style === 'dots') {
    for (let j = 0; j < 9; j++) for (let i = 0; i < 12; i++) { g.beginPath(); g.arc(px((i + (j % 2) / 2) / 11), y0 + (j + 0.5) / 9 * h, h * 0.026, 0, 7); g.fill(); }
  } else if (style === 'window') {
    for (const [t, c] of [[0.46, '#5b1a4a'], [0.34, color], [0.22, '#5b1a4a'], [0.1, color]]) { g.strokeStyle = c; g.lineWidth = w * 0.06; g.beginPath(); g.moveTo(px(t + 0.42), y1); g.lineTo(px(t - 0.02), y0); g.stroke(); }
  } else if (style === 'split') {
    g.beginPath(); g.moveTo(px(-0.1), y1); g.lineTo(px(0.75), y1); g.lineTo(px(-0.1), y0 + h * 0.18); g.fill();
  } else if (style === 'flag') {
    g.lineWidth = h * 0.13;
    for (const t of [0.3, 0.62]) { g.beginPath(); g.moveTo(px(-0.1), y0 + h * t); g.quadraticCurveTo(px(0.45), y0 + h * (t - 0.16), px(1.1), y0 + h * (t + 0.1)); g.stroke(); }
  } else if (style === 'cross') {
    const [cx, cy] = [px(0.36), y0 + h * 0.55], a = h * 0.07; g.fillRect(cx - a, cy - a * 3, a * 2, a * 6); g.fillRect(cx - a * 3, cy - a, a * 6, a * 2);
  } else if (style === 'disc') {
    g.beginPath(); g.arc(px(0.33), y0 + h * 0.48, h * 0.17, 0, 7); g.fill();
  } else if (style === 'sweep') {
    g.beginPath(); g.moveTo(px(-0.1), y1 + 2); g.quadraticCurveTo(px(0.5), y1 - h * 0.12, px(0.32), y0 - 2); g.quadraticCurveTo(px(0.28), y1 - h * 0.34, px(-0.1), y1 - h * 0.3); g.fill();
  }
}

// Inverted hull: the model swollen along smoothed normals, drawn back faces only, leaves a dark rim around it.
export const outlineWidth = { value: 0.3 };
export const OUTLINE = new THREE.MeshBasicMaterial({ color: '#222a38', side: THREE.BackSide });
OUTLINE.onBeforeCompile = s => {
  s.uniforms.outlineWidth = outlineWidth;
  s.vertexShader = 'uniform float outlineWidth;\n' + s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normal * outlineWidth;');
};

const lit = new Set();
let glow = 0;
const toon = extra => { const m = new THREE.MeshToonMaterial({ gradientMap: TONES, vertexColors: true, emissiveIntensity: glow, ...extra }); lit.add(m); return m; };
export const GEAR = toon({ emissive: '#20242a' });
export const PLAIN = toon({ emissive: '#4a4f55' });

// By night models are lit from within a little, as a floodlit apron lights them, so they stay readable over dark ground.
export function setNight(night) {
  glow = 0.55 * night;
  for (const m of lit) m.emissiveIntensity = glow;
}

const shapes = new Map(), sheets = new Map();
export function model(dims, code) {
  const key = dims.join();
  if (!shapes.has(key)) {
    const sp = spec(dims), parts = shapeOf(sp);
    for (const p of parts) p.deleteAttribute('uv');
    const geometry = mergeGeometries(parts), airliner = sp.kind !== 'vehicle' && sp.kind !== 'heli';
    if (airliner) sheetUVs(geometry, sp.E);
    const hull = new THREE.BufferGeometry();
    hull.setAttribute('position', geometry.attributes.position.clone());
    const outline = mergeVertices(hull, 1e-3);
    outline.computeVertexNormals();
    shapes.set(key, { sp, geometry, outline, gear: airliner ? gearOf(sp) : null });
  }
  const shape = shapes.get(key), id = `${code}|${key}`;
  if (!sheets.has(id)) {
    if (!shape.gear) sheets.set(id, PLAIN);
    else { const map = paintSheet(shape.sp, code); sheets.set(id, toon({ map, emissive: '#ffffff', emissiveMap: map })); }
  }
  return { ...shape, material: sheets.get(id) };
}
