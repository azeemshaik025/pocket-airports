// Illustrative road traffic on the main roads around the airport: cars, auto-rickshaws, DTC buses and trucks, keeping
// left. Not live data; it is there so the city around the airport moves.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TONES, glowTexture } from './world.js';

const ROADS = {
  motorway: { width: 26, speed: 21, spacing: 60, mix: { car: 0.78, bus: 0.08, truck: 0.14 } },
  trunk: { width: 22, speed: 15, spacing: 70, mix: { car: 0.7, auto: 0.08, bus: 0.08, truck: 0.14 } },
  primary: { width: 16, speed: 11, spacing: 100, mix: { car: 0.62, auto: 0.22, bus: 0.08, truck: 0.08 } },
  secondary: { width: 12, speed: 9, spacing: 140, mix: { car: 0.6, auto: 0.3, bus: 0.05, truck: 0.05 } },
};

// Each vehicle is a couple of boxes with vertex colours; the instance colour tints the body.
function boxes(parts) {
  return mergeGeometries(parts.map(([w, h, l, y, z, color]) => {
    const g = new THREE.BoxGeometry(w, h, l).translate(0, y, z).toNonIndexed();
    const c = new THREE.Color(color);
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => c.toArray()).flat(), 3));
    return g;
  }));
}

const KINDS = {
  car: { length: 4.4, geometry: boxes([[1.8, 0.8, 4.4, 0.55, 0, '#ffffff'], [1.6, 0.6, 2.3, 1.25, 0.2, '#56606b']]), colors: ['#f4f4f2', '#f4f4f2', '#f4f4f2', '#c9ccd0', '#9aa0a6', '#2b2f35', '#b3262e', '#2f5d8c'] },
  auto: { length: 2.7, geometry: boxes([[1.4, 1.0, 2.7, 0.7, 0, '#2f9e44'], [1.45, 0.25, 2.2, 1.35, 0.15, '#f5c400']]), colors: ['#ffffff'] },
  bus: { length: 12, geometry: boxes([[2.5, 2.9, 12, 1.6, 0, '#ffffff'], [2.55, 0.7, 11, 2.1, 0, '#3b4652']]), colors: ['#2e8b57', '#c8102e', '#f28c28'] },
  truck: { length: 9, geometry: boxes([[2.4, 2.2, 2.4, 1.4, 3.3, '#ffffff'], [2.5, 2.8, 6.4, 1.8, -1.2, '#d9c8a0']]), colors: ['#d9822b', '#3a6ea5', '#c0392b', '#2e7d4f'] },
};

const pick = mix => { let r = Math.random(); for (const [k, p] of Object.entries(mix)) if ((r -= p) <= 0) return k; return 'car'; };

function lane(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { points, cum, len: cum.at(-1) };
}

export function buildTraffic(scene, roads) {
  const lanes = [];
  for (const r of roads) {
    const road = ROADS[r.cls];
    if (!road) continue;
    const ahead = lane(r.line);
    if (ahead.len < 80) continue;
    const back = r.oneway ? ahead : lane(r.line.slice().reverse());
    // Offsets are to the left of travel: a one-way carriageway has two lanes, a two-way road one each way.
    for (const [l, offset] of [[ahead, road.width / 4], [back, r.oneway ? -road.width / 4 : road.width / 4]]) lanes.push({ ...l, offset, road });
  }

  const vehicles = [];
  for (const l of lanes) for (let n = Math.floor(l.len / l.road.spacing); n > 0; n--) {
    const kind = pick(l.road.mix);
    vehicles.push({ l, kind, s: Math.random() * l.len, seg: 0, speed: l.road.speed * (kind === 'auto' ? 0.7 : kind === 'car' ? 1 : 0.85) * (0.8 + Math.random() * 0.4) });
  }

  const meshes = {};
  const material = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: TONES });
  for (const [kind, spec] of Object.entries(KINDS)) {
    const list = vehicles.filter(v => v.kind === kind);
    const mesh = new THREE.InstancedMesh(spec.geometry, material, Math.max(1, list.length));
    mesh.count = list.length;
    list.forEach((v, i) => { v.index = i; mesh.setColorAt(i, new THREE.Color(spec.colors[Math.floor(Math.random() * spec.colors.length)])); });
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    meshes[kind] = mesh;
    scene.add(mesh);
  }

  const lampPositions = new Float32Array(vehicles.length * 6);
  const lampColors = new Float32Array(vehicles.flatMap(() => [1, 0.95, 0.78, 1, 0.2, 0.15]));
  const lampGeometry = new THREE.BufferGeometry();
  lampGeometry.setAttribute('position', new THREE.BufferAttribute(lampPositions, 3));
  lampGeometry.setAttribute('color', new THREE.BufferAttribute(lampColors, 3));
  const lampMaterial = new THREE.PointsMaterial({ map: glowTexture(), vertexColors: true, size: 2, sizeAttenuation: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  const lamps = new THREE.Points(lampGeometry, lampMaterial);
  lamps.frustumCulled = false;
  scene.add(lamps);

  const m = new THREE.Matrix4();
  let night = 0;
  return {
    setNight(n) { night = n; lamps.visible = n > 0.02; lampMaterial.opacity = n * 0.8; },
    // Too small to see far out, so the boxes are hidden there and only the lamps show, by night.
    tick(dt, mpp) {
      const show = mpp < 3.5;
      for (const mesh of Object.values(meshes)) mesh.visible = show;
      lampMaterial.size = Math.min(devicePixelRatio, 2) * Math.max(1.2, Math.min(3, 4 / mpp));
      if (!show && !night) return;
      vehicles.forEach((v, i) => {
        const { points, cum, len, offset } = v.l;
        v.s += v.speed * dt;
        if (v.s >= len) { v.s -= len; v.seg = 0; }
        while (v.seg < points.length - 2 && cum[v.seg + 1] < v.s) v.seg++;
        const [x0, z0] = points[v.seg], [x1, z1] = points[v.seg + 1];
        const segLen = cum[v.seg + 1] - cum[v.seg] || 1, t = (v.s - cum[v.seg]) / segLen;
        const ux = (x1 - x0) / segLen, uz = (z1 - z0) / segLen;
        const x = x0 + (x1 - x0) * t + uz * offset, z = z0 + (z1 - z0) * t - ux * offset;
        if (show) {
          m.makeRotationY(Math.atan2(ux, uz)).setPosition(x, 0, z);
          meshes[v.kind].setMatrixAt(v.index, m);
        }
        const half = KINDS[v.kind].length / 2;
        lampPositions.set([x + ux * half, 0.8, z + uz * half, x - ux * half, 0.9, z - uz * half], i * 6);
      });
      for (const mesh of Object.values(meshes)) mesh.instanceMatrix.needsUpdate = true;
      lampGeometry.attributes.position.needsUpdate = true;
    },
  };
}
