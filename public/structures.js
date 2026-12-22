// The painter's detailed buildings: glazed terminals under vaulted roofs, barrel hangars, flat roofs with parapets, plant
// and solar panels, houses with stair heads and water tanks, control towers. The page only needs their plain outlines.
import * as THREE from 'three';

export function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function inside(ring, x, z) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}
export const inPolygon = (p, x, z) => inside(p.outer, x, z) && !p.holes.some(h => inside(h, x, z));
const signedArea = ring => ring.reduce((s, [x, z], i) => { const [x1, z1] = ring[(i + 1) % ring.length]; return s + x * z1 - x1 * z; }, 0) / 2;
export const areaOf = ring => Math.abs(signedArea(ring));

export function longestEdge(ring) {
  let best = [1, 0], len = 0;
  for (let i = 1; i < ring.length; i++) {
    const dx = ring[i][0] - ring[i - 1][0], dz = ring[i][1] - ring[i - 1][1], l = Math.hypot(dx, dz);
    if (l > len) { len = l; best = [dx / l, dz / l]; }
  }
  return best;
}

// The box around a ring along its longest edge: centre, unit axes, and half sizes along and across.
function orientedBox(ring) {
  const [ux, uz] = longestEdge(ring), vx = -uz, vz = ux;
  const us = ring.map(([x, z]) => x * ux + z * uz), vs = ring.map(([x, z]) => x * vx + z * vz);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs), u = (u0 + u1) / 2, v = (v0 + v1) / 2;
  return { x: u * ux + v * vx, z: u * uz + v * vz, ux, uz, vx, vz, a: (u1 - u0) / 2, b: (v1 - v0) / 2 };
}

// What a wall shows, read by textureWalls() in detail.js.
export const FACADE = { house: 0, office: 1, terminal: 2, hangar: 3, plain: 4, glass: 5 };

const tint = new Map();
const rgb = c => { if (!tint.has(c)) tint.set(c, new THREE.Color(c)); return tint.get(c); };

export class Solid {
  pos = []; nor = []; col = []; fac = []; idx = [];
  face(points, normal, color, facade = FACADE.plain) {
    const base = this.pos.length / 3, c = rgb(color);
    for (const [x, y, z] of points) { this.pos.push(x, y, z); this.nor.push(...normal); this.col.push(c.r, c.g, c.b); this.fac.push(facade); }
    const [a, b, d] = points, e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const front = (e[1] * f[2] - e[2] * f[1]) * normal[0] + (e[2] * f[0] - e[0] * f[2]) * normal[1] + (e[0] * f[1] - e[1] * f[0]) * normal[2] > 0;
    for (let i = 2; i < points.length; i++) this.idx.push(base, base + (front ? i - 1 : i), base + (front ? i : i - 1));
  }
  wall([x0, z0], [x1, z1], y0, y1, color, facade) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len > 0.01) this.face([[x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0]], [-(z1 - z0) / len, 0, (x1 - x0) / len], color, facade);
  }
  cap(rings, y, color) {
    const flat = rings.map(r => r.map(([x, z]) => new THREE.Vector2(x, z))), all = flat.flat(), base = this.pos.length / 3, c = rgb(color);
    for (const v of all) { this.pos.push(v.x, y, v.y); this.nor.push(0, 1, 0); this.col.push(c.r, c.g, c.b); this.fac.push(FACADE.plain); }
    for (const [p, q, r] of THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1))) {
      const A = all[p], B = all[q], C = all[r], up = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y) > 0;
      this.idx.push(base + p, base + (up ? q : r), base + (up ? r : q));
    }
  }
  // A box `len` along (ux, uz) and `w` across it, standing on y0.
  box(x, z, ux, uz, len, w, y0, h, color, { facade = FACADE.plain, top = color } = {}) {
    const a = len / 2, b = w / 2, at = (s, t) => [x + ux * s - uz * t, z + uz * s + ux * t];
    const c = [at(-a, b), at(a, b), at(a, -b), at(-a, -b)];
    for (let i = 0; i < 4; i++) this.wall(c[i], c[(i + 1) % 4], y0, y0 + h, color, facade);
    this.face(c.map(([px, pz]) => [px, y0 + h, pz]), [0, 1, 0], top);
  }
  drum(x, z, r0, r1, y0, y1, color, { sides = 12, facade = FACADE.plain, top = color } = {}) {
    const at = (i, r) => { const t = i / sides * Math.PI * 2; return [x + Math.cos(t) * r, z + Math.sin(t) * r]; };
    for (let i = 0; i < sides; i++) {
      const [ax, az] = at(i, r0), [bx, bz] = at(i + 1, r0), [cx, cz] = at(i + 1, r1), [dx, dz] = at(i, r1), t = (i + 0.5) / sides * Math.PI * 2;
      this.face([[ax, y0, az], [bx, y0, bz], [cx, y1, cz], [dx, y1, dz]], [Math.cos(t), 0, Math.sin(t)], color, facade);
    }
    this.face(Array.from({ length: sides }, (_, i) => { const [px, pz] = at(i, r1); return [px, y1, pz]; }), [0, 1, 0], top);
  }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('facade', new THREE.Float32BufferAttribute(this.fac, 1));
    g.setIndex(this.idx);
    const m = new THREE.Mesh(g, material);
    m.castShadow = m.receiveShadow = true;
    return m;
  }
}

