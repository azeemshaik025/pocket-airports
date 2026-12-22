// Builds the static diorama from airport.json: ground layers, runway paint, buildings, elevated taxiways and night lights.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const BRIDGE_Y = 9;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const COLORS = {
  land: '#d6c6a2', urban: '#d3c7b2', aerodrome: '#c4bf8c', grass: '#a9b46e', wood: '#7f9356', scrub: '#c1b585',
  sand: '#dfcfa6', water: '#7aa7ae', cantonment: '#a3ad74', farm: '#b7ae7a', wetland: '#7d9257', road: '#8c8a84', rail: '#7d6f63', apron: '#c9c5bc', taxiway: '#7b7e80',
  runway: '#55595e', taxiLine: '#f0c02c', paint: '#f7f7f2', bridge: '#c9c5bc',
};

export const ROAD_WIDTH = { motorway: 26, trunk: 22, primary: 16, secondary: 12, tertiary: 9 };

// Ground layers are coplanar at y=0; they skip the depth buffer and draw in renderOrder, like paint on a board.
function groundMesh(geometry, color, order) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, depthWrite: false }));
  mesh.renderOrder = order;
  mesh.receiveShadow = true;
  return mesh;
}

function polygons(list) {
  const geoms = list.map(({ outer, holes }) => {
    const shape = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, -z)));
    shape.holes = holes.map(h => new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
    return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
  });
  return geoms.length ? mergeGeometries(geoms) : null;
}

