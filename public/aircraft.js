// Live aircraft: models from airliner.js, their lights, labels and pushback tugs, moved between reports by motion.js.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { glowTexture, TONES } from './world.js';
import { AIRLINES, model, doorsOf, outlineWidth, OUTLINE, GEAR, setNight as setModelNight } from './airliner.js';
import { Track, believes, drawnAt, DELAY, clockOffset } from './motion.js';
import { dimsOf } from './types.js';

const DEG = Math.PI / 180;
const FT = 0.3048;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Indian carriers often squawk their registration as callsign on the ground, so fall back to the registered operator.
const OPERATORS = [[/INTERGLOBE|INDIGO/, 'IGO'], [/AIR INDIA EXP|AIX CONNECT/, 'AXB'], [/AIR INDIA/, 'AIC'], [/SNV AVIATION|AKASA/, 'AKJ'], [/SPICEJET/, 'SEJ'], [/TATA SIA|VISTARA/, 'VTI'], [/ALLIANCE AIR/, 'LLR']];
export const airlineCode = d => (/^[A-Z]{3}\d/.test(d.cs ?? '') ? d.cs.slice(0, 3) : OPERATORS.find(([re]) => re.test(d.op ?? ''))?.[1] ?? '');

const ACRONYMS = new Set(['ATR', 'ERJ', 'CRJ', 'II', 'III']);
const tidy = s => (s ?? '').replace(/\b[A-Z]{2,}\b/g, w => (ACRONYMS.has(w) ? w : w[0] + w.slice(1).toLowerCase()));

export function airlineName(d) {
  const name = AIRLINES[airlineCode(d)]?.[0] ?? d.op ?? '';
  return name.length > 4 ? tidy(name) : name;
}

export const typeName = d => tidy(d.desc).replace(/\bA-(\d{3})/, 'A$1') || d.type;
// Many callsigns on the ground are the registration without its hyphen.
export const nameOf = d => (d.cs && d.cs !== d.reg?.replace('-', '') ? d.cs : d.reg || d.cs || d.hex.toUpperCase());

const lightMaterial = (px, extra) => new THREE.PointsMaterial({ map: glowTexture(), size: px * Math.min(devicePixelRatio, 2), sizeAttenuation: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...extra });
const STEADY = lightMaterial(5, { vertexColors: true });
const BEACON = lightMaterial(6, { color: '#ff3030' });
const STROBE = lightMaterial(8, { color: '#ffffff' });

const tugPaint = [];
export function setNight(night) {
  STEADY.opacity = 0.1 + 0.85 * night;
  BEACON.opacity = 0.5 + 0.45 * night;
  setModelNight(night);
  for (const m of tugPaint) m.emissiveIntensity = 0.6 * night;
}

// A towbar pushback tug in handler yellow. Its origin is the aircraft's nose gear; it sits 5 m of towbar ahead of it.
const TUG = (() => {
  const toon = color => { const m = new THREE.MeshToonMaterial({ color, gradientMap: TONES, emissive: color, emissiveIntensity: 0 }); tugPaint.push(m); return m; };
  const yellow = toon('#f2c230'), dark = toon('#3a3f46');
  const tug = new THREE.Group();
  for (const [geometry, material] of [
    [new THREE.BoxGeometry(2.8, 1.3, 6.2).translate(0, 0.9, -8.1), yellow],
    [new THREE.BoxGeometry(1.6, 1.1, 1.6).translate(0.5, 2.1, -10), dark],
    [new THREE.BoxGeometry(0.35, 0.35, 5).translate(0, 0.6, -2.5), dark],
  ]) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    tug.add(mesh);
  }
  return tug;
})();
const TUG_STAYS = 15, TUG_LEAVES = 15;

function points(coords, colors, material) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(coords.flat(), 3));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors.flatMap(c => new THREE.Color(c).toArray()), 3));
  return new THREE.Points(g, material);
}

class Plane {
  roll = 0; pitch = 0;