// A ring without its closing point or needless ones, wound so each wall's normal in Solid.wall points out of the solid.
function clean(ring, hole = false) {
  let r = ring.slice(0, -1).filter(([x, z], i, all) => { const [px, pz] = all[(i + all.length - 1) % all.length]; return Math.hypot(x - px, z - pz) > 0.3; });
  r = r.filter(([x, z], i) => {
    const [ax, az] = r[(i + r.length - 1) % r.length], [bx, bz] = r[(i + 1) % r.length];
    return Math.abs((x - ax) * (bz - z) - (z - az) * (bx - x)) > 0.02 * Math.hypot(x - ax, z - az) * Math.hypot(bx - x, bz - z);
  });
  return (signedArea(r) < 0) !== hole ? r : r.reverse();
}

// The outer ring then the courtyards, without any that shrink to nothing.
const ringsOf = b => [clean(b.outer), ...b.holes.filter(h => h.length > 3).map(h => clean(h, true)).filter(h => h.length > 2)];

// Moves every wall out by d (in, when negative), mitred, with sharp corners cut short.
function offset(r, d) {
  return r.map(([x, z], i) => {
    const [ax, az] = r[(i + r.length - 1) % r.length], [bx, bz] = r[(i + 1) % r.length];
    const l0 = Math.hypot(x - ax, z - az) || 1, l1 = Math.hypot(bx - x, bz - z) || 1;
    const n0 = [-(z - az) / l0, (x - ax) / l0], n1 = [-(bz - z) / l1, (bx - x) / l1];
    const k = d / Math.max(0.5, 1 + n0[0] * n1[0] + n0[1] * n1[1]);
    return [x + (n0[0] + n1[0]) * k, z + (n0[1] + n1[1]) * k];
  });
}

const loop = (r, fn) => r.forEach((p, i) => fn(p, r[(i + 1) % r.length]));

// Distance to the nearest wall and the unit direction away from it.
function depthIn(edges, x, z) {
  let d = Infinity, nx = 0, nz = 0;
  for (const [ax, az, dx, dz, l2] of edges) {
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)), px = x - ax - t * dx, pz = z - az - t * dz, q = px * px + pz * pz;
    if (q < d) { d = q; nx = px; nz = pz; }
  }
  d = Math.sqrt(d) || 1e-6;
  return { d, nx: nx / d, nz: nz / d };
}

const WHITE = '#f4f3ee', SEAM = '#d3d8da', SKYLIGHT = '#5f9fbd', STEEL = '#b9c2c9', PANEL = '#24406b', DARK = '#3b434d';