class Quads {
  pos = []; idx = [];
  add(corners, y = 0) {
    const base = this.pos.length / 3;
    for (const [x, z] of corners) this.pos.push(x, y, z);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  // A rectangle centred at (x, z), `len` along unit vector (ux, uz), `w` across it.
  rect(x, z, ux, uz, len, w, y) {
    const a = len / 2, b = w / 2;
    this.add([[x - ux * a - uz * b, z - uz * a + ux * b], [x + ux * a - uz * b, z + uz * a + ux * b], [x + ux * a + uz * b, z + uz * a - ux * b], [x - ux * a + uz * b, z - uz * a - ux * b]], y);
  }
  // A straight bar from the first point to the last, a quarter of its width past each: a runway.
  bar(line, w, y = 0) {
    const [x0, z0] = line[0], [x1, z1] = line.at(-1), len = Math.hypot(x1 - x0, z1 - z0);
    this.rect((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / len, (z1 - z0) / len, len + w * 0.5, w, y);
  }
  // A line with round joins and ends, so the edge of a bend is a curve and not the corners of its rectangles.
  strip(line, w, y = 0) {
    const n = clamp(Math.ceil(w * 1.2), 8, 40);
    line.forEach(([x, z], i) => {
      const base = this.pos.length / 3;
      for (let k = 0; k < n; k++) this.pos.push(x + Math.cos(k / n * 2 * Math.PI) * w / 2, y, z + Math.sin(k / n * 2 * Math.PI) * w / 2);
      for (let k = 2; k < n; k++) this.idx.push(base, base + k, base + k - 1);
      if (!i) return;
      const [x0, z0] = line[i - 1], len = Math.hypot(x - x0, z - z0);
      if (len > 0.01) this.rect((x0 + x) / 2, (z0 + z) / 2, (x - x0) / len, (z - z0) / len, len, w, y);
    });
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setIndex(this.idx);
    return g;
  }
}

const strips = (lines, width, y = 0) => {
  const q = new Quads();
  for (const l of lines) q.strip(l.line ?? l, typeof width === 'function' ? width(l) : width, y);
  return q.geometry();
};

const bars = (lines, width) => {
  const q = new Quads();
  for (const l of lines) q.bar(l.line, width(l));
  return q.geometry();
};

// Calls fn every `step` metres along a line and returns its length.
function along(line, step, fn) {
  let next = 0, travelled = 0;
  for (let i = 1; i < line.length; i++) {
    const [x0, z0] = line[i - 1], [x1, z1] = line[i];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (!len) continue;
    for (; next <= travelled + len; next += step) {
      const s = next - travelled;
      fn(x0 + (x1 - x0) * s / len, z0 + (z1 - z0) * s / len, (x1 - x0) / len, (z1 - z0) / len);
    }
    travelled += len;
  }
  return travelled;
}

const bearing = (ux, uz) => (Math.atan2(ux, -uz) * 180 / Math.PI + 360) % 360;

function designatorTexture(text) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const [num, side] = [text.replace(/[LRC]$/, ''), text.match(/[LRC]$/)?.[0]];
  g.font = 'bold 120px system-ui, sans-serif';
  g.fillText(num, 128, side ? 80 : 128);
  if (side) g.fillText(side, 128, 196);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  return tex;
}

function runwayPaint(runways, group, designators) {
  const paint = new Quads();
  for (const r of runways) {
    const [ax, az] = r.line[0], [bx, bz] = r.line.at(-1);
    const L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L, w = r.width;
    const at = (s, off) => [ax + ux * s - uz * off, az + uz * s + ux * off];
    for (let s = 120; s < L - 120; s += 50) paint.rect(...at(s + 15, 0), ux, uz, 30, 1.8);
    for (const off of [-(w / 2 - 1.5), w / 2 - 1.5]) paint.rect(...at(L / 2, off), ux, uz, L, 1.6);
    const parts = r.ref.split('/');
    for (const [s, dir] of [[0, 1], [L, -1]]) {
      const keys = w >= 60 ? 8 : 6, span = w / 2 - 3;
      for (let i = 0; i < keys; i++) for (const side of [-1, 1]) paint.rect(...at(s + dir * 21, side * (2.5 + (i + 0.5) * span / keys)), ux, uz, 30, 2.2);
      for (const side of [-1, 1]) paint.rect(...at(s + dir * 420, side * (w / 4 + 1)), ux, uz, 45, 9);
      const hdg = bearing(ux * dir, uz * dir);
      const label = parts.reduce((best, p) => {
        const diff = Math.abs(((parseInt(p, 10) * 10 - hdg + 540) % 360) - 180);
        return diff < best.diff ? { p, diff } : best;
      }, { p: '', diff: 999 }).p;
      if (!label) continue;
      const mat = new THREE.MeshLambertMaterial({ map: designatorTexture(label), transparent: true, depthWrite: false, alphaTest: 0.3 });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(26, 26).rotateX(-Math.PI / 2), mat);
      const [px, pz] = at(s + dir * 62, 0);
      mesh.position.set(px, 0, pz);
      mesh.rotation.y = Math.atan2(-ux * dir, -uz * dir);
      mesh.renderOrder = -74;
      mesh.receiveShadow = true;
      group.add(mesh);
      designators.push(mesh);
    }
  }
  return paint.geometry();
}

function orient(ring, sign) {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return Math.sign(a) === sign || !a ? ring : ring.slice().reverse();
}

const ROOFS = ['#e6dfd2', '#ddd3c2', '#efe9de', '#d9cdb8', '#e8d9c8', '#cfc7bb', '#d8b89c', '#e3d5c5', '#c9bfb2'].map(c => new THREE.Color(c));
const KIND_ROOF = { terminal: new THREE.Color('#eceeef'), hangar: new THREE.Color('#dfe4e8') };

