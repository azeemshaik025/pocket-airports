// Paints an airport into tiles for the page's base map: the detailed scene seen from the page's one direction, with
// soft shadows, ambient occlusion and inked edges, supersampled, written to public/airports/<code>/tiles/ through
// paint.mjs. `?airport=bom` picks the airport and `?night` the night set; `?preview` opens it to pan and zoom instead;
// `?levels=2&limit=12` paints a sample.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildWorld } from './world.js';
import { addDetail } from './detail.js';
import { AZIMUTH, POLAR, SUN_ELEVATION, basis, groundAt, sunFrom } from './view.js';
import { airportFor, extent } from './airports.js';

const TILE = 512, OVERSCAN = 64, SSAA = 2;
// Metres per pixel: the whole map, the city around the airport, and the airport close up.
const LEVELS = [4, 1.2, 0.36];
const params = new URLSearchParams(location.search);
const A = airportFor(params.get('airport')), BASE = `airports/${A.code}/`, WORLD = extent(A, 400);
const NIGHT = params.has('night');
const status = document.querySelector('#status');

const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(NIGHT ? '#0d1420' : '#d6c6a2');
const airport = await (await fetch(`${BASE}airport.json`, { cache: 'no-cache' })).json();
const world = buildWorld(scene, airport);
const lanes = await fetch(`lanes.json?airport=${A.code}`).then(r => (r.ok ? r.json() : []), () => []);
const counts = addDetail(scene, airport, world, { night: NIGHT, lanes, box: WORLD, site: A });
console.log('detail', JSON.stringify(counts));

scene.add(NIGHT ? new THREE.HemisphereLight('#43599a', '#1b2440', 0.5) : new THREE.HemisphereLight('#e6eefc', '#c9b48c', 1.35));
// At night the same light from the same side is the moon.
const sun = NIGHT ? new THREE.DirectionalLight('#9db8ff', 0.62) : new THREE.DirectionalLight('#fff0d6', 2.7);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.radius = 2;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.4;
scene.add(sun, sun.target);
const sunDir = sunFrom(AZIMUTH, SUN_ELEVATION);

const view = basis();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 40000);
camera.position.copy(view.toCamera).multiplyScalar(20000);
camera.lookAt(0, 0, 0);