// Solar panels in tilted rows, clear of anything `ok` refuses.
function solar(s, box, y, ok, step = 5) {
  const { ux, uz, vx, vz } = box;
  for (let v = -box.b + 4; v < box.b - 3; v += step) for (let u = -box.a + 5; u < box.a - 5; u += 8.4) {
    const x = box.x + ux * u + vx * v, z = box.z + uz * u + vz * v;
    if (![[-4, -1.5], [4, -1.5], [4, 1.5], [-4, 1.5]].every(([a, b]) => ok(x + ux * a + vx * b, z + uz * a + vz * b))) continue;
    const at = (a, b, h) => [x + ux * a + vx * b, y + h, z + uz * a + vz * b];
    s.face([at(-4, 1.5, 0.5), at(4, 1.5, 0.5), at(4, -1.5, 1.3), at(-4, -1.5, 1.3)], [vx * 0.25, 0.97, vz * 0.25], PANEL);
    s.wall([x - ux * 4 - vx * 1.5, z - uz * 4 - vz * 1.5], [x + ux * 4 - vx * 1.5, z + uz * 4 - vz * 1.5], y, y + 1.3, '#8d98a5');
  }
}

// An air handler: a cabinet with dark fans on top.
function plant(s, x, z, ux, uz, y, len, w, h) {
  s.box(x, z, ux, uz, len, w, y, h, '#dfe3e5');
  const fans = Math.max(1, Math.round(len / w));
  for (let i = 0; i < fans; i++) {
    const t = (i + 0.5) / fans * len - len / 2;
    s.drum(x + ux * t, z + uz * t, w * 0.36, w * 0.36, y + h, y + h + 0.25, STEEL, { sides: 10, top: DARK });
  }
}

