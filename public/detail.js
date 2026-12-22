// What the painter adds before it renders tiles: texture in the ground, apron, runway and road markings, trees, parked
// cars, detailed buildings and windows on every wall. None of it moves, so the page never draws it live.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TONES, ROAD_WIDTH, Quads, strips, along, polygons } from './world.js';
import { taxiGraph, onGraph, standsOf } from './stands.js';
import { Solid, random, inPolygon, areaOf, longestEdge, terminal, hangar, block, tower } from './structures.js';

const MASK_M = 4;

const NOISE = /* glsl */`
varying vec2 vXZ;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float f = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { f += noise(p) * a; p *= 2.03; a *= 0.5; } return f; }
`;

// Each ground layer gets fine grain at `grain` metres and broad patches of `patch` colour at `scale` metres; aprons
// also get the joints between their concrete slabs, and mown grass its stripes along the runways.
const GROUND = {
  land: { color: '#d2c096', scale: 80, patch: '#a3a964', amount: 0.75, grain: 2.5, grainAmount: 0.14 },
  urban: { color: '#d3c3a2', scale: 60, patch: '#c1b08f', amount: 0.5, grain: 2, grainAmount: 0.08 },
  cantonment: { color: '#93a75e', scale: 50, patch: '#758f4c', amount: 0.6, grain: 2, grainAmount: 0.16 },
  farm: { color: '#a9b865', scale: 200, patch: '#c7ae72', amount: 0.3, grain: 1.5, grainAmount: 0.12, plots: 1 },
  aerodrome: { color: '#a3b160', scale: 130, patch: '#c6bf78', amount: 0.55, grain: 1.6, grainAmount: 0.13, mown: 1 },
  grass: { color: '#96aa56', scale: 70, patch: '#b7b56a', amount: 0.5, grain: 1.6, grainAmount: 0.15, mown: 1 },
  wood: { color: '#6b8547', scale: 25, patch: '#536f3a', amount: 0.6, grain: 2, grainAmount: 0.2 },
  wetland: { color: '#5f8c4a', scale: 20, patch: '#487339', amount: 0.6, grain: 1.5, grainAmount: 0.22 },
  scrub: { color: '#c0b06a', scale: 30, patch: '#92a552', amount: 0.65, grain: 2, grainAmount: 0.16 },
  sand: { color: '#e2c992', scale: 40, patch: '#d3b47a', amount: 0.5, grain: 1.5, grainAmount: 0.09 },
  water: { color: '#2f8f99', scale: 90, patch: '#237782', amount: 0.7, grain: 5, grainAmount: 0.06, ripples: 1 },
  road: { color: '#62676e', scale: 40, patch: '#585d64', amount: 0.4, grain: 0.8, grainAmount: 0.05 },
  apron: { color: '#e0d5c1', scale: 50, patch: '#d2c5ae', amount: 0.6, grain: 0.7, grainAmount: 0.04, slab: 7.5 },
  taxiway: { color: '#5a6068', scale: 45, patch: '#50565e', amount: 0.5, grain: 0.8, grainAmount: 0.05 },
  runway: { color: '#40454c', scale: 60, patch: '#383d44', amount: 0.55, grain: 0.8, grainAmount: 0.06 },
};

