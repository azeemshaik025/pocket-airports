// What the page needs of airport.json: the airfield, the main roads its traffic runs on, and only the buildings aircraft
// can pass behind. The painter and the server read the full file. `node page.mjs` rewrites page.json for every airport.
import { readFileSync, writeFileSync } from 'node:fs';
import { AIRPORTS } from './public/airports.js';

const BUSY = new Set(['motorway', 'trunk', 'primary', 'secondary']);

export function pageOf(a) {
  const xs = [], zs = [];
  for (const { outer } of a.areas.filter(x => x.kind === 'aerodrome')) for (const [x, z] of outer) { xs.push(x); zs.push(z); }
  const [x0, x1, z0, z1] = [Math.min(...xs) - 200, Math.max(...xs) + 200, Math.min(...zs) - 200, Math.max(...zs) + 200];
  const near = ([x, z]) => x > x0 && x < x1 && z > z0 && z < z1;
  return {
    origin: a.origin, runways: a.runways, taxiways: a.taxiways, stands: a.stands, jetways: a.jetways,
    roads: a.roads.filter(r => BUSY.has(r.cls)), buildings: a.buildings.filter(b => near(b.outer[0])),
  };
}

export function writePage(code, airport) {
  writeFileSync(`public/airports/${code}/page.json`, JSON.stringify(pageOf(airport)));
}

if (import.meta.main) for (const code of Object.keys(AIRPORTS)) writePage(code, JSON.parse(readFileSync(`public/airports/${code}/airport.json`)));
