// The painted base map from paint.js. Tiles lie in the screen plane behind everything else; each level that is sharper
// than the one below it at the current zoom is drawn over it, so a coarser level shows through while a finer one loads.
// Day and night are two paintings on one grid: through dawn and dusk every tile holds both and the shader blends them.
// Mist drifts over the painting here, under the aircraft, so weather never hides them.
import * as THREE from 'three';
import { basis, groundAt } from './view.js';

const KEEP = 220, FADE = 250;

export function buildTiles(scene, index, base, noise, renderer) {
  const b = basis(index.azimuth, index.polar);
  const facing = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(b.right, b.up, b.toCamera));
  const plane = new THREE.PlaneGeometry(1, 1);
  // Images are decoded off the main thread and wait in `ready` for their turn to be sent to the GPU.
  const loader = new THREE.ImageBitmapLoader(), ready = [];
  const tiles = new Map();
  const shared = {
    dayTint: { value: new THREE.Color('#ffffff') }, haze: { value: new THREE.Color('#ffffff') }, hazeAmount: { value: 0 }, mist: { value: 0 },
    drift: { value: new THREE.Vector2() }, noise: { value: noise }, right: { value: b.right }, up: { value: b.up },
  };
  let frame = 0, blend = 0, opened = false;

  function load(t, set) {
    if (t[set] !== undefined) return;
    t[set] = null;
    loader.load(`${base}${set === 'night' ? 'night/' : ''}${t.key}.webp?v=${set === 'night' ? index.nightVersion : index.version}`, image => ready.push([t, set, image]));
  }

  // Sending a big tile takes a few milliseconds, so a moving camera gets only what fits in a frame.
  function send() {
    const until = performance.now() + (opened ? 1 : 60);
    while (ready.length && performance.now() < until) {
      const [t, set, image] = ready.shift();
      if (frame - t.seen > 30) t[set] = undefined;
      else {
        const texture = Object.assign(new THREE.Texture(image), { colorSpace: THREE.SRGBColorSpace, anisotropy: 4, flipY: false, needsUpdate: true });
        renderer.initTexture(texture);
        t[set] = t.mesh.material.uniforms[set].value = texture;
        t.born ??= performance.now();
      }
      image.close();
    }
  }

  function drop(t) {
    t.mesh.removeFromParent();
    t.day?.dispose();
    t.night?.dispose();
    t.mesh.material.dispose();
    tiles.delete(t.key);
  }
  // The images are let go once sent, so a GPU that starts over needs them loaded again.
  renderer.domElement.addEventListener('webglcontextrestored', () => [...tiles.values()].forEach(drop));

  function tile(L, i, j) {
    const key = `${L}/${i}_${j}`;
    if (tiles.has(key)) return tiles.get(key);
    const T = index.tile * index.levels[L].mpp;
    const mesh = new THREE.Mesh(plane, new THREE.ShaderMaterial({
      uniforms: { ...shared, day: { value: null }, night: { value: null }, blend: { value: 0 }, fade: { value: 0 } },
      depthTest: false, depthWrite: false,
      // Blended, yet not `transparent`, which would draw the ground after the aircraft on it.
      blending: THREE.CustomBlending, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: /* glsl */`
        varying vec2 vUv, vS; uniform vec3 right, up;
        void main() { vUv = vec2(uv.x, 1.0 - uv.y); vec4 p = modelMatrix * vec4(position, 1.0); vS = vec2(dot(p.xyz, right), dot(p.xyz, up) * 1.41); gl_Position = projectionMatrix * viewMatrix * p; }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv, vS; uniform sampler2D day, night, noise; uniform float blend, fade, hazeAmount, mist; uniform vec3 dayTint, haze; uniform vec2 drift;
        void main() {
          vec3 c = vec3(0.0);
          if (blend < 1.0) c += texture2D(day, vUv).rgb * dayTint * (1.0 - blend);
          if (blend > 0.0) c += texture2D(night, vUv).rgb * blend;
          float n = texture2D(noise, (vS + drift) / 5200.0).r * 0.65 + texture2D(noise, (vS + drift * 1.6) / 1900.0).r * 0.35;
          c = mix(c, haze, hazeAmount + mist * smoothstep(0.44, 0.74, n));
          gl_FragColor = vec4(c, fade);
          #include <colorspace_fragment>
        }`,
    }));
    mesh.scale.set(T, T, 1);
    mesh.quaternion.copy(facing);
    groundAt(b, (i + 0.5) * T, -(j + 0.5) * T, mesh.position);
    mesh.renderOrder = -1000 + L;
    const t = { key, mesh, seen: frame };
    tiles.set(key, t);
    scene.add(mesh);
    return t;
  }

  return {
    // `mpp` is metres per device pixel; the screen-plane rectangle in view comes from the camera itself. Returns whether
    // everything in view has been painted.
    update(camera, mpp) {
      frame++;
      send();
      let settled = true;
      const now = performance.now();
      const cx = camera.position.dot(b.right), cy = camera.position.dot(b.up);
      const x0 = cx + camera.left / camera.zoom, x1 = cx + camera.right / camera.zoom;
      const y0 = cy + camera.bottom / camera.zoom, y1 = cy + camera.top / camera.zoom;
      for (const t of tiles.values()) t.mesh.visible = false;
      index.levels.forEach((lv, L) => {
        if (L && index.levels[L - 1].mpp < mpp * 1.45) return;
        const T = index.tile * lv.mpp;
        const i0 = Math.max(lv.i0, Math.floor(x0 / T)), i1 = Math.min(lv.i1, Math.ceil(x1 / T));
        const j0 = Math.max(lv.j0, Math.floor(-y1 / T)), j1 = Math.min(lv.j1, Math.ceil(-y0 / T));
        for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
          const t = tile(L, i, j);
          if (blend < 1) load(t, 'day');
          if (blend > 0) load(t, 'night');
          t.mesh.visible = !!(t.day || t.night);
          t.mesh.material.uniforms.blend.value = !t.night ? 0 : !t.day ? 1 : blend;
          t.mesh.material.uniforms.fade.value = opened ? Math.min(1, (now - t.born) / FADE) : 1;
          t.seen = frame;
          settled &&= t.mesh.visible;
        }
      });
      if (tiles.size > KEEP) for (const t of tiles.values()) if (frame - t.seen > 300) drop(t);
      opened ||= settled;
      return settled;
    },
    // `night` runs 0 to 1 through dusk.
    setSky({ night, dayTint, haze }) {
      blend = index.nightVersion ? night : 0;
      shared.dayTint.value.copy(dayTint);
      shared.haze.value.copy(haze);
    },
    setMist(hazeAmount, mist, dx, dz) {
      shared.hazeAmount.value = hazeAmount;
      shared.mist.value = mist;
      shared.drift.value.set(dx, dz);
    },
    finest: index.levels.at(-1).mpp,
  };
}
