import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { buildSite } from './world.js';
import { Fleet, airlineName, typeName, nameOf, setNight as setAircraftNight } from './aircraft.js';
import { sun } from './sun.js';
import { buildTraffic } from './traffic.js';
import { buildJetways } from './jetways.js';
import { buildTiles } from './tiles.js';
import { buildScenery } from './scenery.js';
import { noiseTexture, buildClouds } from './sky.js';
import { basis, sunFrom } from './view.js';
import { taxiGraph } from './stands.js';
import { AIRPORTS, airportFor, extent } from './airports.js';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const touch = matchMedia('(pointer: coarse)').matches, calm = matchMedia('(prefers-reduced-motion: reduce)');

// The airport is the first part of the path: / and /del are Delhi, /bom Mumbai.
const A = airportFor(location.pathname.split('/')[1]);
const BASE = `/airports/${A.code}/`, PAINTED = extent(A, 400);
document.title = `${A.city} · Pocket Airports`;
$('#name').textContent = A.city;
$('#w-local').textContent = A.local;
$('#w-name').textContent = `${A.city}, in miniature`;
$('#about').textContent = `${A.full}, in miniature, with the aircraft and the weather that are there right now.`;
$('#hint').textContent = touch ? 'Drag to look around, pinch to zoom, tap a plane to meet it.' : 'Drag to look around, scroll to zoom, click a plane to meet it.';
$('#airports').innerHTML = Object.values(AIRPORTS).map(o => `<a href="/${o.code === 'del' ? '' : o.code}"${o === A ? ' aria-current="page"' : ''} aria-label="${o.city}"><b>${o.code.toUpperCase()}</b><span>${o.local}</span></a>`).join('');
if (innerWidth <= 640) $('#flights').open = false;

const json = name => fetch(BASE + name, { cache: 'no-cache' }).then(r => r.json());
// The airline names on the aircraft are drawn once, so their font has to be there first; without it they fall back.
const [airport, painting] = await Promise.all([
  json('page.json'), json('tiles/index.json'),
  Promise.race([document.fonts.load('800 40px "Anek Latin"').catch(() => {}), new Promise(r => setTimeout(r, 1500))]),
]);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const labels = new CSS2DRenderer();
labels.setSize(innerWidth, innerHeight);
labels.domElement.className = 'labels';
$('#app').append(renderer.domElement, labels.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color();
// A parallel view at 45°, as a model on a table is drawn: without perspective the airport reads as a miniature.
// VIEW is how many metres the screen spans top to bottom at zoom 1.
const VIEW = 7000;
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -40000, 60000);
// A.zoom fills a 16:9 screen with the airport; a narrower one starts further out to keep it in view.
camera.zoom = A.zoom * Math.min(1, innerWidth / innerHeight / (16 / 9));
function fitCamera() {
  const a = innerWidth / innerHeight;
  Object.assign(camera, { left: -VIEW / 2 * a, right: VIEW / 2 * a, top: VIEW / 2, bottom: -VIEW / 2 });
  camera.updateProjectionMatrix();
}
fitCamera();
// The camera keeps the one direction the airport was painted from.
const { polar, azimuth } = painting, screen = basis(azimuth, polar);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(A.home[0], 0, A.home[1]);
camera.position.copy(controls.target).add(new THREE.Vector3().setFromSphericalCoords(12000, polar, azimuth));
Object.assign(controls, {
  enableDamping: true, dampingFactor: 0.08, screenSpacePanning: false, enableRotate: false,
  minPolarAngle: polar, maxPolarAngle: polar, minAzimuthAngle: azimuth, maxAzimuthAngle: azimuth,
  mouseButtons: { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN },
  touches: { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN },
});

const hemi = new THREE.HemisphereLight();
const sunLight = new THREE.DirectionalLight();
sunLight.castShadow = true;
sunLight.shadow.mapSize.setScalar(touch ? 2048 : 4096);
// Orthographic shadow depth is linear, so bias is a fraction of far - near: 16 km x 0.00006 is about 1 m.
sunLight.shadow.bias = -0.00006;
sunLight.shadow.normalBias = 0.6;
Object.assign(sunLight.shadow.camera, { near: 12000, far: 28000 });
scene.add(hemi, sunLight, sunLight.target);
for (const l of [hemi, sunLight]) l.layers.enable(1);
// Shadows fall the way the painted ones do, whatever the hour.
const sunDir = sunFrom(azimuth, painting.sunElevation);

