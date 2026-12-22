// The clouds that frame the model: one quad over the whole screen, thick at the corners and open in the middle. They are
// anchored a little above the ground, so they slide past it as the map is dragged.
import * as THREE from 'three';

// Tileable value noise, shared by the clouds and the mist in tiles.js.
export function noiseTexture(size = 512) {
  const grids = [4, 8, 16, 32, 64, 128].map(n => ({ n, v: Float32Array.from({ length: n * n }, Math.random) }));
  const ease = t => t * t * (3 - 2 * t), data = new Uint8Array(size * size * 4), f = new Float32Array(size * size);
  let lo = 9, hi = -9;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let sum = 0, amp = 0.5;
    for (const { n, v } of grids) {
      const fx = x / size * n, fy = y / size * n, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = ease(fx - x0), ty = ease(fy - y0), at = (i, j) => v[(j % n) * n + (i % n)];
      sum += ((at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty) * amp;
      amp *= 0.52;
    }
    f[y * size + x] = sum; lo = Math.min(lo, sum); hi = Math.max(hi, sum);
  }
  f.forEach((s, i) => { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 255 * (s - lo) / (hi - lo); data[i * 4 + 3] = 255; });
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export function buildClouds(noise) {
  const u = {
    noise: { value: noise }, aspect: { value: 1 }, amount: { value: 1 }, pan: { value: new THREE.Vector2() }, span: { value: 4000 }, time: { value: 0 },
    light: { value: new THREE.Color() }, shade: { value: new THREE.Color() },
  };
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      varying vec2 vP; uniform sampler2D noise; uniform float aspect, amount, span, time; uniform vec2 pan; uniform vec3 light, shade;
      float puff(vec2 q) {
        float t = time * 0.0011;
        return texture2D(noise, q + t).r * 0.62 + texture2D(noise, q * 2.7 - t * 0.7).r * 0.27 + texture2D(noise, q * 7.1 + t * 1.9).r * 0.11;
      }
      float rim(vec2 p) { vec2 a = pow(abs(p), vec2(2.7)); return pow(a.x + a.y, 1.0 / 2.7); }
      void main() {
        vec2 q = (vP * vec2(aspect, 1.0) * span * 0.5 + pan) / 9000.0;
        float n = puff(q), edge = rim(vP) - mix(1.75, 0.93, amount);
        float d = smoothstep(0.0, 0.17, edge + (n - 0.5) * 0.95);
        // Lit from the upper left: a puff is bright where the cloud thins toward the light.
        float bright = smoothstep(-0.075, 0.095, n - puff(q + vec2(-0.012, 0.014)));
        float under = smoothstep(0.0, 0.3, edge + 0.1 + (puff(q + vec2(-0.011, 0.02)) - 0.5) * 0.95) * 0.3;
        vec3 c = mix(shade, light, bright * 0.75 + 0.25 * smoothstep(0.0, 0.5, edge));
        float a = d + under * (1.0 - d);
        gl_FragColor = vec4(mix(shade * 0.18, c, d / max(a, 1e-4)), a);
        #include <colorspace_fragment>
      }`,
  }));
  quad.frustumCulled = false;
  scene.add(quad);
  return {
    render(renderer, { aspect, span, amount, panX, panY, time }) {
      u.aspect.value = aspect; u.span.value = span; u.amount.value = amount; u.pan.value.set(panX * 1.18, panY * 1.18); u.time.value = time;
      renderer.render(scene, camera);
    },
    setSky(light, shade) { u.light.value.copy(light); u.shade.value.copy(shade); },
  };
}
