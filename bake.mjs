// One-off: pulls an airport from OpenStreetMap and OurAirports, writes public/airports/<code>/airport.json,
// data/<code>/lanes.json (the residential streets only the painter needs) and data/airports.json.
// Run again only when OSM changes: `node bake.mjs del`.
import { writeFileSync, mkdirSync } from 'node:fs';
import { AIRPORTS, projector } from './public/airports.js';
import { writePage } from './page.mjs';
import { sea } from './coast.mjs';

const A = AIRPORTS[process.argv[2] ?? 'del'];
if (!A) throw new Error(`no airport "${process.argv[2]}" in public/airports.js`);
const project = projector(A);
const BBOX = A.bbox.join(',');
// The sea is closed about 3 km outside the box, past the corners of the outermost painted tiles; coastline is fetched
// wider still so every line reaches that edge.
const grow = d => A.bbox.map((v, i) => (i < 2 ? v - d : v + d));
const SEA_BOX = grow(0.03), COAST_BOX = grow(0.05).join(',');
const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const QUERY = `[out:json][timeout:300][bbox:${BBOX}];
(
  way[aeroway~"^(runway|taxiway|taxilane|apron|terminal|hangar|parking_position|stopway|aerodrome|jet_bridge)$"];
  relation[aeroway~"^(apron|terminal|aerodrome)$"];
  node[aeroway~"^(parking_position|holding_position)$"];
  way[aeroway=holding_position];
  node[natural=tree]; way[natural=tree_row];
  way[amenity=parking]; relation[amenity=parking];
  way[building]; relation[building];
  way[landuse~"^(grass|meadow|farmland|farmplots|farmyard|orchard|plant_nursery|forest|recreation_ground|village_green|residential|commercial|retail|industrial|education|religious|civic|railway|military|construction|brownfield|greenfield)$"];
  relation[landuse=military];
  way[highway~"^(residential|unclassified|living_street|service)$"][service!~"^(parking_aisle|driveway|drive-through)$"];
  way[natural~"^(water|scrub|wood|grassland|sand|bare_rock|heath|wetland|beach)$"];
  relation[natural=wetland];
  way[leisure~"^(park|golf_course|pitch)$"];
  way[highway~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link)$"];
  way[railway~"^(subway|rail|light_rail)$"];
);
out geom;`;
// Its own request: a global [bbox] would narrow the coastline's wider box too.
const COAST = `[out:json][timeout:120];way[natural=coastline](${COAST_BOX});out geom;`;

async function overpass(query) {
  for (const url of MIRRORS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(320_000) });
      if (res.ok) return (await res.json()).elements;
      console.warn(url, res.status);
    } catch (e) { console.warn(url, e.message); }
  }
  throw new Error('every Overpass mirror failed');
}

const r1 = n => Math.round(n * 10) / 10;
const pts = geom => geom.map(p => project(p.lat, p.lon).map(r1));
const closed = l => l.length > 3 && l[0][0] === l.at(-1)[0] && l[0][1] === l.at(-1)[1];

// Joins lines that share endpoints into chains. Multipolygon members and split runways both arrive in pieces.
function join(lines, key = l => l) {
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const open = [...lines];
  const done = [];
  while (open.length) {
    let chain = open.shift(), line = key(chain);
    for (let grew = true; grew && !closed(line);) {
      grew = false;
      for (let i = 0; i < open.length; i++) {
        const w = key(open[i]);
        if (same(line.at(-1), w[0])) line = line.concat(w.slice(1));
        else if (same(line.at(-1), w.at(-1))) line = line.concat(w.slice(0, -1).reverse());
        else if (same(line[0], w.at(-1))) line = w.concat(line.slice(1));
        else if (same(line[0], w[0])) line = w.slice().reverse().concat(line.slice(1));
        else continue;
        chain = { ...chain, ...open[i], ref: chain.ref || open[i].ref, width: Math.max(chain.width ?? 0, open[i].width ?? 0) };
        open.splice(i, 1); grew = true; break;
      }
    }
    done.push(key === join.self ? line : { ...chain, line });
  }
  return done;
}
join.self = l => l;