// A glass box under a white roof that oversails it, then swells to a vault `reach` metres in from the edge. Skylights run
// in from the walls; where the hall is wider than its vaults, rows of north lights cover the middle.
export function terminal(s, b, seed) {
  const rnd = random(seed), rings = ringsOf(b), h = b.h, big = areaOf(b.outer) > 9000;
  for (const r of rings) loop(r, (p, q) => s.wall(p, q, 0, h - 1.4, '#e4e7e6', FACADE.terminal));
  const roof = rings.map(r => offset(r, big ? 3.2 : 1.6));
  for (const r of roof) loop(r, (p, q) => s.wall(p, q, h - 1.6, h, WHITE));
  s.cap(roof, h, WHITE);

  const edges = rings.flatMap(r => r.map(([x, z], i) => { const [bx, bz] = r[(i + 1) % r.length]; return [x, z, bx - x, bz - z, (bx - x) ** 2 + (bz - z) ** 2]; }));
  const poly = { outer: rings[0], holes: rings.slice(1) };
  const rise = big ? 5.5 : 2.5, reach = big ? 24 : 11, START = 3.6;
  const lift = d => Math.sin(Math.min(1, Math.max(0, (d - START) / reach)) * Math.PI / 2) * rise;
  const slope = d => (d < START || d > START + reach ? 0 : Math.cos((d - START) / reach * Math.PI / 2) * rise * Math.PI / 2 / reach);

  const box = orientedBox(b.outer), { ux, uz, vx, vz } = box, CELL = 2.4, nu = Math.ceil(box.a * 2 / CELL) + 1, nv = Math.ceil(box.b * 2 / CELL) + 1;
  const ids = new Int32Array(nu * nv).fill(-1), white = rgb(WHITE);
  const xz = (i, j) => { const u = i * CELL - box.a, v = j * CELL - box.b; return [box.x + ux * u + vx * v, box.z + uz * u + vz * v]; };
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const [x, z] = xz(i, j);
    if (!inPolygon(poly, x, z)) continue;
    const { d, nx, nz } = depthIn(edges, x, z), k = slope(d), l = Math.hypot(1, k);
    ids[j * nu + i] = s.pos.length / 3;
    s.pos.push(x, h - 0.15 + lift(d), z); s.nor.push(-nx * k / l, 1 / l, -nz * k / l); s.col.push(white.r, white.g, white.b); s.fac.push(FACADE.plain);
  }
  for (let j = 1; j < nv; j++) for (let i = 1; i < nu; i++) {
    const p = ids[(j - 1) * nu + i - 1], q = ids[(j - 1) * nu + i], r = ids[j * nu + i], t = ids[j * nu + i - 1];
    if (p >= 0 && q >= 0 && r >= 0 && t >= 0) s.idx.push(p, r, q, p, t, r);
  }

  // A strip on the vault from depth d0 to d1, straight in from the wall.
  const rib = (x, z, ex, ez, nx, nz, d0, d1, w, color, up) => {
    for (let d = d0; d < d1 - 0.5; d += 3) {
      const e = Math.min(d1, d + 3), k = slope((d + e) / 2), l = Math.hypot(1, k), at = (t, dd) => [x + ex * t + nx * dd, h - 0.15 + lift(dd) + up, z + ez * t + nz * dd];
      s.face([at(-w / 2, d), at(w / 2, d), at(w / 2, e), at(-w / 2, e)], [-nx * k / l, 1 / l, -nz * k / l], color);
    }
  };
  for (const r of rings) loop(r, ([ax, az], [bx, bz]) => {
    const len = Math.hypot(bx - ax, bz - az), ex = (bx - ax) / len, ez = (bz - az) / len, nx = ez, nz = -ex;
    if (len < 12) return;
    const n = Math.floor((len - 8) / 6.5), first = (len - (n - 1) * 6.5) / 2;
    for (let i = 0; i < n; i++) {
      const t = first + i * 6.5, x = ax + ex * t, z = az + ez * t;
      let d = START + 1;
      while (d < START + reach + 2 && inPolygon(poly, x + nx * (d + 1), z + nz * (d + 1)) && depthIn(edges, x + nx * (d + 1), z + nz * (d + 1)).d > d + 0.6) d += 1;
      if (d < START + 4) continue;
      rib(x, z, ex, ez, nx, nz, START, d, 0.45, SEAM, 0.12);
      if (big && i % 3 === 1) rib(x, z, ex, ez, nx, nz, START + 3.5, d - 2.5, 2.6, SKYLIGHT, 0.22);
    }
  });

  const flat = (x, z, m = 3) => inPolygon(poly, x, z) && depthIn(edges, x, z).d > START + reach + m, top = h + rise - 0.2;
  if (!big) return;
  for (let v = -box.b + 6; v < box.b; v += 13) for (let u = -box.a; u < box.a; u += 12) {
    const x = box.x + ux * u + vx * v, z = box.z + uz * u + vz * v;
    if (!flat(x - ux * 6, z - uz * 6) || !flat(x + ux * 6, z + uz * 6)) continue;
    const at = (a, c, y) => [x + ux * a + vx * c, top + y, z + uz * a + vz * c];
    s.face([at(-6, 3.4, 0), at(6, 3.4, 0), at(6, -1.6, 2.4), at(-6, -1.6, 2.4)], [vx * 0.43, 0.9, vz * 0.43], WHITE);
    s.face([at(6, -3, 0), at(-6, -3, 0), at(-6, -1.6, 2.4), at(6, -1.6, 2.4)], [-vx * 0.86, 0.5, -vz * 0.86], SKYLIGHT);
    if (rnd() < 0.1) plant(s, x + vx * 6.4, z + vz * 6.4, ux, uz, top, 8, 3, 2);
  }
}

