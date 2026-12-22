// Parked aircraft that fill the gates. Crews switch transponders off on stand, so the feed hears almost none of the
// hundred or so aircraft really parked at a big Indian airport. These stand in for them, are never labelled or counted
// as live, and give way as soon as a live aircraft turns in.
import * as THREE from 'three';
import { model, OUTLINE, GEAR, doorsOf } from './airliner.js';
import { parkedAt } from './parked.js';

export function buildScenery(scene, airport, code) {
  const parked = parkedAt(airport, code).map((p, i) => ({ ...p, key: `gate:${i}`, size: 1, goal: 1 }));
  const groups = Map.groupBy(parked, p => `${p.airline}|${p.dims}`), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), scale = new THREE.Vector3();
  for (const list of groups.values()) {
    const { geometry, outline, gear, material, sp } = model(list[0].dims, list[0].airline);
    const meshes = [[geometry, material], [outline, OUTLINE], [gear, GEAR]].map(([g, mat]) => new THREE.InstancedMesh(g, mat, list.length));
    meshes[0].castShadow = true;
    for (const mesh of meshes) scene.add(mesh);
    list.forEach((p, i) => Object.assign(p, { sp, meshes, i }));
  }
  const place = p => {
    m.compose(at.set(p.x, 0, p.z), q.setFromAxisAngle(up, -p.hdg * Math.PI / 180), scale.setScalar(Math.max(p.size, 1e-4)));
    for (const mesh of p.meshes) { mesh.setMatrixAt(p.i, m); mesh.instanceMatrix.needsUpdate = true; }
  };
  parked.forEach(place);

  return {
    count: parked.length,
    // A live aircraft on the ground within 45 m, or turning in from the taxilane, takes the stand.
    update(dt, live) {
      for (const p of parked) {
        p.goal = live.some(a => {
          const dx = p.x - a.pos.x, dz = p.z - a.pos.z, d = Math.hypot(dx, dz);
          return a.d.ground && a.pos.y < 20 && (d < 45 || (d < 85 && !a.parked && Math.cos(Math.atan2(dx, -dz) - a.hdg * Math.PI / 180) > 0.85 && Math.cos((a.hdg - p.hdg) * Math.PI / 180) > 0.7));
        }) ? 0 : 1;
        if (p.size === p.goal) continue;
        p.size = p.goal > p.size ? Math.min(1, p.size + dt * 2) : Math.max(0, p.size - dt * 2);
        place(p);
      }
    },
    doors: () => parked.filter(p => p.goal).flatMap(p => doorsOf(p.sp, p.key, p.x, 0, p.z, p.hdg)),
  };
}
