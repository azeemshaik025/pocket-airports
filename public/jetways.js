// Jet bridges that swing out to the doors of parked aircraft and back once they leave. Each comes from an OSM
// `aeroway=jet_bridge` line, split into rotunda and cab by stands.js.
import * as THREE from 'three';
import { TONES } from './world.js';
import { assign } from './docking.js';
import { bridgesOf } from './stands.js';

const REST_Y = 4.6, ROTUNDA_Y = 5.2;
const SPEED = 1.2, LIFT = 0.4, TURN = 25 * Math.PI / 180;

export function buildJetways(scene, airport) {
  const bridges = bridgesOf(airport).map(({ rotunda: a, cab: b }) => {
    const rest = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const restYaw = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
    return { rx: a[0], rz: a[1], cx: b[0], cz: b[1], rest, restYaw, at: new THREE.Vector3(b[0], REST_Y, b[1]), yaw: restYaw, target: null };
  }).filter(b => b.rest > 5);

  const materials = [];
  const instanced = (geometry, color) => {
    const material = new THREE.MeshToonMaterial({ color, gradientMap: TONES, emissive: color, emissiveIntensity: 0 });
    materials.push(material);
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, bridges.length));
    mesh.count = bridges.length;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };
  const tunnels = instanced(new THREE.BoxGeometry(1, 1, 1), '#d6dbe0');
  const cabs = instanced(new THREE.BoxGeometry(3.8, 3.4, 3), '#c3cbd3');
  const legs = instanced(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), '#6f757d');
  const rotundas = instanced(new THREE.CylinderGeometry(2.3, 2.3, ROTUNDA_Y + 1.7, 16).translate(0, (ROTUNDA_Y + 1.7) / 2, 0), '#c9cfd5');

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), scale = new THREE.Vector3();
  const rotunda = new THREE.Vector3(), back = new THREE.Vector3(), mid = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  bridges.forEach((b, i) => rotundas.setMatrixAt(i, m.makeTranslation(b.rx, 0, b.rz)));

  function place(b, i) {
    cabs.setMatrixAt(i, m.compose(b.at, q.setFromEuler(e.set(0, b.yaw, 0)), scale.set(1, 1, 1)));
    back.set(b.at.x + Math.sin(b.yaw) * 1.5, b.at.y, b.at.z + Math.cos(b.yaw) * 1.5);
    rotunda.set(b.rx, ROTUNDA_Y, b.rz);
    const len = rotunda.distanceTo(back);
    m.lookAt(rotunda, back, up);
    q.setFromRotationMatrix(m);
    tunnels.setMatrixAt(i, m.compose(mid.addVectors(rotunda, back).multiplyScalar(0.5), q, scale.set(3.2, 3, len)));
    legs.setMatrixAt(i, m.compose(mid.set(back.x, 0, back.z), q.identity(), scale.set(1, Math.max(0.5, b.at.y - 1.7), 1)));
  }
  bridges.forEach(place);

  const step = (from, to, max) => from + Math.max(-max, Math.min(max, to - from));
  let sinceAssign = Infinity;
  return {
    setNight(n) { for (const mat of materials) mat.emissiveIntensity = n * 0.3; },
    // Pairs bridges with doors once a second; each cab then moves at bridge speed toward its door, or home. The first
    // pairing docks at once: those aircraft were there before the page was.
    update(dt, doors) {
      if ((sinceAssign += dt) >= 1) {
        if (sinceAssign === Infinity) dt = 1e4;
        sinceAssign = 0;
        const served = assign(doors(), bridges);
        bridges.forEach((b, i) => { b.target = served.get(i) ?? null; });
      }
      let moved = false;
      bridges.forEach((b, i) => {
        const t = b.target;
        const gx = t ? t.x + t.nx * 2 : b.cx, gz = t ? t.z + t.nz * 2 : b.cz, gy = t ? t.y : REST_Y;
        const gyaw = t ? Math.atan2(t.nx, t.nz) : b.restYaw;
        const dx = gx - b.at.x, dz = gz - b.at.z, d = Math.hypot(dx, dz);
        const turn = ((gyaw - b.yaw + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
        if (d < 0.01 && Math.abs(gy - b.at.y) < 0.01 && Math.abs(turn) < 0.001) return;
        const k = d > SPEED * dt ? SPEED * dt / d : 1;
        b.at.x += dx * k; b.at.z += dz * k;
        b.at.y = step(b.at.y, gy, LIFT * dt);
        b.yaw += Math.max(-TURN * dt, Math.min(TURN * dt, turn));
        place(b, i);
        moved = true;
      });
      if (moved) for (const mesh of [tunnels, cabs, legs]) mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