// Outer rings run clockwise in (x, z) so each wall's left normal faces out; holes run the other way and face the courtyard.
// `facade` tells the painter's window pattern what each wall is: 0 house, 1 office or shed, 2 terminal, 3 hangar.
function buildingGeometry(list) {
  const pos = [], nor = [], col = [], idx = [], facade = [];
  const wall = new THREE.Color();
  list.forEach((b, i) => {
    if (b.outer.length < 4) return;
    const roof = b.roof ?? KIND_ROOF[b.kind] ?? ROOFS[(i * 2654435761 >>> 0) % ROOFS.length];
    wall.copy(b.wall ?? roof).multiplyScalar(b.wall ? 0.95 : 0.8);
    const rings = [orient(b.outer, -1), ...b.holes.filter(h => h.length > 3).map(h => orient(h, 1))];
    const flat = rings.map(r => r.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, z)));
    const tris = THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1));
    const all = flat.flat();
    const base = pos.length / 3, f = { terminal: 2, hangar: 3 }[b.kind] ?? (b.h > 12 ? 1 : 0);
    for (const v of all) { pos.push(v.x, b.h, v.y); nor.push(0, 1, 0); col.push(roof.r, roof.g, roof.b); facade.push(f); }
    for (const [p, q, r] of tris) {
      const A = all[p], B = all[q], C = all[r];
      const up = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y) > 0;
      idx.push(base + p, base + (up ? q : r), base + (up ? r : q));
    }
    for (const ring of rings) for (let k = 0; k < ring.length - 1; k++) {
      const [x0, z0] = ring[k], [x1, z1] = ring[k + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (!len) continue;
      const w = pos.length / 3;
      pos.push(x0, 0, z0, x1, 0, z1, x1, b.h, z1, x0, b.h, z0);
      for (let n = 0; n < 4; n++) { nor.push(-(z1 - z0) / len, 0, (x1 - x0) / len); col.push(wall.r, wall.g, wall.b); facade.push(f); }
      idx.push(w, w + 1, w + 2, w, w + 2, w + 3);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('facade', new THREE.Float32BufferAttribute(facade, 1));
  g.setIndex(idx);
  return g;
}

function bridgeGeometry(bridges) {
  const parts = [];
  for (const b of bridges) for (let i = 1; i < b.line.length; i++) {
    const [x0, z0] = b.line[i - 1], [x1, z1] = b.line[i];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 1) continue;
    const deck = new THREE.BoxGeometry(b.width + 8, 2, len + 4).rotateY(Math.atan2(x1 - x0, z1 - z0)).translate((x0 + x1) / 2, BRIDGE_Y - 1, (z0 + z1) / 2);
    parts.push(deck.toNonIndexed());
    for (let s = 20; s < len; s += 45) {
      const t = s / len;
      parts.push(new THREE.BoxGeometry(5, BRIDGE_Y - 2, 5).translate(x0 + (x1 - x0) * t, (BRIDGE_Y - 2) / 2, z0 + (z1 - z0) * t).toNonIndexed());
    }
  }
  return parts.length ? mergeGeometries(parts) : null;
}

let glow;
export function glowTexture() {
  if (glow) return glow;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.8)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return (glow = new THREE.CanvasTexture(c));
}

