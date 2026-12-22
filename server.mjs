// Serves public/ and /api/state?airport=<code>: live aircraft near the airport (adsb.fi), their routes, aircraft parked
// on stands, and METAR. An airport's feed is refreshed by the request that finds it more than 2 s old, so adsb.fi is
// only asked while someone is watching; the Vercel function in api/state.js does the same.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { extname, join } from 'node:path';
import { AIRPORTS, airportFor, projector } from './public/airports.js';
import { Gates } from './gates.mjs';
import airports from './data/airports.json' with { type: 'json' };

const PORT = process.env.PORT || 8080;
const ADSB = a => `https://opendata.adsb.fi/api/v2/lat/${a.lat}/lon/${a.lon}/dist/25`;
const METAR = a => `https://aviationweather.gov/api/data/metar?ids=${a.icao}&format=json`;
const ROUTES = p => `https://raw.githubusercontent.com/vradarserver/standing-data/main/routes/schema-01/${p[0]}/${p}-all.csv`;

const sites = new Map();

// adsb.fi asks for at most one request a second, so airports take turns: each poll waits for the next free slot.
export function spacer(gap) {
  let next = 0;
  return async () => {
    const wait = next - Date.now();
    next = Math.max(Date.now(), next) + gap;
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
  };
}
const adsbTurn = spacer(1000);

// Each airport's live state, made the first time it is asked for.
export function site(code) {
  const a = airportFor(code);
  if (!sites.has(a.code)) {
    const file = `data/${a.code}/parked.json`;
    const airport = JSON.parse(readFileSync(new URL(`./public/airports/${a.code}/airport.json`, import.meta.url)));
    const parked = existsSync(file) ? JSON.parse(readFileSync(file)) : [];
    sites.set(a.code, { a, file, project: projector(a), gates: new Gates(airport, parked), live: [], metar: null, feeds: { adsb: 0, metar: 0 }, asked: 0, metarAsked: 0, refresh: null });
  }
  return sites.get(a.code);
}

export const parkedByAirport = () => Object.fromEntries([...sites].map(([code, s]) => [code, s.gates.parked]));

export function visibilityMetres(raw) {
  if (/ CAVOK /.test(raw)) return 10000;
  const m = raw.match(/KT (?:\d{3}V\d{3} )?(\d{4}) /);
  return m ? Math.min(+m[1], 10000) : 10000;
}

const routeTables = new Map();
async function routeFor(cs) {
  if (!/^[A-Z]{3}\d+$/.test(cs)) return null;
  const airline = cs.slice(0, 3);
  if (!routeTables.has(airline)) {
    routeTables.set(airline, fetch(ROUTES(airline))
      .then(r => (r.ok ? r.text() : ''))
      .then(csv => new Map(csv.split('\n').map(l => l.split(',')).map(c => [c[0], c[4]?.trim()])))
      .catch(() => { setTimeout(() => routeTables.delete(airline), 600_000); return new Map(); }));
  }
  const codes = (await routeTables.get(airline)).get(cs);
  return codes ? codes.split('-').map(c => airports[c] ?? [c, '']) : null;
}

async function pollAdsb(s) {
  try {
    await adsbTurn();
    const res = await fetch(ADSB(s.a), { signal: AbortSignal.timeout(8000) });
    const { aircraft = [] } = await res.json();
    const now = Date.now();
    const next = [];
    for (const r of aircraft) {
      if (r.lat == null || (r.seen_pos ?? 0) > 60) continue;
      const [x, z] = s.project(r.lat, r.lon);
      const ground = r.alt_baro === 'ground';
      const cs = (r.flight ?? '').trim();
      const a = {
        hex: r.hex, cs, x: Math.round(x), z: Math.round(z), ground, alt: ground ? 0 : r.alt_baro ?? 0,
        gs: r.gs ?? 0, trk: r.track ?? r.true_heading ?? 0, vr: r.baro_rate ?? r.geom_rate ?? 0,
        t: now - (r.seen_pos ?? 0) * 1000, type: r.t ?? '', reg: r.r ?? '', desc: r.desc ?? '', op: r.ownOp ?? '',
        cat: r.category ?? '', sq: r.squawk ?? '', route: cs ? await routeFor(cs) : null,
      };
      next.push(a);
    }
    s.live = s.gates.update(next, now);
    s.feeds.adsb = now;
  } catch (e) { console.warn('adsb', e.message); }
}

async function pollMetar(s) {
  try {
    const [m] = await (await fetch(METAR(s.a), { signal: AbortSignal.timeout(15000) })).json();
    s.metar = { raw: m.rawOb, vis: visibilityMetres(m.rawOb), qnh: m.altim, temp: m.temp, dewp: m.dewp, wdir: m.wdir, wspd: m.wspd, wx: m.wxString ?? '', time: m.reportTime };
    s.feeds.metar = Date.now();
  } catch (e) { console.warn('metar', e.message); }
}

// Brings an airport's feed up to date if it is more than 2 s old (METAR 10 min) and returns what the page draws.
export async function fresh(code) {
  const s = site(code), now = Date.now();
  if (now - s.asked >= 2000) {
    s.asked = now;
    s.refresh = Promise.all([pollAdsb(s), now - s.metarAsked >= 600_000 && ((s.metarAsked = now), pollMetar(s))]);
  }
  await s.refresh;
  const liveHex = new Set(s.live.map(a => a.hex));
  return { now: Date.now(), aircraft: s.live, parked: [...s.gates.parked.values()].filter(p => !liveHex.has(p.hex)), metar: s.metar, feeds: s.feeds };
}

function saveParked() {
  for (const s of sites.values()) {
    mkdirSync(`data/${s.a.code}`, { recursive: true });
    writeFileSync(s.file, JSON.stringify([...s.gates.parked]));
  }
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const files = new Map();

// Painted tiles are requested with the painting's version in the query, so they can be kept for good.
function send(req, res, body, type, etag) {
  const gzip = !type.startsWith('image/') && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
  if (etag && req.headers['if-none-match'] === etag) { res.writeHead(304, { etag }).end(); return; }
  const cache = /[?&]v=/.test(req.url) ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, { 'content-type': type, 'cache-control': cache, ...(etag && { etag }), ...(gzip && { 'content-encoding': 'gzip' }) });
  res.end(gzip ? (typeof body === 'string' ? gzipSync(body) : body.gz) : (typeof body === 'string' ? body : body.raw));
}

export function serveFile(req, res, path) {
  const file = join('public', path === '/' ? 'index.html' : path);
  let mtime;
  try { mtime = statSync(file).mtimeMs; } catch { res.writeHead(404).end('not found'); return; }
  let entry = files.get(file);
  if (entry?.mtime !== mtime) {
    const raw = readFileSync(file);
    entry = { mtime, raw, gz: extname(file) === '.webp' ? raw : gzipSync(raw) };
    files.set(file, entry);
  }
  send(req, res, entry, TYPES[extname(file)] ?? 'application/octet-stream', `"${Math.round(mtime)}"`);
}

if (import.meta.main) {
  const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://local');
    if (pathname === '/api/state') send(req, res, JSON.stringify(await fresh(searchParams.get('airport'))), 'application/json');
    else serveFile(req, res, AIRPORTS[pathname.slice(1)] ? '/' : decodeURIComponent(pathname));
  });
  server.listen(PORT, () => console.log(`http://localhost:${PORT}`));
  setInterval(saveParked, 60_000);
}