const noise = noiseTexture();
const clouds = buildClouds(noise);
const site = buildSite(scene, airport);
const tiles = buildTiles(scene, painting, `${BASE}tiles/`, noise, renderer);
const fleet = new Fleet(scene, site.groundY, A.fieldFt, taxiGraph(airport));
const traffic = buildTraffic(scene, airport.roads);
const jetways = buildJetways(scene, airport);
const scenery = buildScenery(scene, airport, A.code);

// Half the ground the screen covers along x and z at zoom 1, less the outer fifth that the clouds hide. It stays on
// the painted ground (paint.js paints the OSM box grown by 400 m): past that the painting is blank.
function reach() {
  const w = camera.right * 0.8, d = camera.top * 0.8 / Math.cos(polar), s = Math.abs(Math.sin(azimuth)), c = Math.abs(Math.cos(azimuth));
  return [w * c + d * s, w * s + d * c];
}
// Sharper than the finest painting is only blurrier; tiles near the stands are painted twice as fine as the rest.
function fitZoom() {
  controls.maxZoom = VIEW / (tiles.finest * 0.45 * innerHeight);
  const [rx, rz] = reach();
  controls.minZoom = Math.max(2 * rx / (PAINTED.x1 - PAINTED.x0), 2 * rz / (PAINTED.z1 - PAINTED.z0));
  camera.zoom = clamp(camera.zoom, controls.minZoom, controls.maxZoom);
  camera.updateProjectionMatrix();
}
fitZoom();
let metar = null;

// `?hour=17.5` pins the sky to that IST hour today; handy for checking dusk without waiting for it.
const IST = 5.5 * 3600_000;
const pinnedHour = parseFloat(new URLSearchParams(location.search).get('hour'));
const skyTime = () => {
  if (Number.isNaN(pinnedHour)) return new Date(fleet.now());
  const d = new Date(Date.now() + IST);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + pinnedHour * 3600_000 - IST);
};

// Day, golden hour and night from the real sun over the airport. The light changes colour, never drops below what
// it takes to read the scene: night has its own painting, and aircraft carry the apron's floodlight with them.
const linear = (r, g, b) => new THREE.Color().setRGB(r, g, b);
const ring = { light: new THREE.Color(), shade: new THREE.Color() }, weather = { haze: 0, mist: 0, wind: new THREE.Vector2(), drift: new THREE.Vector2() };
function updateSky() {
  const when = skyTime(), el = sun(when, A.lat, A.lon).el / DEG;
  const night = smoothstep(1, -7, el), golden = clamp(1 - Math.abs(el - 3) / 11, 0, 1);
  const tone = (day, gold, dark) => new THREE.Color(day).lerp(new THREE.Color(gold), golden).lerp(new THREE.Color(dark), night);
  tiles.setSky({ night, dayTint: linear(1, 1, 1).lerp(linear(1.12, 0.93, 0.72), golden).lerp(linear(0.8, 0.62, 0.82), night), haze: tone('#eef0ee', '#ffdcb4', '#33406a') });
  scene.background.copy(tone('#a9a878', '#b39a68', '#141d33'));
  hemi.color.copy(tone('#e6eefc', '#ffe6cf', '#93a6e0'));
  hemi.groundColor.copy(tone('#c9b48c', '#c79f7c', '#4a4668'));
  hemi.intensity = THREE.MathUtils.lerp(1.35, 0.95, night);
  sunLight.color.copy(tone('#fff0d6', '#ffcf96', '#b3c4ff'));
  sunLight.intensity = THREE.MathUtils.lerp(2.7, 1.1, night);
  ring.light.copy(tone('#ffffff', '#ffeed8', '#46557f'));
  ring.shade.copy(tone('#c3cfe0', '#d3a9a4', '#171f3a'));
  clouds.setSky(ring.light, ring.shade);
  for (const part of [site, traffic, jetways]) part.setNight(night);
  setAircraftNight(night);

  const vis = metar?.vis ?? 10000, from = (typeof metar?.wdir === 'number' ? metar.wdir : 300) * DEG, speed = 6 + (metar?.wspd ?? 0) * 0.5144 * 2;
  weather.haze = clamp((9000 - vis) / 9000, 0, 1) * 0.05;
  weather.mist = clamp((4500 - vis) / 4000, 0, 1) * (0.26 - 0.06 * night);
  const wind = new THREE.Vector3(-Math.sin(from) * speed, 0, Math.cos(from) * speed);
  weather.wind.set(-wind.dot(screen.right), -wind.dot(screen.up) * 1.41);
  $('#clock').innerHTML = `${new Date(+when + IST).toISOString().slice(11, 16)}<small>IST</small>`;
}