function textureGround(mesh, recipe, mow) {
  const u = {
    patchColor: { value: new THREE.Color(recipe.patch) }, patchScale: { value: recipe.scale }, patchAmount: { value: recipe.amount },
    grain: { value: recipe.grain }, grainAmount: { value: recipe.grainAmount }, slab: { value: recipe.slab ?? 0 }, plots: { value: recipe.plots ?? 0 },
    mown: { value: recipe.mown ? mow : new THREE.Vector2() }, ripples: { value: recipe.ripples ?? 0 },
  };
  if (recipe.color) mesh.material.color.set(recipe.color);
  mesh.material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}\nuniform vec3 patchColor; uniform vec2 mown; uniform float patchScale, patchAmount, grain, grainAmount, slab, plots, ripples;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float p = smoothstep(0.42, 0.62, fbm(vXZ / patchScale));
        diffuseColor.rgb = mix(diffuseColor.rgb, patchColor, p * patchAmount);
        diffuseColor.rgb *= 1.0 + (fbm(vXZ / (grain * 7.0)) - 0.5) * grainAmount * 1.6;
        diffuseColor.rgb *= 1.0 + (noise(vXZ / grain) - 0.5) * grainAmount;
        if (slab > 0.0) {
          vec2 cell = floor(vXZ / slab), g = abs(fract(vXZ / slab + 0.5) - 0.5) * slab;
          diffuseColor.rgb *= 1.0 + (hash(cell) - 0.5) * 0.06;
          diffuseColor.rgb *= 1.0 - 0.16 * (1.0 - smoothstep(0.08, 0.22, min(g.x, g.y)));
        }
        if (dot(mown, mown) > 0.0) diffuseColor.rgb *= 1.0 + 0.05 * (smoothstep(-0.12, 0.12, sin(dot(vXZ, mown) * 0.21)) - 0.5) * 2.0;
        if (ripples > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.72, 0.74), 0.35 * smoothstep(0.66, 0.74, noise(vXZ * vec2(0.05, 0.16)) * 0.6 + noise(vXZ * vec2(0.21, 0.6)) * 0.4));
        // Fields: plots of wheat, mustard and fallow, divided by darker bunds.
        if (plots > 0.0) {
          vec2 r = mat2(0.966, -0.259, 0.259, 0.966) * vXZ, size = vec2(48.0, 20.0), f = abs(fract(r / size) - 0.5) * size;
          float h = hash(floor(r / size));
          vec3 crop = h < 0.35 ? vec3(0.55, 0.65, 0.34) : h < 0.6 ? vec3(0.63, 0.69, 0.38) : h < 0.85 ? vec3(0.73, 0.66, 0.45) : vec3(0.79, 0.73, 0.41);
          crop = pow(crop, vec3(2.2)) * (1.0 + (noise(vXZ / 1.5) - 0.5) * 0.14) * (1.0 + 0.07 * sin(r.y * 3.1));
          diffuseColor.rgb = mix(crop, crop * 0.62, 1.0 - smoothstep(0.4, 1.1, min(size.x * 0.5 - f.x, size.y * 0.5 - f.y)));
        }`);
  };
  mesh.material.customProgramCacheKey = () => 'ground';
}

// Windows by floor, keyed by structures.js FACADE: small ones on houses, bands on offices, curtain walls over a service
// level on terminals, ribbed sheet and door panels on hangars, all glass on towers. By night they light up.
function wallMaterial(night) {
  const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: TONES });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float facade;\nvarying float vFacade;\nvarying vec3 vWP;\nvarying vec3 vWN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFacade = facade;\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWN = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vFacade; varying vec3 vWP; varying vec3 vWN;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float band(float x, float a, float b) { return step(a, x) * step(x, b); }
        vec3 srgb(float r, float g, float b) { return pow(vec3(r, g, b), vec3(2.2)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float glow = 0.0; vec3 lamp = vec3(1.0, 0.72, 0.36);
        if (abs(vWN.y) < 0.5 && vFacade != 4.0) {
          float u = dot(vWP.xz, normalize(vec2(-vWN.z, vWN.x))), v = vWP.y, glass = 0.0;
          vec3 pane = srgb(0.24, 0.38, 0.50); vec2 cell;
          float block = floor(vWP.x / 40.0) + floor(vWP.z / 40.0) * 7.0;
          if (vFacade < 0.5) {
            cell = floor(vec2(u / 3.2, v / 3.0)); vec2 f = fract(vec2(u / 3.2, v / 3.0));
            glass = band(f.x, 0.3, 0.7) * band(f.y, 0.34, 0.8);
            diffuseColor.rgb *= 1.0 - 0.18 * band(f.y, 0.0, 0.07) * step(1.0, v);
            glow = glass * step(0.55, hash(cell + block));
          } else if (vFacade < 1.5) {
            cell = floor(vec2(u / 4.0, v / 3.6)); vec2 f = fract(vec2(u / 2.0, v / 3.6));
            glass = band(f.y, 0.3, 0.82) * step(0.09, f.x) * step(1.2, v); pane = srgb(0.27, 0.50, 0.62);
            glow = glass * step(0.42, hash(cell + block));
          } else if (vFacade < 2.5) {
            if (v < 4.6) { glass = band(fract(u / 9.0), 0.2, 0.62) * step(v, 3.6); pane = srgb(0.30, 0.34, 0.39); glow = glass * 0.7; }
            else {
              cell = floor(vec2(u / 4.5, v / 4.2)); vec2 f = fract(vec2(u / 4.5, v / 4.2));
              glass = step(0.07, f.x) * step(0.08, f.y);
              pane = mix(srgb(0.16, 0.50, 0.66), srgb(0.55, 0.84, 0.92), clamp((v - 4.0) / 18.0, 0.0, 1.0)) * (0.86 + 0.28 * hash(cell));
              glow = glass * mix(0.75, 0.42, clamp((v - 5.0) / 16.0, 0.0, 1.0)) * (0.8 + 0.4 * hash(cell)); lamp = vec3(1.0, 0.8, 0.5);
            }
          } else if (vFacade < 3.5) {
            diffuseColor.rgb *= 1.0 - 0.13 * step(0.8, fract(u / 1.2));
            glass = band(fract(v / 9.0), 0.72, 0.84) * step(0.1, fract(u / 3.0)); pane = srgb(0.42, 0.62, 0.72); glow = glass * 0.8;
          } else {
            cell = floor(vec2(u / 3.0, v / 3.6)); vec2 f = fract(vec2(u / 3.0, v / 3.6));
            glass = step(0.07, f.x) * step(0.14, f.y); pane = mix(srgb(0.17, 0.42, 0.58), srgb(0.50, 0.78, 0.88), clamp(v / 45.0, 0.0, 1.0)) * (0.85 + 0.3 * hash(cell));
            glow = glass * step(0.35, hash(cell + 3.0));
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, pane, glass);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += lamp * glow * ${night ? '0.95' : '0.0'};`);
  };
  material.customProgramCacheKey = () => `walls${night}`;
  return material;
}

