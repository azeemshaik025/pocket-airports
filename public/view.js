// The one direction every airport is painted from, shared by the painter and the page so live aircraft land on the painting.
import * as THREE from 'three';

export const AZIMUTH = 0.35, POLAR = Math.PI / 4, SUN_ELEVATION = 30 * Math.PI / 180;

// `right` and `up` span the screen, `toCamera` points back out of it.
export function basis(azimuth = AZIMUTH, polar = POLAR) {
  const toCamera = new THREE.Vector3().setFromSphericalCoords(1, polar, azimuth);
  const right = new THREE.Vector3(0, 1, 0).cross(toCamera).normalize();
  const up = new THREE.Vector3().crossVectors(toCamera, right);
  return { right, up, toCamera };
}

// The point on the ground drawn at screen-plane position (sx, sy).
export function groundAt(b, sx, sy, out = new THREE.Vector3()) {
  out.copy(b.right).multiplyScalar(sx).addScaledVector(b.up, sy);
  return out.addScaledVector(b.toCamera, -out.y / b.toCamera.y);
}

// Light from the far left of the view rather than the true azimuth: India's sun sits in the south, behind the
// camera, which would hide every shadow behind the thing casting it.
export function sunFrom(azimuth, elevation, out = new THREE.Vector3()) {
  const fx = -Math.sin(azimuth), fz = -Math.cos(azimuth), h = Math.cos(elevation);
  return out.set((fx * 0.64 + fz * 0.77) * h, Math.sin(elevation), (fz * 0.64 - fx * 0.77) * h);
}