const WX = { BR: 'mist', FG: 'fog', HZ: 'haze', FU: 'smoke', DU: 'dust', SA: 'sand', RA: 'rain', DZ: 'drizzle', TS: 'thunderstorm', SH: 'showers', SN: 'snow', MI: 'shallow', BC: 'patchy', GR: 'hail', VC: 'nearby' };
function describe(m) {
  const wx = (m.wx || '').split(' ').filter(Boolean).map(tok => {
    const lead = tok[0] === '-' ? 'light ' : tok[0] === '+' ? 'heavy ' : '';
    return lead + (tok.replace(/^[-+]/, '').match(/../g) ?? []).map(c => WX[c] ?? c).join(' ');
  }).join(', ');
  const vis = m.vis >= 9999 ? '10 km' : m.vis >= 1000 ? `${(m.vis / 1000).toFixed(1)} km` : `${m.vis} m`;
  const wind = !m.wspd ? 'calm' : `wind ${m.wspd} kt`;
  return `${m.temp}°C, ${wx || 'clear'}, visibility ${vis}, ${wind}`;
}

const fmt = n => Math.round(n).toLocaleString('en-IN');
const runwayRows = airport.runways.map(r => `${r.ref}, ${fmt(Math.hypot(r.line.at(-1)[0] - r.line[0][0], r.line.at(-1)[1] - r.line[0][1]))} m`).join('; ');
const isVehicle = p => p.dims[3] === 'vehicle';

function renderPanel(s) {
  const planes = s.aircraft.filter(a => !a.cat.startsWith('C')), flying = planes.filter(a => !a.ground).length;
  const stale = Date.now() + fleet.offset - s.feeds.adsb > 30_000;
  $('#counts').textContent = stale ? 'Live feed paused, retrying' : `${flying} in the air, ${planes.length - flying + s.parked.length} on the ground`;
  if (s.metar) $('#weather').textContent = describe(s.metar);
  $('#details').innerHTML = `<p>Runways ${runwayRows}.</p>${s.metar ? `<p><code>${esc(s.metar.raw)}</code></p>` : ''}
    <p>Volunteers run the receivers, and few of them are near ${A.city}. One near the airport fills the gaps for everyone: <a href="https://adsb.fi" target="_blank" rel="noopener">feed adsb.fi</a>.</p>`;
}

function status(d) {
  if (d.parked) return (d.stand ? `Stand ${d.stand}` : 'Parked') + (d.inferred ? ', estimated' : '');
  if (d.inferred) return 'Taxiing in, estimated';
  if (d.ground) return d.gs > 60 ? 'On the runway' : d.gs > 3 ? 'Taxiing' : 'Holding';
  if (d.vr > 400) return 'Climbing';
  if (d.vr < -400) return 'Descending';
  return 'Level';
}

// Every aircraft heard, nearest first. It holds still under a pointer or the keyboard, so a row can be hit.
const board = $('#board'), search = $('#search');
let shown = '';
function renderBoard(force) {
  if (!force && board.matches(':hover, :focus-within')) return;
  const q = search.value.trim().toLowerCase();
  const rows = [...fleet.planes.values()].filter(p => !isVehicle(p) && (!q || [p.d.cs, p.d.reg, airlineName(p.d), typeName(p.d), ...(p.d.route ?? []).flat()].some(v => v?.toLowerCase().includes(q))))
    .sort((a, b) => Math.hypot(a.pos.x, a.pos.z) + a.pos.y * 3 - Math.hypot(b.pos.x, b.pos.z) - b.pos.y * 3);
  const html = rows.map(({ d, hex }) => `<li><button data-hex="${esc(hex)}" aria-pressed="${hex === fleet.selected}"><b>${esc(nameOf(d))}</b><span>${esc(d.route ? d.route.map(r => r[0]).join(d.route.length > 2 ? '-' : ' → ') : airlineName(d) || typeName(d) || 'Unknown')}</span><small>${esc(d.parked ? 'Parked' : status(d).split(',')[0])}</small></button></li>`).join('')
    || `<li><p>${q ? 'Nothing matches. Try an airline or a city.' : fleet.heardAt ? `No receiver hears an aircraft near ${A.city} right now.` : 'Listening for aircraft'}</p></li>`;
  if (html !== shown) board.innerHTML = shown = html;
}
search.oninput = () => renderBoard(true);
board.onclick = e => {
  const hex = e.target.closest('button')?.dataset.hex;
  if (hex) select(hex, true);
};