// Sized in pixels, and smaller the further out the view, so distant lights read as points and never swallow aircraft.
function lightPoints(points, color, px) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const m = new THREE.PointsMaterial({ map: glowTexture(), color, size: px, sizeAttenuation: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  m.userData.px = px;
  return new THREE.Points(g, m);
}

function nightLights(a) {
  const edge = [], centre = [], ends = [], taxi = [], street = [], approach = [], red = [];
  for (const r of a.runways) {
    const [ax, az] = r.line[0], [bx, bz] = r.line.at(-1);
    const L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L, h = r.width / 2 + 1;
    for (let s = 0; s <= L; s += 60) for (const o of [-h, h]) edge.push(ax + ux * s - uz * o, 1, az + uz * s + ux * o);
    for (let s = 15; s < L; s += 30) centre.push(ax + ux * s, 0.5, az + uz * s);
    for (const s of [-3, L + 3]) for (let o = -h; o <= h; o += 4) ends.push(ax + ux * s - uz * o, 1, az + uz * s + ux * o);
    // Each end is led in to by 720 m of approach lights with a crossbar at 300 m, and a PAPI beside the touchdown zone.
    const put = (list, s, o) => list.push(ax + ux * s - uz * o, 1, az + uz * s + ux * o);
    for (const [end, out] of [[0, -1], [L, 1]]) {
      for (let s = 60; s <= 720; s += 30) for (const o of [-2.5, 2.5]) put(approach, end + out * s, o);
      for (let o = -15; o <= 15; o += 3) put(approach, end + out * 300, o);
      for (let k = 0; k < 4; k++) put(k < 2 ? red : approach, end - out * 320, out * (h + 14 + k * 9));
    }
  }
  for (const t of a.taxiways) along(t.line, 60, (x, z) => taxi.push(x, (t.bridge ? BRIDGE_Y : 0) + 0.5, z));
  for (const r of a.roads) if (ROAD_WIDTH[r.cls] >= 12) along(r.line, 90, (x, z, ux, uz) => street.push(x - uz * ROAD_WIDTH[r.cls] / 2, 9, z + ux * ROAD_WIDTH[r.cls] / 2));
  return [
    lightPoints(edge, '#fff3d6', 5), lightPoints(centre, '#ffffff', 2.5), lightPoints(ends, '#5dff8a', 4),
    lightPoints(taxi, '#3dff7d', 2.5), lightPoints(street, '#ffad4d', 3.5), lightPoints(approach, '#fff6e2', 3.2), lightPoints(red, '#ff4a3a', 4),
  ];
}

// Three flat tones, the way an illustration shades a surface; shared by buildings and aircraft.
export const TONES = new THREE.DataTexture(new Uint8Array([84, 150, 196]), 3, 1, THREE.RedFormat);
TONES.minFilter = TONES.magFilter = THREE.NearestFilter;
TONES.needsUpdate = true;

export { Quads, strips, along, polygons, buildingGeometry };

// Mapped levels undercount a terminal's height: Mumbai's T2, 40 m tall, is tagged with three. None is drawn below 20 m.
const tall = b => (b.kind === 'terminal' && b.h < 20 && b.h > 5 && b.outer.length > 20 ? { ...b, h: 20 } : b);

// Some aprons are traced as a staircase of small right angles where the real edge runs straight: each stair becomes the
// middle of its tread.
function unstair(ring) {
  const p = ring.slice(0, -1), n = p.length, at = i => p[(i + n) % n];
  const corner = i => {
    const [ax, az] = at(i - 1), [bx, bz] = at(i), [cx, cz] = at(i + 1), u = Math.hypot(bx - ax, bz - az), v = Math.hypot(cx - bx, cz - bz);
    const cross = ((bx - ax) * (cz - bz) - (bz - az) * (cx - bx)) / (u * v);
    return u < 15 && v < 15 && Math.abs(cross) > 0.8 ? Math.sign(cross) : 0;
  };
  const stair = p.map((_, i) => corner(i) && (corner(i - 1) === -corner(i) || corner(i + 1) === -corner(i)));
  const out = p.map((q, i) => (stair[i] ? [(q[0] + at(i + 1)[0]) / 2, (q[1] + at(i + 1)[1]) / 2] : q));
  return [...out, out[0]];
}

// The parts of the scene that stand up: elevated taxiways and buildings.
function solidsOf(a, buildingMaterial) {
  const bridges = a.taxiways.filter(t => t.bridge), geometry = bridgeGeometry(bridges), solids = [];
  const add = (g, material, casts) => { const m = new THREE.Mesh(g, material); m.castShadow = casts; m.receiveShadow = true; solids.push(m); return m; };
  if (geometry) {
    add(geometry, new THREE.MeshLambertMaterial({ color: COLORS.bridge }), true);
    add(strips(bridges, t => t.width, BRIDGE_Y + 0.05), new THREE.MeshLambertMaterial({ color: COLORS.taxiway }), false);
    add(strips(bridges, 1.3, BRIDGE_Y + 0.1), new THREE.MeshLambertMaterial({ color: COLORS.taxiLine }), false);
  }
  return { solids, buildings: add(buildingGeometry(a.buildings), buildingMaterial, true) };
}

// Everything the painter draws from.
export function buildWorld(scene, a) {
  for (const x of a.areas) if (x.kind === 'apron') x.outer = unstair(x.outer);
  a.buildings = a.buildings.map(tall);
  const group = new THREE.Group();
  const byKind = k => a.areas.filter(x => x.kind === k);
  // Kept by name so the painter can texture them.
  const layers = {}, designators = [];
  const layer = (geometry, color, order, kind) => geometry && group.add(layers[kind] = groundMesh(geometry, color, order));

  layer(new THREE.PlaneGeometry(80000, 80000).rotateX(-Math.PI / 2), COLORS.land, -100, 'land');
  for (const k of ['cantonment', 'farm']) layer(polygons(byKind(k)), COLORS[k], -97, k);
  layer(polygons(byKind('urban')), COLORS.urban, -96, 'urban');
  layer(polygons(byKind('aerodrome')), COLORS.aerodrome, -95, 'aerodrome');
  for (const k of ['sand', 'scrub', 'grass', 'wood', 'wetland']) layer(polygons(byKind(k)), COLORS[k], -92, k);
  layer(polygons(byKind('water')), COLORS.water, -90, 'water');
  layer(strips(a.roads, r => ROAD_WIDTH[r.cls] ?? 8), COLORS.road, -88, 'road');
  layer(strips(a.rail.filter(r => !r.tunnel), 7), COLORS.rail, -87, 'rail');
  layer(polygons(byKind('apron')), COLORS.apron, -86, 'apron');
  layers.apron.material.emissive.set('#5a4a33');
  layers.apron.material.emissiveIntensity = 0;
  const ground = a.taxiways.filter(t => !t.bridge);
  layer(strips(ground, t => t.width), COLORS.taxiway, -84, 'taxiway');
  layer(bars(a.runways, r => r.width), COLORS.runway, -82, 'runway');
  layer(strips(ground.filter(t => t.width < 40), 1.3), COLORS.taxiLine, -80, 'taxiLine');
  layer(runwayPaint(a.runways, group, designators), COLORS.paint, -78, 'paint');

  const buildingMaterial = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: TONES, emissive: '#ffc77a', emissiveIntensity: 0 });
  const { solids, buildings } = solidsOf(a, buildingMaterial);
  group.add(...solids);
  scene.add(group);
  return { group, layers, designators, solids, buildings };
}