// Barrel vaults side by side along the building, with steel doors in the gables.
const HANGAR_ROOFS = ['#e3e8ea', '#c6d5dd', '#d9ddd6', '#b8cbd6', '#e9e2d3'], TRIMS = ['#2f5f9e', '#b9433b', '#3c7d6a', '#5b6773'];
export function hangar(s, b, seed) {
  const box = orientedBox(b.outer);
  if (areaOf(b.outer) < 0.78 * 4 * box.a * box.b) { block(s, { ...b, wall: '#dfe2e2', roof: '#cfd6da' }, seed); return; }
  const rnd = random(seed), roof = HANGAR_ROOFS[Math.floor(rnd() * HANGAR_ROOFS.length)], trim = TRIMS[Math.floor(rnd() * TRIMS.length)];
  // The vault spans the short side, in bays of about 42 m.
  const { x, z, ux, uz, vx, vz, a, b: half } = box, bays = Math.max(1, Math.round(half * 2 / 42)), W = half * 2 / bays, rise = Math.min(7, W * 0.2), eave = b.h - rise * 0.6, SEG = 10;
  const at = (u, v, y) => [x + ux * u + vx * v, y, z + uz * u + vz * v];
  const g = (u, v) => [x + ux * u + vx * v, z + uz * u + vz * v];
  const c = [g(-a, half), g(a, half), g(a, -half), g(-a, -half)];
  loop(c, (p, q) => { s.wall(p, q, 0, eave - 1.6, '#e9ebea', FACADE.hangar); s.wall(p, q, eave - 1.6, eave, trim); });
  for (let n = 0; n < bays; n++) {
    const mid = -half + (n + 0.5) * W, arc = t => [mid + (t - 0.5) * W, eave + Math.sin(t * Math.PI) ** 0.8 * rise];
    for (let i = 0; i < SEG; i++) {
      const [v0, y0] = arc(i / SEG), [v1, y1] = arc((i + 1) / SEG), l = Math.hypot(v1 - v0, y1 - y0), up = (v1 - v0) / l, out = -(y1 - y0) / l;
      s.face([at(-a, v0, y0), at(a, v0, y0), at(a, v1, y1), at(-a, v1, y1)], [vx * out, up, vz * out], roof);
      for (const e of [-1, 1]) s.face([at(a * e, mid, eave), at(a * e, v0, y0), at(a * e, v1, y1)], [ux * e, 0, uz * e], '#eceeed');
      // Ribs every 9 m follow the vault.
      for (let u = -a + 4.5; u < a; u += 9) s.face([at(u - 0.2, v0, y0 + 0.1), at(u + 0.2, v0, y0 + 0.1), at(u + 0.2, v1, y1 + 0.1), at(u - 0.2, v1, y1 + 0.1)], [vx * out, up, vz * out], '#a9b6bf');
    }
    for (let u = -a + 9; u < a - 6; u += 18) s.box(x + ux * u + vx * mid, z + uz * u + vz * mid, ux, uz, 5, 1.6, eave + rise - 0.3, 1.3, STEEL);
  }
}