// Whether an aircraft is drawn over painted ground. The feed hears far beyond the model's edge.
const onMap = ({ pos }) => {
  const lift = pos.y * Math.tan(polar), x = pos.x - Math.sin(azimuth) * lift, z = pos.z - Math.cos(azimuth) * lift;
  return x > PAINTED.x0 && x < PAINTED.x1 && z > PAINTED.z0 && z < PAINTED.z1;
};

const card = $('#card');
let following = false, flight = null;

// Eases the camera over to an aircraft, closing in to `zoom`, in a second or two. A long way at close zoom it pulls
// back on the way, so the ground never streaks past.
function flyTo(plane, zoom = camera.zoom) {
  const screens = plane.pos.distanceTo(controls.target) * Math.min(zoom, camera.zoom) / VIEW, closer = Math.abs(Math.log2(zoom / camera.zoom));
  flight = { t: 0, from: controls.target.clone(), z0: camera.zoom, z1: zoom, back: Math.log2(Math.max(1, screens * 0.7)), seconds: calm.matches ? 0.01 : clamp(0.8 + screens * 0.25 + closer * 0.2, 1, 2.4) };
}

// Where the flight has the camera aim after another `dt`, with the zoom to match. The aircraft moves meanwhile, so the
// flight ends going its way.
function advance(dt, to, aim) {
  const { from, z0, z1, back, seconds } = flight, t = flight.t = Math.min(1, flight.t + dt / seconds);
  const k = t * t * t * (t * (t * 6 - 15) + 10), zoom = z0 * (z1 / z0) ** k;
  // Closing in and moving across at once, the view scales about one point of the ground.
  aim.lerpVectors(from, to, Math.abs(z1 / z0 - 1) < 0.01 ? k : (1 / z0 - 1 / zoom) / (1 / z0 - 1 / z1));
  camera.zoom = Math.max(controls.minZoom, zoom * 2 ** (-4 * k * (1 - k) * back));
  camera.updateProjectionMatrix();
  if (t === 1) flight = null;
}

function renderCard() {
  const plane = fleet.get(fleet.selected);
  if (!plane) { card.hidden = true; return; }
  const d = plane.d, km = Math.hypot(plane.pos.x, plane.pos.z) / 1000;
  card.hidden = false;
  $('#c-title').textContent = nameOf(d);
  $('#c-sub').textContent = [airlineName(d), typeName(d)].filter(Boolean).join(', ') || 'Unknown aircraft';
  $('#c-route').hidden = !d.route;
  $('#c-route').classList.toggle('legs', d.route?.length > 2);
  if (d.route) $('#c-route').innerHTML = d.route.map(([code, city]) => `<span><b>${esc(code)}</b>${d.route.length > 2 ? '' : esc(city)}</span>`).join('<i></i>');
  const facts = [
    ['Now', status(d)],
    ['Altitude', d.ground ? 'Ground' : `${fmt(d.alt)} ft`],
    ['Speed', `${fmt(d.gs)} kt`],
    d.reg && ['Registration', d.reg],
    !d.ground && ['Vertical', `${d.vr > 0 ? '+' : ''}${fmt(d.vr)} ft/min`],
    km > 4 && ['Distance', `${fmt(km)} km`],
  ].filter(Boolean);
  $('#c-facts').innerHTML = facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
  const near = onMap(plane);
  $('#follow').disabled = !near;
  $('#follow').setAttribute('aria-pressed', following);
  $('#follow').textContent = !near ? 'Beyond the edge of the model' : following ? 'Following' : 'Follow';
}

function select(hex, follow = false) {
  const plane = fleet.get(hex);
  fleet.selected = hex;
  following = follow && !!plane && onMap(plane);
  flight = null;
  if (following) flyTo(plane, Math.max(camera.zoom, Math.min(VIEW / (plane.d.ground ? 420 : 800), controls.maxZoom)));
  renderCard();
  renderBoard(true);
}

card.querySelector('.close').onclick = () => select(null);
$('#follow').onclick = () => {
  following = !following;
  flight = null;
  if (following) flyTo(fleet.get(fleet.selected));
  renderCard();
};
// Dragging the map lets go of the aircraft; zooming keeps it. 2 and 4 are OrbitControls' PAN and TOUCH_PAN states.
controls.addEventListener('start', () => { flight = null; if (following && [2, 4].includes(controls.state)) { following = false; renderCard(); } });
addEventListener('keydown', e => { if (e.key === 'Escape') select(null); });

let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  select(fleet.pick(e.clientX, e.clientY, camera, innerWidth, innerHeight)?.hex ?? null);
});
renderer.domElement.addEventListener('pointermove', e => {
  if (e.buttons) return;
  renderer.domElement.style.cursor = fleet.pick(e.clientX, e.clientY, camera, innerWidth, innerHeight) ? 'pointer' : 'grab';
});