const rings = (members, role) => join(members.filter(m => m.role === role && m.geometry).map(m => pts(m.geometry)), join.self).filter(closed);

const polys = el => el.type === 'way'
  ? (el.geometry && closed(pts(el.geometry)) ? [{ outer: pts(el.geometry), holes: [] }] : [])
  : rings(el.members, 'outer').map(outer => ({ outer, holes: rings(el.members, 'inner') }));

function metres(v) {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function buildingHeight(t) {
  const h = metres(t.height) ?? (metres(t['building:levels']) && metres(t['building:levels']) * 3.2);
  if (h) return Math.min(h, 120);
  if (t.aeroway === 'terminal' || t.building === 'terminal') return 24;
  if (t.aeroway === 'hangar' || t.building === 'hangar') return 18;
  if (['industrial', 'warehouse', 'commercial', 'hotel', 'office'].includes(t.building)) return 14;
  return 9;
}

const bearing = (a, b) => (Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180 / Math.PI + 360) % 360;

// The first kind that matches wins: an airport boundary is often also tagged as military land.
const AREA = {
  apron: t => t.aeroway === 'apron',
  aerodrome: t => t.aeroway === 'aerodrome',
  grass: t => ['grass', 'meadow', 'village_green', 'recreation_ground', 'greenfield'].includes(t.landuse) || ['grassland', 'heath'].includes(t.natural) || ['park', 'golf_course', 'pitch'].includes(t.leisure) || t.military === 'airfield',
  scrub: t => t.natural === 'scrub' || t.landuse === 'brownfield',
  farm: t => ['farmland', 'farmplots', 'farmyard', 'orchard', 'plant_nursery'].includes(t.landuse),
  // Delhi Cantonment: army lines of bungalows under dense trees.
  cantonment: t => t.landuse === 'military',
  wood: t => t.natural === 'wood' || t.landuse === 'forest',
  water: t => t.natural === 'water',
  sand: t => ['sand', 'bare_rock', 'beach'].includes(t.natural) || t.landuse === 'construction',
  // Mumbai's creeks are lined with mangroves.
  wetland: t => t.natural === 'wetland',
  urban: t => ['residential', 'commercial', 'retail', 'industrial', 'education', 'religious', 'civic', 'railway'].includes(t.landuse),
  parking: t => t.amenity === 'parking' && !['multi-storey', 'underground'].includes(t.parking),
};

async function bakeAirport() {
  const els = await overpass(QUERY);
  const coast = (await overpass(COAST)).map(el => el.geometry.map(p => [p.lon, p.lat]));
  console.log('overpass elements', els.length);
  const out = { origin: { lat: A.lat, lon: A.lon, icao: A.icao }, osm: new Date().toISOString(), runways: [], taxiways: [], areas: [], buildings: [], roads: [], rail: [], stands: [], jetways: [], holds: [], trees: [], treeRows: [] };
  const lanes = [];
  for (const el of els) {
    const t = el.tags ?? {};
    if (el.type === 'node') {
      const [x, z] = project(el.lat, el.lon).map(r1);
      if (t.aeroway === 'parking_position') out.stands.push({ ref: t.ref ?? '', x, z, hdg: null });
      else if (t.aeroway === 'holding_position') out.holds.push([x, z]);
      else if (t.natural === 'tree') out.trees.push([x, z]);
      continue;
    }
    const line = el.type === 'way' && el.geometry ? pts(el.geometry) : null;
    if (t.aeroway === 'holding_position' && line) { out.holds.push(line[Math.floor(line.length / 2)]); continue; }
    if (t.natural === 'tree_row' && line) { out.treeRows.push(line); continue; }
    if (t.aeroway === 'runway' && line) out.runways.push({ ref: t.ref ?? '', width: metres(t.width) ?? 45, line });
    else if ((t.aeroway === 'taxiway' || t.aeroway === 'taxilane') && line) out.taxiways.push({ ref: t.ref ?? '', width: metres(t.width) ?? (t.aeroway === 'taxilane' ? 15 : 23), line, bridge: t.bridge === 'yes' });
    else if (t.aeroway === 'stopway' && line && !closed(line)) out.taxiways.push({ ref: '', width: metres(t.width) ?? 45, line });
    else if (t.aeroway === 'parking_position' && line) {
      const end = line.at(-1);
      out.stands.push({ ref: t.ref ?? '', x: end[0], z: end[1], hdg: line.length > 1 ? r1(bearing(line.at(-2), end)) : null });
    }
    else if (t.aeroway === 'jet_bridge' && line) out.jetways.push({ line });
    else if (t.building || t.aeroway === 'terminal' || t.aeroway === 'hangar') {
      for (const p of polys(el)) out.buildings.push({ h: r1(buildingHeight(t)), kind: t.aeroway === 'terminal' || t.building === 'terminal' ? 'terminal' : t.aeroway === 'hangar' || t.building === 'hangar' ? 'hangar' : 'building', ...p });
    }
    else if (['residential', 'unclassified', 'living_street', 'service'].includes(t.highway) && line) lanes.push({ service: t.highway === 'service', line });
    else if (t.highway && line) out.roads.push({ cls: t.highway.replace('_link', ''), line, bridge: t.bridge === 'yes', oneway: t.oneway === 'yes' || t.highway === 'motorway', lanes: parseInt(t.lanes, 10) || null });
    else if (t.railway && line) out.rail.push({ kind: t.railway, line, tunnel: t.tunnel === 'yes' });
    else {
      const kind = Object.keys(AREA).find(k => AREA[k](t));
      if (kind) for (const p of polys(el)) out.areas.push({ kind, ...p });
    }
  }
  out.runways = join(out.runways, r => r.line);
  for (const ring of sea(join(coast, join.self), SEA_BOX)) out.areas.push({ kind: 'water', outer: ring.map(([lon, lat]) => project(lat, lon).map(r1)), holes: [] });
  // Terminals are often mapped twice, as aeroway=terminal and as a building; two roofs in one place flicker.
  const footprints = new Map();
  for (const b of out.buildings) {
    const key = JSON.stringify(b.outer), had = footprints.get(key);
    if (!had || b.h > had.h || b.kind === 'terminal') footprints.set(key, { ...b, kind: had?.kind === 'terminal' ? 'terminal' : b.kind, h: Math.max(b.h, had?.h ?? 0) });
  }
  out.buildings = [...footprints.values()];
  const count = Object.fromEntries(Object.entries(out).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length]));
  console.log('baked', count);
  writeFileSync(`public/airports/${A.code}/airport.json`, JSON.stringify(out));
  writePage(A.code, out);
  writeFileSync(`data/${A.code}/lanes.json`, JSON.stringify(lanes));
  console.log('lanes', lanes.length);
}

// ICAO -> [IATA, city] for airports with scheduled service, so route codes read as "BOM Mumbai".
async function bakeAirports() {
  const csv = await (await fetch('https://davidmegginson.github.io/ourairports-data/airports.csv')).text();
  const rows = csv.trim().split('\n').map(l => [...l.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => (m[1] ?? m[2] ?? '').replace(/""/g, '"')));
  const head = rows.shift();
  const col = name => head.indexOf(name);
  const map = {};
  for (const r of rows) {
    if (r[col('scheduled_service')] !== 'yes' || !r[col('iata_code')]) continue;
    map[r[col('icao_code')] || r[col('ident')]] = [r[col('iata_code')], r[col('municipality')]];
  }
  console.log('airports', Object.keys(map).length, 'VABB ->', map.VABB);
  writeFileSync('data/airports.json', JSON.stringify(map));
}

mkdirSync(`public/airports/${A.code}`, { recursive: true });
mkdirSync(`data/${A.code}`, { recursive: true });
await Promise.all([bakeAirport(), bakeAirports()]);