  constructor(fleet, d) {
    this.fleet = fleet;
    this.track = new Track(fleet.graph);
    this.hex = d.hex;
    this.dims = dimsOf(d.type, d.cat);
    const { sp, geometry, outline, material, gear } = model(this.dims, airlineCode(d));
    this.group = new THREE.Group();
    const body = new THREE.Mesh(geometry, material);
    body.castShadow = true;
    this.group.add(body, new THREE.Mesh(outline, OUTLINE));
    if (gear) this.group.add(this.gear = new THREE.Mesh(gear, GEAR));

    const { tipX, tipY } = sp, tipF = -sp.tipF;
    this.group.add(points([[-tipX, tipY, tipF], [tipX, tipY, tipF], [0, sp.cy + sp.r * 0.7, sp.L / 2]], ['#ff2a2a', '#2aff6a', '#ffffff'], STEADY));
    this.beacon = points([[0, sp.cy + sp.r + 0.3, 0]], null, BEACON);
    this.strobe = points([[-tipX, tipY, tipF], [tipX, tipY, tipF]], null, STROBE);
    this.group.add(this.beacon, this.strobe);

    this.el = document.createElement('div');
    this.el.className = 'label';
    this.label = new CSS2DObject(this.el);
    this.label.center.set(0.5, 1.4);
    this.group.add(this.label);

    this.sp = sp;
    if (sp.kind !== 'vehicle' && sp.kind !== 'heli') {
      this.tug = TUG.clone();
      this.tugZ = -(sp.L / 2 - sp.L * 0.12);
      this.tug.visible = false;
      this.group.add(this.tug);
    }

    this.phase = Math.random() * 1.2;
    this.pushedAt = -Infinity;
    this.set(d);
    const { x, y, z, hdg } = this.track.at(fleet.at ?? fleet.now() - DELAY);
    this.pos = new THREE.Vector3(x, y, z);
    this.hdg = hdg;
    fleet.scene.add(this.group);
  }

  set(d) {
    const now = performance.now();
    if (this.d && !believes(this.d, d, now - this.saidAt)) return;
    // A parked aircraft heard somewhere else was never on the stand it was guessed to be on: move it, don't slide it.
    if (this.d?.parked && !d.parked && Math.hypot(d.x - this.d.x, d.z - this.d.z) > 60) this.track = new Track(this.fleet.graph);
    this.saidAt = now;
    this.d = d;
    this.el.textContent = nameOf(d);
    const y = d.ground ? this.fleet.groundY(d.x, d.z) : Math.max(0, (d.alt + (this.fleet.qnh - 1013.25) * 27.3 - this.fleet.fieldFt) * FT);
    this.track.add({ t: d.t, x: d.x, y, z: d.z, gs: d.gs, trk: d.trk, vy: d.vr * 0.00508, ground: d.ground, inferred: d.inferred });
  }

  get parked() { return this.d.parked || (this.d.ground && this.d.gs < 1); }

  tick(ms, at, t, scale, up) {
    const p = this.track.move(at, ms), k = 1 - Math.exp(-ms / 1000);
    this.pos.set(p.x, p.y, p.z);
    this.hdg = p.hdg;
    const air = !p.ground && this.pos.y > 3;
    // Layer 1 is drawn a second time over the clouds.
    if (air !== this.aloft) { this.aloft = air; this.group.traverse(o => o.layers[air ? 'enable' : 'disable'](1)); }
    // It banks as far as its turn at its speed takes, and flies nose up to its path, the more so the slower: 6° at 140 kt.
    const bank = air ? clamp(Math.atan(p.speed * p.turn * DEG / 9.81), -0.5, 0.5) : 0;
    const nose = air && this.tug ? Math.atan2(p.vy, Math.max(p.speed, 40)) + clamp(6 * (72 / p.speed) ** 2, 2, 8) * DEG : 0;
    this.roll += (-bank - this.roll) * k;
    this.pitch += (nose - this.pitch) * k;
    this.group.position.copy(this.pos);
    this.group.rotation.set(this.pitch, -this.hdg * DEG, this.roll, 'YXZ');
    this.group.scale.setScalar(this.parked ? Math.min(scale, 1.15) : scale);
    // The label clears whatever reaches highest up the screen: nose, tail or a wingtip.
    const sin = Math.sin(this.hdg * DEG), cos = Math.cos(this.hdg * DEG), { sp } = this;
    this.label.position.y = sp.cy + Math.max(sp.finH + Math.abs(sin * up.x - cos * up.z) * sp.L / 2, Math.abs(cos * up.x + sin * up.z) * sp.tipX) / up.y;
    if (this.gear) this.gear.visible = this.pos.y < 450;
    // The tug stays on the towbar while the engines start after the push, then drives off ahead of the nose.
    if (p.push) this.pushedAt = at;
    const sincePush = (at - this.pushedAt) / 1000;
    if (this.tug) {
      this.tug.visible = sincePush < TUG_STAYS + TUG_LEAVES && !(p.ground && !p.push && p.speed > 1);
      const away = Math.max(0, sincePush - TUG_STAYS);
      this.tug.position.z = this.tugZ - (away < 4 ? away * away / 2 : away * 4 - 8);
    }
    // Beacons go on at pushback, when the engines start, and stay on until the aircraft is parked again.
    const ph = (t / 1000 + this.phase) % 1.2;
    this.beacon.visible = (!this.parked || sincePush < 600) && ph < 0.12;
    this.strobe.visible = air && ((ph > 0.5 && ph < 0.55) || (ph > 0.65 && ph < 0.7));
  }