// What the page needs over the painting: buildings as depth alone, so aircraft pass behind them, a clear ground that
// takes aircraft shadows, and the airfield's lights.
export function buildSite(scene, a) {
  a.buildings = a.buildings.map(tall);
  for (const m of solidsOf(a, null).solids) {
    // Drawn before anything they hide, or what is behind them is already on screen.
    Object.assign(m, { material: new THREE.MeshBasicMaterial({ colorWrite: false }), castShadow: false, receiveShadow: false, renderOrder: -500 });
    scene.add(m);
  }
  const shade = new THREE.ShadowMaterial({ color: '#1b2140', opacity: 0.36 });
  const shadows = new THREE.Mesh(new THREE.PlaneGeometry(80000, 80000).rotateX(-Math.PI / 2), shade);
  shadows.receiveShadow = true;
  const lights = nightLights(a);
  scene.add(shadows, ...lights);

  // Aircraft taxiing across the Eastern Cross Taxiway ride on the deck, not on the road under it.
  const segments = a.taxiways.filter(t => t.bridge).flatMap(b => b.line.slice(1).map((p, i) => [b.line[i], p, b.width / 2 + 4]));
  return {
    groundY(x, z) {
      for (const [[x0, z0], [x1, z1], half] of segments) {
        const dx = x1 - x0, dz = z1 - z0, t = clamp(((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz), 0, 1);
        if (Math.hypot(x - x0 - dx * t, z - z0 - dz * t) < half) return BRIDGE_Y;
      }
      return 0;
    },
    setNight(n) {
      shade.opacity = 0.36 - 0.1 * n;
      for (const p of lights) { p.material.opacity = n * 0.95; p.visible = n > 0.02; }
    },
    setZoom(mpp) {
      const scale = clamp(2.4 / mpp, 0.85, 1.1) * Math.min(devicePixelRatio, 2);
      for (const p of lights) p.material.size = p.material.userData.px * scale;
    },
  };
}