const flatMaterial = (color, opacity = 1) => new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, depthWrite: false, transparent: opacity < 1, opacity });
function decal(group, geometry, color, order, opacity) {
  const mesh = new THREE.Mesh(geometry, flatMaterial(color, opacity));
  mesh.renderOrder = order;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

// Splits a scatter into 500 m squares, one mesh each, so a tile only draws the squares it covers.
function chunks(list, x, z) {
  const cells = new Map();
  for (const it of list) {
    const key = `${Math.floor(x(it) / 500)},${Math.floor(z(it) / 500)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(it);
  }
  return cells.values();
}

function standText(ref) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#1d1f22'; g.fillRect(4, 4, 120, 56);
  g.fillStyle = '#ffc62e'; g.font = 'bold 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(ref.replace(/^Bay\s*/i, ''), 64, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function markings(group, a, world) {
  const yellow = new Quads(), dark = new Quads(), white = new Quads(), rubber = new Quads(), shoulder = new Quads(), red = new Quads();
  const ground = a.taxiways.filter(t => !t.bridge);
  for (const t of ground) shoulder.strip(t.line, t.width + 9, 0);
  for (const r of a.runways) shoulder.bar(r.line, r.width + 16);
  decal(group, shoulder.geometry(), '#8b8d8c', -85);

  // Yellow laid at full width under slightly narrower asphalt leaves an edge line that opens by itself at every junction.
  decal(group, strips(ground, t => t.width), '#eebb2b', -84.5);
  world.layers.taxiway.geometry = strips(ground, t => t.width - 1.7);
  const centre = ground.filter(t => t.width < 40);
  decal(group, strips(centre, 1.7), '#33383f', -80.5);
  world.layers.taxiLine.geometry = strips(centre, 0.8);
  world.layers.taxiLine.material.color.set('#ffc62e');
  decal(group, strips(a.roads, r => (ROAD_WIDTH[r.cls] ?? 8) + 2.4), '#e2d9c6', -88.5);

  const g = taxiGraph(a);
  const stands = standsOf(a, g).filter(s => s.entry.d <= 150);
  for (const s of stands) {
    const rad = s.hdg * Math.PI / 180, ux = Math.sin(rad), uz = -Math.cos(rad), vx = -uz, vz = ux;
    const back = Math.max(s.entry.d, 30);
    dark.rect(s.x - ux * back / 2, s.z - uz * back / 2, ux, uz, back, 1.5, 0);
    yellow.rect(s.x - ux * back / 2, s.z - uz * back / 2, ux, uz, back, 0.8, 0);
    yellow.rect(s.x + ux * 1.5, s.z + uz * 1.5, vx, vz, 7, 0.7, 0);
    // The red line ground crews wait behind, round the wings of whatever fits.
    const gap = Math.min(...stands.filter(o => o !== s).map(o => Math.hypot(o.x - s.x, o.z - s.z)), 70);
    if (gap > 30) {
      const w = Math.min(gap, 66) / 2 - 2, len = w > 26 ? 72 : 44;
      const at = (f, r) => [s.x + ux * f + vx * r, s.z + uz * f + vz * r];
      const ring = [at(7, 5), at(7 - len * 0.32, w), at(7 - len * 0.72, w), at(7 - len, 8), at(7 - len, -8), at(7 - len * 0.72, -w), at(7 - len * 0.32, -w), at(7, -5), at(7, 5)];
      red.strip(ring, 0.55, 0);
    }
    if (!s.ref) continue;
    const label = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.5).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: standText(s.ref), depthWrite: false }));
    label.position.set(s.x - ux * (back - 6), 0, s.z - uz * (back - 6));
    label.rotation.y = -rad;
    label.renderOrder = -78;
    label.receiveShadow = true;
    group.add(label);
  }
  for (const [x, z] of a.holds) {
    const on = onGraph(g, x, z), e = g.edges[on.edge];
    const [ax, az] = g.nodes[e.a], [bx, bz] = g.nodes[e.b], ux = (bx - ax) / e.len, uz = (bz - az) / e.len;
    dark.rect(on.x, on.z, -uz, ux, 22, 4, 0);
    for (const k of [-1.35, -0.45]) yellow.rect(on.x + ux * k, on.z + uz * k, -uz, ux, 21, 0.4, 0);
    for (const k of [0.45, 1.35]) for (let w = -10; w < 10; w += 2.4) yellow.rect(on.x + ux * k - uz * (w + 0.6), on.z + uz * k + ux * (w + 0.6), -uz, ux, 1.2, 0.4, 0);
  }
  decal(group, dark.geometry(), '#33383f', -80.5);
  decal(group, red.geometry(), '#d9503f', -80);
  decal(group, yellow.geometry(), '#ffc62e', -79);

  const rnd = random(7);
  for (const r of a.runways) {
    const [ax, az] = r.line[0], [bx, bz] = r.line.at(-1), L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L;
    for (const [s0, dir] of [[0, 1], [L, -1]]) {
      for (let i = 0; i < 90; i++) {
        const s = s0 + dir * (260 + rnd() * 700), off = (rnd() < 0.5 ? -1 : 1) * (2.2 + rnd() * 5);
        rubber.rect(ax + ux * s - uz * off, az + uz * s + ux * off, ux, uz, 20 + rnd() * 80, 0.5 + rnd() * 1.6, 0);
      }
      // Touchdown zone bars, three then two then one a side.
      for (const [s, bars] of [[170, 3], [600, 2], [770, 1]]) for (const side of [-1, 1]) for (let k = 0; k < bars; k++) {
        const off = side * (r.width * 0.16 + k * 3);
        white.rect(ax + ux * (s0 + dir * s) - uz * off, az + uz * (s0 + dir * s) + ux * off, ux, uz, 23, 1.8, 0);
      }
    }
  }
  decal(group, rubber.geometry(), '#1d2025', -81, 0.45);

  for (const r of a.roads) {
    const W = ROAD_WIDTH[r.cls];
    if (!W || W < 12 || r.bridge) continue;
    const lanes = r.lanes ?? { motorway: 6, trunk: 4, primary: 4, secondary: 2 }[r.cls];
    for (let i = 1; i < lanes; i++) {
      const off = -W / 2 + i * W / lanes, middle = !r.oneway && i === lanes / 2;
      along(r.line, middle ? 2 : 9, (x, z, ux, uz) => white.rect(x - uz * off, z + ux * off, ux, uz, middle ? 2.2 : 3.6, 0.35, 0));
    }
  }
  decal(group, white.geometry(), '#f6f5ef', -78);

  // Airfield drains are mapped as water too; only real water gets a shoreline.
  const water = a.areas.filter(x => x.kind === 'water'), open = water.filter(p => areaOf(p.outer) / along(p.outer, 1e9, () => {}) > 7), drains = water.filter(p => !open.includes(p));
  if (open.length) world.layers.water.geometry = polygons(open);
  if (drains.length) decal(group, polygons(drains), '#8f9c57', -90);
  decal(group, strips(open.flatMap(p => [p.outer, ...p.holes]), 4), '#8fc4bd', -89.5);
}

// Where trees may grow, and how thickly: one canvas marks pavement, roofs and water and the airside, the other density.
function plantable(a, lanes, BBOX) {
  const W = Math.ceil((BBOX.x1 - BBOX.x0) / MASK_M), H = Math.ceil((BBOX.z1 - BBOX.z0) / MASK_M);
  const canvas = (fill) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.setTransform(1 / MASK_M, 0, 0, 1 / MASK_M, -BBOX.x0 / MASK_M, -BBOX.z0 / MASK_M); if (fill) { g.fillStyle = fill; g.fillRect(BBOX.x0, BBOX.z0, BBOX.x1 - BBOX.x0, BBOX.z1 - BBOX.z0); } return [c, g]; };
  const path = (g, rings) => { g.beginPath(); for (const r of rings) r.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z))); };
  const fillAreas = (g, list, style) => { g.fillStyle = style; for (const p of list) { path(g, [p.outer, ...p.holes]); g.fill('evenodd'); } };
  const strokeLines = (g, list, width, style) => { g.strokeStyle = style; g.lineCap = 'round'; for (const l of list) { g.lineWidth = typeof width === 'function' ? width(l) : width; path(g, [l.line ?? l]); g.stroke(); } };

  const [blockC, blocked2d] = canvas('#000');
  blocked2d.globalCompositeOperation = 'lighter';
  fillAreas(blocked2d, a.areas.filter(x => x.kind === 'aerodrome'), '#00ff00');
  const hard = '#ff0000';
  fillAreas(blocked2d, a.areas.filter(x => ['apron', 'water', 'parking', 'sand'].includes(x.kind)), hard);
  fillAreas(blocked2d, a.buildings, hard);
  blocked2d.lineWidth = 3; blocked2d.strokeStyle = hard;
  for (const b of a.buildings) { path(blocked2d, [b.outer]); blocked2d.stroke(); }
  strokeLines(blocked2d, a.roads, r => (ROAD_WIDTH[r.cls] ?? 8) + 6, hard);
  strokeLines(blocked2d, a.rail, 10, hard);
  strokeLines(blocked2d, [...a.taxiways, ...a.runways], t => t.width + 20, hard);
  strokeLines(blocked2d, lanes, l => laneWidth(l) + 1, hard);

  const [densC, dens] = canvas('rgb(14,14,14)');
  for (const [kind, v] of [['farm', 8], ['urban', 70], ['scrub', 60], ['grass', 90], ['cantonment', 200], ['wetland', 230], ['wood', 255]]) fillAreas(dens, a.areas.filter(x => x.kind === kind), `rgb(${v},${v},${v})`);

  const blocked = blocked2d.getImageData(0, 0, W, H).data, density = dens.getImageData(0, 0, W, H).data;
  const at = (x, z) => {
    const i = Math.floor((x - BBOX.x0) / MASK_M), j = Math.floor((z - BBOX.z0) / MASK_M);
    return i < 0 || j < 0 || i >= W || j >= H ? -1 : (j * W + i) * 4;
  };
  return {
    hard: (x, z) => { const i = at(x, z); return i < 0 || blocked[i] > 0; },
    airside: (x, z) => { const i = at(x, z); return i < 0 || blocked[i + 1] > 0; },
    density: (x, z) => { const i = at(x, z); return i < 0 ? 0 : density[i] / 255; },
  };
}

// A crown of overlapping globes; a palm is a tuft of drooping fronds.
const CROWN = (() => {
  const globe = (r, x, y, z) => new THREE.IcosahedronGeometry(r, 1).translate(x, y, z);
  const g = mergeGeometries([globe(0.78, 0, 0.25, 0), globe(0.6, 0.5, -0.05, 0.22), globe(0.58, -0.42, 0, 0.35), globe(0.56, -0.05, -0.05, -0.52)].map(p => { p.deleteAttribute('uv'); return p; }));
  return g;
})();
const PALM = (() => {
  const pos = [];
  for (let i = 0; i < 9; i++) {
    const t = i / 9 * Math.PI * 2 + (i % 2) * 0.2, c = Math.cos(t), s = Math.sin(t), px = -s * 0.2, pz = c * 0.2;
    const mid = [c * 0.7, 0.32, s * 0.7], tip = [c * 1.35, -0.25, s * 1.35];
    pos.push(0, 0.1, 0, mid[0] + px, mid[1], mid[2] + pz, mid[0] - px, mid[1], mid[2] - pz, mid[0] + px, mid[1], mid[2] + pz, ...tip, mid[0] - px, mid[1], mid[2] - pz);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
})();
const GREENS = ['#5f8740', '#6f9549', '#4f7639', '#829f50', '#5a8047', '#90a65a'], BLOOM = ['#e2603a', '#d9589b', '#f0a637', '#b07ad0'];
const PALMS = { del: 0.02, bom: 0.24, blr: 0.12 };

function trees(group, a, mask, lanes, room, BBOX, code) {
  const rnd = random(11), spots = [];
  for (const l of lanes) {
    const off = laneWidth(l) / 2 + 1;
    along(l.line, 13, (x, z, ux, uz) => {
      const side = rnd() < 0.5 ? 1 : -1, tx = x - uz * off * side, tz = z + ux * off * side;
      if (rnd() < 0.35 && !mask.airside(tx, tz) && !room.taken(tx, tz)) spots.push([tx, tz, 0.9]);
    });
  }
  for (const [x, z] of a.trees) spots.push([x, z, 1]);
  for (const line of a.treeRows) along(line, 7, (x, z) => spots.push([x, z, 1]));
  for (const r of a.roads) {
    if (!['trunk', 'primary', 'secondary', 'tertiary'].includes(r.cls) || r.bridge) continue;
    const off = ROAD_WIDTH[r.cls] / 2 + 4;
    along(r.line, 9, (x, z, ux, uz) => {
      for (const side of [-1, 1]) {
        const tx = x - uz * off * side, tz = z + ux * off * side;
        if (rnd() < 0.85 && !mask.hard(tx, tz)) spots.push([tx, tz, 1.15]);
      }
    });
  }
  const CELL = 8;
  for (let x = BBOX.x0; x < BBOX.x1; x += CELL) for (let z = BBOX.z0; z < BBOX.z1; z += CELL) {
    const tx = x + rnd() * CELL, tz = z + rnd() * CELL;
    if (rnd() < mask.density(tx, tz) && !mask.hard(tx, tz) && !mask.airside(tx, tz) && !room.taken(tx, tz)) spots.push([tx, tz, 0.8 + mask.density(tx, tz) * 0.4]);
  }

  const trunk = new THREE.CylinderGeometry(0.18, 0.25, 1, 5).translate(0, 0.5, 0);
  const leaf = new THREE.MeshToonMaterial({ gradientMap: TONES }), frond = new THREE.MeshToonMaterial({ gradientMap: TONES, side: THREE.DoubleSide }), bark = new THREE.MeshToonMaterial({ color: '#7a6248', gradientMap: TONES });
  const greens = GREENS.map(c => new THREE.Color(c)), bloom = BLOOM.map(c => new THREE.Color(c));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  for (const cell of chunks(spots, p => p[0], p => p[1])) {
    const palms = cell.filter(() => rnd() < (PALMS[code] ?? 0)), set = new Set(palms), round = cell.filter(p => !set.has(p));
    for (const [list, geometry, material, tall] of [[round, CROWN, leaf, false], [palms, PALM, frond, true]]) {
      if (!list.length) continue;
      const crowns = new THREE.InstancedMesh(geometry, material, list.length), trunks = new THREE.InstancedMesh(trunk, bark, list.length);
      list.forEach(([x, z, k], i) => {
        const r = tall ? 3.2 + rnd() * 1.2 : (2.3 + rnd() * 2.9) * k, h = tall ? 7 + rnd() * 5 : 1.2 + rnd() * 2, y = tall ? h : h + r * 0.75;
        crowns.setMatrixAt(i, m.compose(v.set(x, y, z), q.setFromAxisAngle(up, rnd() * 6.3), s.setScalar(r)));
        crowns.setColorAt(i, c.copy(!tall && rnd() < 0.018 ? bloom[Math.floor(rnd() * bloom.length)] : greens[Math.floor(rnd() * greens.length)]).multiplyScalar(0.92 + rnd() * 0.16));
        trunks.setMatrixAt(i, m.compose(v.set(x, 0, z), q, s.set(tall ? 1.3 : r * 0.6, y, tall ? 1.3 : r * 0.6)));
      });
      for (const mesh of [crowns, trunks]) { mesh.castShadow = mesh.receiveShadow = true; group.add(mesh); }
    }
  }
  return spots.length;
}

const laneWidth = l => (l.service ? 4 : 5.5);

// Which 2 m cells houses already cover, so lanes that run close together do not build into each other.
function occupancy(BBOX) {
  const W = Math.ceil((BBOX.x1 - BBOX.x0) / 2), H = Math.ceil((BBOX.z1 - BBOX.z0) / 2), cells = new Uint8Array(W * H);
  const cell = (x, z) => { const i = Math.floor((x - BBOX.x0) / 2), j = Math.floor((z - BBOX.z0) / 2); return i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i; };
  return {
    taken: (x, z) => { const c = cell(x, z); return c < 0 || cells[c] === 1; },
    take: (x, z) => { const c = cell(x, z); if (c >= 0) cells[c] = 1; },
  };
}

// Indian colonies: rows of two- to four-storey houses fronting every lane OSM maps without its houses, bungalows set
// back among the trees in the Cantonment. Illustrative, like the trees: OSM has the streets but few of the buildings.
const HOUSE_WALLS = ['#f6e9cf', '#f9f2e2', '#f1c9ae', '#efb78a', '#f7de97', '#bfe0c8', '#f0c4cb', '#ffffff', '#dcc3a3', '#b9d6ea', '#e59a7a', '#cfc3e6'];
const HOUSE_ROOFS = ['#e6dfd1', '#d8cfbf', '#f0ebe0', '#d9b79a', '#cdc4b4', '#d98b66', '#e9e2d3', '#c7d3cf'];
function houses(lanes, mask, room) {
  const rnd = random(53), list = [], pick = from => from[Math.floor(rnd() * from.length)];
  for (const l of lanes) for (let i = 1; i < l.line.length; i++) {
    const [x0, z0] = l.line[i - 1], [x1, z1] = l.line[i], len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 6) continue;
    const ux = (x1 - x0) / len, uz = (z1 - z0) / len, nx = -uz, nz = ux;
    for (const side of [-1, 1]) for (let s = 3; s < len - 3;) {
      const mx = x0 + ux * s, mz = z0 + uz * s, sparse = mask.density(mx, mz) > 0.6;
      const w = sparse ? 14 + rnd() * 8 : 7 + rnd() * 7, d = sparse ? 13 + rnd() * 6 : 10 + rnd() * 8;
      const back = laneWidth(l) / 2 + (sparse ? 6 : 1.2) + d / 2;
      const cx = mx + ux * w / 2 + nx * side * back, cz = mz + uz * w / 2 + nz * side * back;
      s += w + (sparse ? 10 + rnd() * 20 : rnd() < 0.15 ? 3 + rnd() * 10 : 0.5);
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [cx + ux * a * w / 2 + nx * b * d / 2, cz + uz * a * w / 2 + nz * b * d / 2]);
      // The pavement mask is 4 m coarse and includes the lane itself, so it is read 2.5 m inside the footprint.
      const inset = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [cx + ux * a * (w / 2 - 2.5) + nx * b * (d / 2 - 2.5), cz + uz * a * (w / 2 - 2.5) + nz * b * (d / 2 - 2.5)]);
      if ((sparse && rnd() < 0.4) || mask.airside(cx, cz) || [[cx, cz], ...inset].some(([x, z]) => mask.hard(x, z)) || corners.some(([x, z]) => room.taken(x, z))) continue;
      for (let a = -w / 2; a <= w / 2; a += 1.5) for (let b = -d / 2; b <= d / 2; b += 1.5) room.take(cx + ux * a + nx * b, cz + uz * a + nz * b);
      const storeys = sparse ? 1 + Math.floor(rnd() * 2) : 2 + Math.floor(rnd() * 3);
      list.push({ outer: [...corners, corners[0]], holes: [], kind: 'building', h: storeys * 3.2 + rnd(), wall: pick(HOUSE_WALLS), roof: pick(HOUSE_ROOFS) });
    }
  }
  return list;
}

const BLOCK_WALLS = ['#efe6d5', '#f7f2e8', '#e8d3b8', '#dfe3e3', '#f0d9c0', '#d9c4ad'], BLOCK_ROOFS = ['#e4dccb', '#d3cabb', '#efe9dc', '#cfd3d2', '#dcc7ad'];

// Fuel tanks: OSM maps them as round buildings.
function tank(s, b) {
  const pts = b.outer.slice(1), x = pts.reduce((t, p) => t + p[0], 0) / pts.length, z = pts.reduce((t, p) => t + p[1], 0) / pts.length, r = Math.hypot(pts[0][0] - x, pts[0][1] - z);
  s.drum(x, z, r, r, 0, Math.max(6, r * 0.9), '#f3f2ec', { sides: 24, top: '#e3e6e6' });
  s.drum(x, z, r * 1.01, r * 1.01, r * 0.55, r * 0.55 + 0.7, '#c9513f', { sides: 24 });
  s.drum(x, z, r * 0.12, r * 0.12, Math.max(6, r * 0.9), Math.max(6, r * 0.9) + 0.8, '#aab4bb', { sides: 8 });
}
function roundness({ outer }) {
  const pts = outer.slice(1), x = pts.reduce((t, p) => t + p[0], 0) / pts.length, z = pts.reduce((t, p) => t + p[1], 0) / pts.length, rs = pts.map(p => Math.hypot(p[0] - x, p[1] - z));
  return pts.length < 8 ? null : Math.min(...rs) / Math.max(...rs) > 0.85 ? { x, z, r: Math.max(...rs) } : null;
}

function buildings(group, a, infill, material, mask, site) {
  let n = 0;
  const all = [...a.buildings.filter(b => b.outer.length > 3), ...infill];
  const rnd = random(31), pick = from => from[Math.floor(rnd() * from.length)];
  for (const cell of chunks(all, b => b.outer[0][0], b => b.outer[0][1])) {
    const s = new Solid();
    for (const b of cell) {
      const seed = ++n * 7919, disc = roundness(b);
      if (disc && b.h > 40) tower(s, { ...disc, h: b.h });
      else if (disc && site.towers?.some(t => Math.hypot(t.x - disc.x, t.z - disc.z) < 30)) continue;
      else if (disc && disc.r > 4.5 && disc.r < 20 && b.h <= 10 && mask.airside(disc.x, disc.z)) tank(s, b);
      else if (b.kind === 'terminal' && areaOf(b.outer) > 2000) terminal(s, b, seed);
      else if (b.kind === 'hangar') hangar(s, b, seed);
      else block(s, { wall: pick(b.h > 12 || areaOf(b.outer) > 700 ? BLOCK_WALLS : HOUSE_WALLS), roof: pick(areaOf(b.outer) > 700 ? BLOCK_ROOFS : HOUSE_ROOFS), ...b }, seed);
    }
    group.add(s.mesh(material));
  }
  const s = new Solid();
  for (const t of site.towers ?? []) tower(s, t);
  if (s.pos.length) group.add(s.mesh(material));
}

const CAR_COLORS = [['#ffffff', 38], ['#c9ced3', 18], ['#8b929a', 12], ['#2b2f36', 12], ['#cf3a35', 9], ['#2f66b0', 8], ['#e6b43c', 4]];
function cars(group, a) {
  const rnd = random(23), spots = [], bays = new Quads();
  for (const p of a.areas.filter(x => x.kind === 'parking')) {
    const [ux, uz] = longestEdge(p.outer), vx = -uz, vz = ux;
    const xs = p.outer.map(([x, z]) => x * ux + z * uz), ys = p.outer.map(([x, z]) => x * vx + z * vz);
    for (let v = Math.min(...ys) + 3; v < Math.max(...ys) - 2; v += 16) for (const row of [0, 5.5]) {
      for (let u = Math.min(...xs) + 2; u < Math.max(...xs) - 2; u += 2.7) {
        const x = u * ux + (v + row) * vx, z = u * uz + (v + row) * vz;
        if (!inPolygon(p, x, z)) continue;
        bays.rect(x + ux * 1.35, z + uz * 1.35, vx, vz, 4.8, 0.18, 0);
        if (rnd() < 0.68) spots.push([x, z, Math.atan2(vx, vz)]);
      }
    }
  }
  const part = (w, h, l, y, z, color) => { const g = new THREE.BoxGeometry(w, h, l).translate(0, y, z).toNonIndexed(), c = new THREE.Color(color); g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => c.toArray()).flat(), 3)); return g; };
  const geometry = mergeGeometries([part(1.85, 0.75, 4.4, 0.62, 0, '#ffffff'), part(1.62, 0.55, 2.5, 1.25, -0.15, '#3d4a57'), part(1.5, 0.08, 1.7, 1.56, -0.2, '#ffffff')]);
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshToonMaterial({ gradientMap: TONES, vertexColors: true }), Math.max(1, spots.length));
  mesh.count = spots.length;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), c = new THREE.Color();
  const total = CAR_COLORS.reduce((s, [, w]) => s + w, 0);
  spots.forEach(([x, z, yaw], i) => {
    mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, 0, z), q.setFromAxisAngle(up, yaw + (rnd() < 0.5 ? 0 : Math.PI)), one));
    let pick = rnd() * total;
    mesh.setColorAt(i, c.set(CAR_COLORS.find(([, w]) => (pick -= w) < 0)[0]));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  decal(group, polygons(a.areas.filter(x => x.kind === 'parking')), '#767a7f', -87);
  decal(group, bays.geometry(), '#d9d9d4', -86.5);
  return spots.length;
}

// Service roads along every apron edge, and what waits at a stand: belt loader, dollies of bags, catering truck, fuel
// bowser and tug. Each is boxes of [width, height, length, y, z, colour].
const KIT = [
  { odds: 1, at: [9, -12], turn: 0.5, parts: [[2, 0.9, 7, 0.7, 0, '#f2b51d'], [1.1, 0.35, 8, 1.9, 0.3, '#2f353c'], [1.6, 1.1, 1.4, 1.6, -2.4, '#e9edf0']] },
  { odds: 1, at: [-15, -20], train: 4, step: 3.6, parts: [[1.6, 0.3, 2.8, 0.45, 0, '#59636e'], [1.4, 1.1, 2.4, 1.15, 0, '#c94f3d']] },
  { odds: 0.7, at: [-9, 3], parts: [[2, 1, 3.6, 0.8, 0, '#f2b51d'], [1.5, 0.9, 1.3, 1.7, 0.6, '#2f353c']] },
  { odds: 0.5, at: [15, -8], parts: [[2.5, 3, 6, 2.6, 0.9, '#f8f8f4'], [2.5, 0.6, 6, 1.6, 0.9, '#2f7fb5'], [2.4, 2, 1.9, 1.3, -3.4, '#f8f8f4'], [2.42, 0.8, 0.5, 1.8, -4.2, '#33404c']] },
  { odds: 0.45, at: [-20, -6], parts: [[2.4, 2.1, 6.2, 1.8, 0.8, '#3f9a5f'], [2.3, 1.9, 1.8, 1.2, -3.4, '#f8f8f4'], [2.32, 0.7, 0.4, 1.7, -4.2, '#33404c']] },
];
function aprons(group, a, world) {
  const lines = new Quads(), rnd = random(41), aprons = a.areas.filter(x => x.kind === 'apron');
  for (const p of aprons) {
    const ring = p.outer;
    for (let i = 1; i < ring.length; i++) {
      const [x0, z0] = ring[i - 1], [x1, z1] = ring[i], len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 40) continue;
      const ux = (x1 - x0) / len, uz = (z1 - z0) / len, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
      const flip = inPolygon(p, mx - uz * 8, mz + ux * 8) ? 1 : -1, nx = -uz * flip, nz = ux * flip;
      for (const off of [6, 13]) for (let s = 10; s < len - 10; s += 7) {
        const x = x0 + ux * s + nx * off, z = z0 + uz * s + nz * off;
        if (inPolygon(p, x, z)) lines.rect(x, z, ux, uz, off === 6 ? 7.2 : 4, 0.4, 0);
      }
    }
  }
  decal(group, lines.geometry(), '#ffffff', -79);

  // OSM leaves some stands on grass, all of Mumbai's Terminal 2 among them: apron is laid around each, from its taxilane
  // to past the stop mark, under any road or water. Illustrative, like the infill houses.
  const stands = standsOf(a, taxiGraph(a)).filter(s => s.entry.d <= 150), discs = [];
  for (const s of stands) {
    s.grass = !aprons.some(p => inPolygon(p, s.x, s.z));
    if (s.grass) for (const t of [0, 0.5, 1]) discs.push(new THREE.CircleGeometry(78, 40).rotateX(-Math.PI / 2).translate(s.x + (s.entry.x - s.x) * t, 0, s.z + (s.entry.z - s.z) * t));
  }
  // Neighbours are joined, or the edge of so many circles reads as a cloud.
  const joins = new Quads(), bare = stands.filter(s => s.grass);
  for (const s of bare) for (const o of bare) if (s !== o) for (const [p, q] of [[s, o], [s.entry, o.entry]]) {
    const d = Math.hypot(p.x - q.x, p.z - q.z);
    if (d > 1 && d < 150) joins.rect((p.x + q.x) / 2, (p.z + q.z) / 2, (q.x - p.x) / d, (q.z - p.z) / d, d, 156, 0);
  }
  if (discs.length) {
    for (const geometry of [mergeGeometries(discs), joins.geometry()]) {
      const pad = new THREE.Mesh(geometry, world.layers.apron.material);
      pad.renderOrder = -91;
      pad.receiveShadow = true;
      group.add(pad);
    }
  }

  const kit = new Solid();
  for (const s of stands) {
    const rad = s.hdg * Math.PI / 180, ux = Math.sin(rad), uz = -Math.cos(rad), vx = -uz, vz = ux;
    for (const k of KIT) {
      if (rnd() > k.odds) continue;
      const side = rnd() < 0.5 ? 1 : -1, yaw = rad + (k.turn ? (rnd() - 0.5) * k.turn * 2 : 0), fx = Math.sin(yaw), fz = -Math.cos(yaw);
      for (let n = 0; n < (k.train ?? 1); n++) {
        const ahead = k.at[1] - n * (k.step ?? 0), across = k.at[0] * side + (k.train ? 0 : (rnd() - 0.5) * 2);
        const x = s.x + ux * ahead + vx * across, z = s.z + uz * ahead + vz * across;
        if (!s.grass && !aprons.some(p => inPolygon(p, x, z))) continue;
        for (const [w, h, l, y, dz, color] of k.parts) kit.box(x - fx * dz, z - fz * dz, fx, fz, l, w, y - h / 2, h, color);
      }
    }
  }
  if (kit.pos.length) group.add(kit.mesh(new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: TONES })));
}

// Night on the ground: aprons evenly floodlit, sodium lamps along the main roads, white ones over the car parks and a
// warm lamp every few houses. Pools overlap, so a road reads as lit, not as a string of dots.
function pools(group, a, world, lanes) {
  world.layers.apron.material.emissive.set('#5f5346');
  world.layers.apron.material.emissiveIntensity = 0.75;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d'), grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.3, 'rgba(255,255,255,0.45)'); grad.addColorStop(0.65, 'rgba(255,255,255,0.12)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const SODIUM = new THREE.Color('#ff9f45').multiplyScalar(0.16), LOT = new THREE.Color('#ffe9c4').multiplyScalar(0.3), HOME = new THREE.Color('#ffc070').multiplyScalar(0.42);
  const spots = [], rnd = random(67), FLOOD = new THREE.Color('#ffe3b3').multiplyScalar(0.3);
  for (const s of standsOf(a, taxiGraph(a))) if (s.entry.d <= 150) spots.push([s.x, s.z, 58, FLOOD]);
  for (const r of a.roads) {
    const W = ROAD_WIDTH[r.cls];
    if (!W) continue;
    along(r.line, 13, (x, z) => spots.push([x, z, W * 0.75 + 13, SODIUM]));
  }
  for (const l of lanes) along(l.line, 38, (x, z) => { if (rnd() < 0.7) spots.push([x, z, 11, HOME]); });
  for (const p of a.areas.filter(x => x.kind === 'parking')) {
    const xs = p.outer.map(q => q[0]), zs = p.outer.map(q => q[1]);
    for (let x = Math.min(...xs) + 8; x < Math.max(...xs); x += 24) for (let z = Math.min(...zs) + 8; z < Math.max(...zs); z += 24) if (inPolygon(p, x, z)) spots.push([x, z, 26, LOT]);
  }
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(([x, z, r, color], i) => { mesh.setMatrixAt(i, m.makeScale(r, 1, r).setPosition(x, 0.15, z)); mesh.setColorAt(i, color); });
  group.add(mesh);
  return spots.length;
}

// `box` is the painted area in local metres, `site` the airport's entry in airports.js.
export function addDetail(scene, a, world, { night = false, lanes = [], box, site }) {
  const group = new THREE.Group();
  // Mowers run beside the longest runway.
  const main = a.runways.reduce((best, r) => { const l = Math.hypot(r.line.at(-1)[0] - r.line[0][0], r.line.at(-1)[1] - r.line[0][1]); return l > best.l ? { l, r } : best; }, { l: 0 }).r.line;
  const [dx, dz] = [main.at(-1)[0] - main[0][0], main.at(-1)[1] - main[0][1]], mow = new THREE.Vector2(-dz, dx).normalize();
  for (const [kind, recipe] of Object.entries(GROUND)) if (world.layers[kind]) textureGround(world.layers[kind], recipe, mow);
  markings(group, a, world);
  decal(group, strips(lanes, laneWidth), '#b3a992', -89);
  const mask = plantable(a, lanes, box), room = occupancy(box), infill = houses(lanes, mask, room);
  for (const m of world.solids) if (m === world.buildings) m.visible = false;
  buildings(group, a, infill, wallMaterial(night), mask, site);
  aprons(group, a, world);
  const counts = { houses: infill.length, trees: trees(group, a, mask, lanes, room, box, site.code), cars: cars(group, a), ...(night && { pools: pools(group, a, world, lanes) }) };
  scene.add(group);
  return counts;
}