async function poll() {
  try {
    const s = await (await fetch(`/api/state?airport=${A.code}`, { cache: 'no-store' })).json();
    if (s.metar && s.metar.raw !== metar?.raw) { metar = s.metar; updateSky(); }
    fleet.update(s);
    renderPanel(s);
    renderBoard();
    if (fleet.selected) renderCard();
  } catch (e) {
    $('#counts').textContent = 'Live feed unreachable, retrying';
  }
  setTimeout(poll, 2000);
}

addEventListener('resize', () => {
  fitCamera();
  fitZoom();
  renderer.setSize(innerWidth, innerHeight);
  labels.setSize(innerWidth, innerHeight);
});

const clock = new THREE.Clock();
const move = new THREE.Vector3();
const welcome = $('#welcome');
const doors = () => [...fleet.doors(), ...scenery.doors()];
function frame() {
  const dt = Math.min(clock.getDelta(), 0.1);
  let plane = following && fleet.get(fleet.selected);
  if (plane && !onMap(plane)) { plane = null; following = false; renderCard(); }
  if (plane) {
    if (flight) advance(dt, plane.pos, move);
    else move.lerpVectors(controls.target, plane.pos, 1 - Math.exp(-dt * 4));
    camera.position.add(move.sub(controls.target));
    controls.target.add(move);
  }
  controls.zoomToCursor = !plane;
  controls.update();
  move.copy(controls.target);
  // Let go of an aircraft aloft, the camera aims at the ground already in the middle of the screen, so the view holds still.
  if (!plane) controls.target.addScaledVector(screen.toCamera, -controls.target.y / screen.toCamera.y);
  // Following an aircraft aloft, the middle of the screen is the ground beyond it, `lift` metres further from the camera.
  const [rx, rz] = reach(), lift = controls.target.y * Math.tan(polar), ax = Math.sin(azimuth) * lift, az = Math.cos(azimuth) * lift;
  controls.target.x = clamp(controls.target.x - ax, PAINTED.x0 + rx / camera.zoom, PAINTED.x1 - rx / camera.zoom) + ax;
  controls.target.z = clamp(controls.target.z - az, PAINTED.z0 + rz / camera.zoom, PAINTED.z1 - rz / camera.zoom) + az;
  camera.position.add(move.subVectors(controls.target, move));

  const span = VIEW / camera.zoom, mpp = span / innerHeight;
  fleet.tick(dt, mpp, camera);
  scenery.update(dt, [...fleet.planes.values()]);
  site.setZoom(mpp);
  traffic.tick(dt, mpp);
  jetways.update(dt, doors);
  weather.drift.addScaledVector(weather.wind, dt);
  tiles.setMist(weather.haze, weather.mist * (0.45 + 0.55 * smoothstep(500, 3000, span)), weather.drift.x, weather.drift.y);
  const settled = tiles.update(camera, mpp / renderer.getPixelRatio());

  const half = clamp(0.55 * Math.max(span * camera.right / camera.top, span / Math.cos(polar)), 300, 9000), sc = sunLight.shadow.camera;
  if (Math.abs(sc.right - half) > 1) { sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.updateProjectionMatrix(); }
  sunLight.target.position.copy(controls.target);
  sunLight.position.copy(controls.target).addScaledVector(sunDir, 20000);

  renderer.render(scene, camera);
  // The clouds part as you zoom in, or a close look at one aircraft would be a look at a cloud.
  const cloudy = smoothstep(1300, 4300, span) * Math.min(1, 0.75 + innerWidth / innerHeight / 4);
  if (cloudy) {
    renderer.autoClear = renderer.shadowMap.autoUpdate = false;
    clouds.render(renderer, { aspect: innerWidth / innerHeight, span, amount: cloudy, panX: camera.position.dot(screen.right), panY: camera.position.dot(screen.up), time: performance.now() / 1000 });
    // Aircraft in the air fly above the clouds.
    const { background } = scene;
    scene.background = null;
    camera.layers.set(1);
    renderer.render(scene, camera);
    camera.layers.set(0);
    scene.background = background;
    renderer.autoClear = renderer.shadowMap.autoUpdate = true;
  }
  labels.render(scene, camera);
  if (settled) welcome.classList.add('gone');
  requestAnimationFrame(frame);
}

updateSky();
setInterval(updateSky, 15_000);
renderBoard();
poll();
// The road vehicles are still showing here, so their shaders compile now and not in the middle of the first zoom.
renderer.render(scene, camera);
frame();
setTimeout(() => welcome.classList.add('gone'), 5000);