// A flat roof behind a parapet, with what Indian roofs carry: plant or solar panels on big ones, a stair head and black
// water tanks on small ones.
export function block(s, b, seed, { bare = false } = {}) {
  const rings = ringsOf(b);
  if (rings[0].length < 3) return;
  const rnd = random(seed), area = areaOf(b.outer), h = b.h, lip = area > 300 ? 1.1 : 0.8, t = area > 300 ? 0.6 : 0.35;
  const facade = b.kind === 'hangar' ? FACADE.hangar : area > 700 || h > 20 ? (h > 12 && rnd() < 0.4 ? FACADE.glass : FACADE.office) : FACADE.house;
  for (const r of rings) {
    const inner = offset(r, -t);
    r.forEach((p, i) => {
      const q = r[(i + 1) % r.length], p1 = inner[i], q1 = inner[(i + 1) % r.length];
      s.wall(p, q, 0, h + lip, b.wall, facade);
      s.wall(q1, p1, h, h + lip, b.wall);
      s.face([[p[0], h + lip, p[1]], [q[0], h + lip, q[1]], [q1[0], h + lip, q1[1]], [p1[0], h + lip, p1[1]]], [0, 1, 0], '#f3f0e8');
    });
  }
  s.cap(rings, h, b.roof);
  if (bare) return;

  const box = orientedBox(b.outer), { ux, uz, vx, vz } = box, poly = { outer: rings[0], holes: rings.slice(1) };
  const clear = (x, z, r) => [[-r, -r], [r, -r], [r, r], [-r, r]].every(([a, c]) => inPolygon(poly, x + ux * a + vx * c, z + uz * a + vz * c));
  const spot = (u, v) => [box.x + ux * box.a * u + vx * box.b * v, box.z + uz * box.a * u + vz * box.b * v];
  if (area > 700) {
    const cores = Math.min(3, 1 + Math.floor(area / 4000));
    const taken = [];
    for (let i = 0; i < cores; i++) {
      const [x, z] = spot((i + 0.5) / cores * 1.4 - 0.7, rnd() * 0.5 - 0.25);
      if (clear(x, z, 5)) { s.box(x, z, ux, uz, 7, 5.5, h, 3.4, '#ece8de'); taken.push([x, z]); }
    }
    const free = (x, z, r) => clear(x, z, r) && taken.every(([tx, tz]) => Math.hypot(tx - x, tz - z) > r + 5);
    if (rnd() < 0.4) solar(s, box, h, (x, z) => clear(x, z, 1.5) && free(x, z, 1));
    else for (let u = -box.a + 9; u < box.a - 7; u += 15) for (const v of box.b > 22 ? [-0.5, 0.45] : [0.1]) {
      const x = box.x + ux * u + vx * box.b * v, z = box.z + uz * u + vz * box.b * v;
      if (rnd() < 0.62 && free(x, z, 4)) { plant(s, x, z, ux, uz, h, 6, 2.8, 1.9); if (rnd() < 0.5) s.box(x + ux * 6.5, z + uz * 6.5, ux, uz, 7, 0.9, h + 0.4, 0.8, STEEL); }
    }
  } else if (area > 45) {
    const [x, z] = spot(rnd() < 0.5 ? -0.55 : 0.55, rnd() < 0.5 ? -0.5 : 0.5);
    if (clear(x, z, 1.7)) {
      s.box(x, z, ux, uz, 3.2, 2.8, h, 2.5, b.wall, { top: b.roof });
      if (rnd() < 0.75) s.drum(x + ux * 0.6, z + uz * 0.6, 0.75, 0.75, h + 2.5, h + 4, '#23262b', { sides: 9, top: '#3a3f46' });
    }
    const [x2, z2] = spot(rnd() * 0.8 - 0.4, rnd() * 0.8 - 0.4);
    if (rnd() < 0.22 && clear(x2, z2, 1.6)) s.box(x2, z2, ux, uz, 2.8, 2.2, h, 0.7, rnd() < 0.5 ? '#3f7fb5' : PANEL);
  }
}

// A control tower: flared concrete shaft, glass cab leaning out, and a mast.
export function tower(s, { x, z, h }) {
  const r = Math.max(4, h * 0.075);
  s.drum(x, z, r * 2.3, r * 2.2, 0, 7, '#e8e4da', { sides: 16, facade: FACADE.office });
  s.drum(x, z, r * 1.15, r * 0.82, 7, h * 0.78, '#f0eee7', { sides: 16 });
  s.drum(x, z, r * 0.82, r * 1.5, h * 0.78, h * 0.85, '#dcd9d0', { sides: 16 });
  s.drum(x, z, r * 1.62, r * 1.62, h * 0.85, h * 0.87, WHITE, { sides: 16 });
  s.drum(x, z, r * 1.25, r * 1.55, h * 0.87, h * 0.95, '#3f88ab', { sides: 16, facade: FACADE.glass });
  s.drum(x, z, r * 1.75, r * 1.6, h * 0.95, h * 0.97, WHITE, { sides: 16 });
  s.drum(x, z, r * 0.6, r * 0.45, h * 0.97, h, '#c94f3d', { sides: 12 });
  s.drum(x, z, 0.35, 0.15, h, h * 1.1, DARK, { sides: 6 });
}

export { orientedBox, WHITE };