// Darkens edges where depth jumps or surfaces fold, the ink line of an illustration, then warms the colour a little.
const ink = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, tDepth: { value: null }, tNormal: { value: null }, texel: { value: new THREE.Vector2() }, span: { value: 1 }, jump: { value: 1 }, strength: { value: 0.8 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tDepth, tNormal; uniform vec2 texel; uniform float span, jump, strength; varying vec2 vUv;
    vec3 normalAt(vec2 uv) { return texture2D(tNormal, uv).xyz * 2.0 - 1.0; }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float d = texture2D(tDepth, vUv).x * span; vec3 n = normalAt(vUv); float edge = 0.0;
      for (int k = 0; k < 4; k++) {
        vec2 o = texel * 1.5 * (k == 0 ? vec2(1, 0) : k == 1 ? vec2(-1, 0) : k == 2 ? vec2(0, 1) : vec2(0, -1));
        edge = max(edge, smoothstep(jump, jump * 2.0, abs(texture2D(tDepth, vUv + o).x * span - d)));
        edge = max(edge, smoothstep(0.45, 0.8, 1.0 - dot(n, normalAt(vUv + o))));
      }
      c.rgb = mix(c.rgb, c.rgb * vec3(0.16, 0.17, 0.24), edge * strength);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 1.12);
      gl_FragColor = c;
    }`,
});

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, 1, 1);
gtao.blendIntensity = 0.9;
composer.addPass(gtao);
composer.addPass(ink);
composer.addPass(new OutputPass());

function setSize(w, h) {
  renderer.setSize(w, h);
  composer.setSize(w, h);
  ink.uniforms.texel.value.set(1 / w, 1 / h);
}

// Aims the camera at a screen-plane rectangle and fits the sun's shadow box to the ground it covers.
function frame(left, right, top, bottom, mpp) {
  Object.assign(camera, { left, right, top, bottom });
  camera.updateProjectionMatrix();
  const corners = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([sx, sy]) => groundAt(view, sx, sy));
  const centre = corners.reduce((c, p) => c.add(p), new THREE.Vector3()).multiplyScalar(0.25);
  const half = Math.max(...corners.map(p => p.distanceTo(centre))) + 260;
  sun.target.position.copy(centre);
  sun.position.copy(centre).addScaledVector(sunDir, 5000);
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 4400, far: 5600 });
  sun.shadow.camera.updateProjectionMatrix();
  gtao.updateGtaoMaterial({ radius: Math.min(30, Math.max(2.5, mpp * 10)), thickness: 2, scale: 1, distanceExponent: 1.5, samples: 16 });
  ink.uniforms.span.value = camera.far - camera.near;
  ink.uniforms.jump.value = Math.max(0.6, mpp * 3);
  // Far out every house has an edge in every pixel, and full ink would only grey the city.
  ink.uniforms.strength.value = mpp > 1 ? 0.25 : mpp > 0.4 ? 0.5 : 0.8;
  ink.uniforms.tDepth.value = gtao.depthTexture;
  ink.uniforms.tNormal.value = gtao.normalTexture;
}

if (params.has('preview')) {
  const controls = new OrbitControls(camera, renderer.domElement);
  Object.assign(controls, { enableRotate: false, screenSpacePanning: false, zoomToCursor: true, mouseButtons: { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY } });
  camera.zoom = 1;
  const H = 1500;
  let sized = '';
  const loop = () => {
    // The pane may still be zero-sized when the module first runs.
    if (sized !== `${innerWidth}x${innerHeight}`) { sized = `${innerWidth}x${innerHeight}`; setSize(innerWidth * SSAA, innerHeight * SSAA); }
    controls.update();
    const mpp = H / camera.zoom / innerHeight, a = innerWidth / innerHeight;
    frame(-H / 2 * a, H / 2 * a, H / 2, -H / 2, mpp / SSAA);
    sun.target.position.copy(controls.target);
    sun.position.copy(controls.target).addScaledVector(sunDir, 5000);
    composer.render();
    status.textContent = `${mpp.toFixed(2)} m/px · ${JSON.stringify(counts)}`;
    requestAnimationFrame(loop);
  };
  controls.target.set(+(params.get('x') ?? A.home[0]), 0, +(params.get('z') ?? A.home[1]));
  camera.zoom = 1500 / (+(params.get('mpp') ?? 1.95) * (innerHeight || 800));
  camera.position.copy(controls.target).addScaledVector(view.toCamera, 20000);
  loop();
} else {
  await paint();
}

// The rectangle of tiles at `mpp` covering a ground box.
function grid(mpp, box) {
  const T = TILE * mpp, xs = [], ys = [];
  for (const x of [box.x0, box.x1]) for (const z of [box.z0, box.z1]) {
    const p = new THREE.Vector3(x, 0, z);
    xs.push(p.dot(view.right)); ys.push(p.dot(view.up));
  }
  return { mpp, i0: Math.floor(Math.min(...xs) / T), i1: Math.ceil(Math.max(...xs) / T), j0: Math.floor(-Math.max(...ys) / T) - 1, j1: Math.ceil(-Math.min(...ys) / T) };
}

async function paint() {
  const out = document.createElement('canvas');
  const g = out.getContext('2d');
  const aerodrome = airport.areas.filter(a => a.kind === 'aerodrome').flatMap(a => a.outer);
  const close = { x0: Math.min(...aerodrome.map(p => p[0])) - 400, x1: Math.max(...aerodrome.map(p => p[0])) + 400, z0: Math.min(...aerodrome.map(p => p[1])) - 400, z1: Math.max(...aerodrome.map(p => p[1])) + 400 };
  const levels = LEVELS.map((mpp, L) => grid(mpp, L < 2 ? WORLD : close));
  // Close to stands and terminals, where people zoom in furthest, the finest tiles are painted at twice the pixels.
  const keen = [...airport.stands.map(s => [s.x, s.z]), ...airport.jetways.map(j => j.line[0])];
  const px = (L, i, j) => {
    const T = TILE * levels[L].mpp, p = groundAt(view, (i + 0.5) * T, -(j + 0.5) * T);
    return L === 2 && keen.some(([x, z]) => Math.hypot(x - p.x, z - p.z) < 170) ? TILE * 2 : TILE;
  };
  // `?part=1/3` paints every third tile, so several tabs can share the work.
  const [part, parts] = (params.get('part') ?? '0/1').split('/').map(Number);
  const only = params.get('levels')?.split(',').map(Number), limit = +params.get('limit') || Infinity;
  const total = levels.reduce((s, l, L) => s + (!only || only.includes(L) ? (l.i1 - l.i0) * (l.j1 - l.j0) : 0), 0);
  let done = 0;
  const started = performance.now();
  for (const [L, lv] of levels.entries()) {
    if (only && !only.includes(L)) continue;
    const T = TILE * lv.mpp;
    // A sample starts in the middle of the level, where the terminals are.
    let tiles = [];
    for (let j = lv.j0; j < lv.j1; j++) for (let i = lv.i0; i < lv.i1; i++) tiles.push([i, j, px(L, i, j)]);
    tiles = tiles.sort((a, b) => a[2] - b[2]).filter((_, n) => n % parts === part);
    const mid = [(lv.i0 + lv.i1) / 2, (lv.j0 + lv.j1) / 2];
    if (limit < Infinity) tiles.sort((a, b) => Math.hypot(a[0] - mid[0], a[1] - mid[1]) - Math.hypot(b[0] - mid[0], b[1] - mid[1]));
    for (const [i, j, size] of tiles.slice(0, limit)) {
      const mpp = T / size, o = OVERSCAN * mpp, S = (size + OVERSCAN * 2) * SSAA;
      if (renderer.domElement.width !== S) setSize(S, S);
      if (out.width !== size) out.width = out.height = size;
      g.imageSmoothingQuality = 'high';
      frame(i * T - o, (i + 1) * T + o, -j * T + o, -(j + 1) * T - o, mpp / SSAA);
      composer.render();
      g.drawImage(renderer.domElement, OVERSCAN * SSAA, OVERSCAN * SSAA, size * SSAA, size * SSAA, 0, 0, size, size);
      const blob = await new Promise(r => out.toBlob(r, 'image/webp', 0.86));
      await fetch(`/paint/${A.code}/tiles/${NIGHT ? 'night/' : ''}${L}/${i}_${j}.webp`, { method: 'PUT', body: blob });
      done++;
      status.textContent = `level ${L}: ${done} of ${Math.min(Math.ceil(total / parts), limit * (only?.length ?? 3))} tiles · ${((performance.now() - started) / done).toFixed(0)} ms each`;
    }
  }
  // Day and night share one grid, so each run keeps the other's version.
  const was = await fetch(`${BASE}tiles/index.json`, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : {}), () => ({}));
  const index = { ...was, tile: TILE, azimuth: AZIMUTH, polar: POLAR, sunElevation: SUN_ELEVATION, levels, [NIGHT ? 'nightVersion' : 'version']: Date.now() };
  await fetch(`/paint/${A.code}/tiles/index.json`, { method: 'PUT', body: JSON.stringify(index) });
  status.textContent += ' · done';
  document.title = 'painted';
}