  doors() { return doorsOf(this.sp, this.hex, this.pos.x, this.pos.y, this.pos.z, this.hdg); }

  // CSS2DObject only drops its element when it is the object removed, not a child of it.
  dispose() { this.group.removeFromParent(); this.el.remove(); }
}

export class Fleet {
  planes = new Map();
  offset = null;
  heardAt = 0;
  qnh = 1013.25;
  selected = null;

  constructor(scene, groundY, fieldFt, graph) {
    this.scene = scene;
    this.graph = graph;
    this.groundY = groundY;
    this.fieldFt = fieldFt;
  }

  now() { return Date.now() + (this.offset ?? 0); }

  update(state) {
    const now = Date.now();
    this.offset = clockOffset(this.offset, state.now - now, (now - this.heardAt) / 1000);
    this.heardAt = now;
    if (state.metar?.qnh) this.qnh = state.metar.qnh;
    const seen = new Set();
    for (const d of [...state.aircraft, ...state.parked.map(p => ({ ...p, gs: 0, ground: true, parked: true }))]) {
      seen.add(d.hex);
      const plane = this.planes.get(d.hex);
      if (plane) { plane.set(d); plane.goneAt = 0; } else this.planes.set(d.hex, new Plane(this, d));
    }
    for (const [hex, plane] of this.planes) {
      if (seen.has(hex)) continue;
      plane.goneAt ||= Date.now();
      if (Date.now() - plane.goneAt > 30_000) { plane.dispose(); this.planes.delete(hex); }
    }
  }

  // `mpp` is metres per screen pixel. Far out, models grow up to 3.2 times so a narrowbody stays about 17 px long.
  // A label that would cover one already placed is left off: the selected aircraft's first, then those in the air.
  tick(mpp, camera) {
    const t = performance.now(), ms = t - (this.ticked ?? t), at = this.at = drawnAt(this.at, this.now() - DELAY, ms);
    this.ticked = t;
    const scale = clamp(mpp / 2.2, 1, 3.2);
    outlineWidth.value = mpp * 0.9 / scale;
    const rank = p => (p.hex === this.selected ? 0 : p.d.ground ? 2 : 1), placed = [], v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    for (const p of [...this.planes.values()].sort((a, b) => rank(a) - rank(b))) {
      p.tick(ms, at, t, scale, up);
      let show = p.hex === this.selected || (p.dims[3] !== 'vehicle' && mpp < (p.parked ? 1.2 : 12));
      if (show) {
        v.copy(p.group.position);
        v.y += p.label.position.y * p.group.scale.y;
        v.project(camera);
        const box = { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight, w: p.el.textContent.length * 7 + 8, h: 16 };
        show = !placed.some(q => Math.abs(q.x - box.x) * 2 < q.w + box.w && Math.abs(q.y - box.y) * 2 < q.h + box.h);
        if (show) placed.push(box);
      }
      p.label.visible = show;
      p.el.classList.toggle('selected', p.hex === this.selected);
    }
  }

  pick(sx, sy, camera, w, h, radius = 24) {
    let best = null, bestD = radius;
    const v = new THREE.Vector3();
    for (const p of this.planes.values()) {
      v.copy(p.group.position).project(camera);
      if (Math.abs(v.z) > 1) continue;
      const d = Math.hypot((v.x + 1) / 2 * w - sx, (1 - v.y) / 2 * h - sy);
      if (d < bestD) { best = p; bestD = d; }
    }
    return best;
  }

  get(hex) { return this.planes.get(hex); }

  // Doors a jet bridge may serve: parked airliners only.
  doors() {
    return [...this.planes.values()].filter(p => p.parked && p.tug && p.sp.L > 20).flatMap(p => p.doors());
  }
}
