// `node check.mjs`: fails loudly if METAR parsing, stand choice, the sun model or aircraft motion break.
import assert from 'node:assert/strict';
import { visibilityMetres, spacer } from './server.mjs';
import { Gates, STALE_S } from './gates.mjs';
import { standsOf, taxiGraph } from './public/stands.js';
import { parkedAt } from './public/parked.js';
import { AIRPORTS } from './public/airports.js';
import { readFileSync } from 'node:fs';
import { keeper } from './keeper.mjs';
import { sea } from './coast.mjs';
import { sun } from './public/sun.js';
import { Track, follow, DELAY, shortest, clockOffset } from './public/motion.js';
import { assign } from './public/docking.js';

// Plays reports through a Track the way the page does (each known 1.5 s after it was made), frame by frame.
function fly(reports, until) {
  const track = new Track(), drawn = { x: reports[0].x, y: reports[0].y, z: reports[0].z };
  const frames = [];
  let next = 0;
  for (let w = 0; w <= until; w += 16) {
    while (next < reports.length && reports[next].t + 1500 <= w) track.add(reports[next++]);
    if (!next) continue;
    const target = track.at(w - DELAY), before = { ...drawn };
    follow(drawn, target, 0.016);
    frames.push({ w, step: Math.hypot(drawn.x - before.x, drawn.z - before.z), dx: drawn.x - before.x, limit: (target.speed * 1.6 + 4) * 0.016, ...drawn });
  }
  return frames;
}
const report = (t, x, z, gs, ground) => ({ t, x, z, y: ground ? 0 : 600, gs, trk: 90, vy: 0, ground });

// Taxiing at 10 kt with a 13.5 s gap in reception, as measured for AIC2BM at Delhi: no jump, no reversing, no stalling.
const taxi = fly([report(0, 0, 0, 10, true), report(13500, 68, 0, 10, true), report(15000, 76, 0, 10, true)], 22000);
for (const f of taxi) {
  assert.ok(f.step <= f.limit + 1e-6, `taxi jumped ${f.step.toFixed(2)} m at ${f.w} ms`);
  assert.ok(f.dx >= -0.01, `taxi rolled backwards at ${f.w} ms`);
}
let still = 0, longest = 0;
for (const f of taxi.filter(f => f.w > DELAY + 1500 && f.w < 18000)) { still = f.step < 0.005 ? still + 16 : 0; longest = Math.max(longest, still); }
assert.ok(longest < 500, `taxi stood still for ${longest} ms in a reception gap`);

// Airborne at 250 kt with reports 2 s apart wandering 30 m either side: the drawn path stays smooth and close.
const air = fly(Array.from({ length: 12 }, (_, i) => report(i * 2000, i * 257, i % 2 ? 30 : -30, 500, false)), 26000);
for (const f of air) assert.ok(f.step <= f.limit + 1e-6, `airborne jumped ${f.step.toFixed(2)} m at ${f.w} ms`);
assert.ok(air.every(f => Math.abs(f.z) <= 35), 'airborne path strayed from its reports');

// Pushback: parked nose east, pushed tail first to the west, stopped, then taxied north. The nose is drawn where it points.
const ground = (t, x, z, gs, trk) => ({ t, x, z, y: 0, gs, trk, vy: 0, ground: true });
const pushed = new Track();
for (const r of [ground(0, 0, 0, 0, 90), ground(10000, -2, 0, 3, 270), ground(12000, -5, 0, 3, 268), ground(14000, -8, 0.5, 3, 262),
  ground(30000, -40, 4, 0, 262), ground(40000, -40, -10, 8, 0), ground(42000, -40, -18, 8, 2)]) pushed.add(r);
assert.ok(pushed.at(11000).push, 'pushback not detected');
assert.ok(Math.abs(shortest(pushed.at(11000).hdg - 90)) < 15, `pushed aircraft drawn nose ${pushed.at(11000).hdg}`);
assert.ok(Math.abs(shortest(pushed.at(30000).hdg - 82)) < 15, `stopped after pushback drawn nose ${pushed.at(30000).hdg}`);
assert.ok(!pushed.at(41000).push && Math.abs(shortest(pushed.at(41000).hdg - 1)) < 10, 'taxi after pushback drawn backwards');

// A forward taxi whose reported track wobbles 20 degrees either way is never a pushback.
const wobble = new Track();
for (let i = 0; i < 8; i++) wobble.add(ground(i * 2000, i * 10, 0, 10, 90 + (i % 2 ? 20 : -20)));
assert.ok(Array.from({ length: 70 }, (_, k) => wobble.at(k * 200)).every(p => !p.push), 'forward taxi taken for a pushback');

// The feed reaches the page from a CDN up to a few seconds old, so the page clock comes from the freshest answer:
// a stale one never turns it back, and it eases down only 1 ms a second for a drifting device clock.
let clockNow = null;
const clocks = [[-2000, 0], [-4000, 2], [-400, 2], [-2400, 2]].map(([sample, seconds]) => (clockNow = clockOffset(clockNow, sample, seconds)));
assert.deepEqual(clocks, [-2000, -2002, -400, -402], `page clock from feed answers: ${clocks}`);

// An aircraft drawn past its target along its track eases to half speed and waits for it; it never backs up.
const ahead = { x: 10, y: 0, z: 3 }, behind = { x: 0, y: 0, z: 0, speed: 10, trk: 90 };
follow(ahead, behind, 0.1);
assert.ok(ahead.x > 10 && ahead.x < 10.75 && ahead.z < 3, `drawn ahead of its target moved to ${ahead.x.toFixed(2)}, ${ahead.z.toFixed(2)}`);

// On the ground a reported track can freeze while the aircraft moves on: positions heading east under a track of 242
// are drawn heading east, never as a pushback, and never moving west.
const frozen = new Track();
for (let i = 0; i < 6; i++) frozen.add(ground(i * 2000, i * 10, 0, 10, 242));
assert.ok(Array.from({ length: 50 }, (_, k) => frozen.at(k * 200)).every((p, k, all) => !p.push && Math.abs(shortest(p.trk - 90)) < 20 && (!k || p.x >= all[k - 1].x - 0.01)), 'frozen ground track drew the aircraft the wrong way');
const gap = new Track();
for (const r of [ground(0, 0, 0, 10, 242), ground(12000, 60, 0, 10, 242)]) gap.add(r);
assert.ok(Array.from({ length: 59 }, (_, k) => gap.at((k + 1) * 200)).every((p, k, all) => Math.abs(shortest(p.hdg - 90)) < 20 && (!k || p.x >= all[k - 1].x - 0.01)), 'frozen ground track across a gap drew the aircraft backing up or sideways');

// Taxiing round a corner and out of earshot half the time, an aircraft keeps to the taxiway: never on the grass inside
// the corner, never past it, nose along the way it goes, and smoothly.
const bend = Array.from({ length: 10 }, (_, i) => [300 + 40 * Math.sin(i / 9 * Math.PI / 2), 40 - 40 * Math.cos(i / 9 * Math.PI / 2)]);
const field = taxiGraph({ runways: [], taxiways: [{ line: [[0, 0], [300, 0]] }, { line: bend }, { line: [[340, 40], [340, 400]] }, { line: [[300, 0], [600, 0]] }] });
const taxied = new Track(field), offLine = p => Math.min(p.x <= 300 ? Math.abs(p.z) : Infinity, p.z >= 40 ? Math.abs(p.x - 340) : Infinity, Math.abs(Math.hypot(p.x - 300, p.z - 40) - 40));
for (const r of [ground(0, 200, 6, 16, 90), ground(2000, 216, -5, 16, 90), ground(22000, 336, 112, 16, 180), ground(24000, 344, 128, 16, 180)]) taxied.add(r);
const driven = Array.from({ length: 1700 }, (_, k) => taxied.at(k * 20));
assert.ok(driven.every(p => offLine(p) < 1), `taxiing drew an aircraft ${Math.max(...driven.map(offLine)).toFixed(1)} m off the taxiway`);
assert.ok(driven.every((p, i) => !i || Math.hypot(p.x - driven[i - 1].x, p.z - driven[i - 1].z) < 0.4), 'taxiing along a taxiway jumped');
assert.ok(driven.every((p, i) => !i || Math.abs(shortest(p.hdg - driven[i - 1].hdg)) < 15), 'taxiing along a taxiway swung its nose');
assert.ok(driven.at(-1).z > 200, 'an aircraft last heard taxiing stopped at once');

// Taxiing west, then heard again after a gap taxiing east at 15 kt: it turned round unseen; no tug pushes that fast.
const turned = new Track();
for (const r of [ground(0, 0, 0, 15, 270), ground(2000, -15, 0, 15, 270), ground(30000, -40, 30, 15, 90), ground(32000, -25, 30, 15, 90)]) turned.add(r);
assert.ok(!turned.at(31000).push && Math.abs(shortest(turned.at(31000).hdg - 90)) < 10, 'a fast turn round taken for a pushback');

// Receivers lose most arrivals just before touchdown. Last heard at 500 ft, descending 770 ft/min at 133 kt, flying east
// and then never again: it lands where the descent meets the ground, 2.7 km on, and stops within a runway's length
// instead of carrying on past the airport for the 90 s the page keeps it.
const lost = new Track();
lost.add({ t: 0, x: 0, y: 152, z: 0, gs: 133, trk: 90, vy: -770 * 0.00508, ground: false });
const touchdown = 152 / (770 * 0.00508) * 133 * 0.5144, rolled = lost.at(90_000);
assert.ok(lost.at(20_000).y > 0 && Math.abs(lost.at(20_000).x - 20 * 133 * 0.5144) < 1, 'a descending arrival left its glide before touchdown');
assert.ok(rolled.y === 0 && rolled.x > touchdown + 500 && rolled.x < touchdown + 1800 && rolled.speed < 3, `an arrival lost on final ended ${(rolled.x - touchdown).toFixed(0)} m past touchdown at ${rolled.speed.toFixed(1)} m/s`);

// Each door gets the nearest free bridge that can reach it, from whichever side is nearer; far doors get none.
const bridges = [{ rx: 0, rz: 0, cx: 30, cz: 0, rest: 30 }, { rx: 0, rz: 60, cx: 30, cz: 60, rest: 30 }];
const served = assign([{ key: 'A:1', x: 38, z: 4 }, { key: 'A:1', x: 38, z: -6 }, { key: 'B:1', x: 300, z: 0 }], bridges);
assert.equal(served.get(0)?.z, 4, 'nearest side of the nearest door not docked');
assert.equal(served.size, 1, 'a far door or a second side got a bridge');

assert.equal(visibilityMetres('METAR VIDP 282200Z VRB02KT 2100 BR NSC 15/12 Q1021 NOSIG'), 2100);
assert.equal(visibilityMetres('METAR VIDP 281000Z 27005G15KT 240V300 0800 FG Q1018'), 800);
assert.equal(visibilityMetres('METAR VIDP 281000Z 27005KT CAVOK 25/10 Q1012'), 10000);
assert.equal(visibilityMetres('METAR VIDP 281000Z 27005KT 9999 NSC 25/10 Q1012'), 9999);

// A made-up apron: an east-west taxilane with two narrowbody stands 45 m apart south of it and a widebody stand further on.
const apron = { runways: [], taxiways: [{ line: [[0, 0], [200, 0], [400, 0], [600, 0]] }],
  stands: [{ ref: 'N1', x: 200, z: 60, hdg: null }, { ref: 'N2', x: 245, z: 60, hdg: null }, { ref: 'W1', x: 500, z: 70, hdg: null }] };
const rec = (hex, type, t, x, gs, trk, ground = true) => ({ hex, cs: hex, type, cat: 'A3', t, x, z: 0, gs, trk, ground, alt: ground ? 0 : 3000 });
// Heard on approach, heard once on the taxilane at `x`, then never again; adsb.fi keeps the stale position for 60 s.
function arrive(gates, hex, type, x, trk, t0, air = true) {
  if (air) gates.update([rec(hex, type, t0, x, 140, trk, false)], t0);
  const last = rec(hex, type, t0 + 60000, x, 15, trk), shown = [];
  for (let now = last.t; now < last.t + 600000 && !gates.parked.has(hex); now += 2000) {
    const a = gates.update(now - last.t <= 60000 ? [last] : [], now).find(a => a.hex === hex);
    if (a) shown.push(a);
  }
  return shown;
}
const gates = new Gates(apron);
const a1 = arrive(gates, 'a1', 'A320', 0, 90, 0);
assert.ok(a1.filter(a => a.inferred).length > 10, 'quiet arrival not drawn taxiing on');
const moves = a1.filter((a, i) => i && a.t > a1[i - 1].t).map(a => [a, a1[a1.indexOf(a) - 1]]);
assert.ok(moves.every(([a, b]) => Math.hypot(a.x - b.x, a.z - b.z) / ((a.t - b.t) / 1000) <= 8), 'inferred taxi faster than taxi speed');
assert.ok(a1.filter(a => a.inferred).every(a => a.t - 60000 >= STALE_S * 1000), 'taxi inferred before the arrival went quiet');
assert.equal(gates.parked.get('a1')?.stand, 'N1', 'arrival not parked at the nearest stand ahead');
assert.equal(gates.parked.get('a1').trk, 180, 'stand nose not pointed away from its taxilane');
assert.ok(Math.abs(gates.parked.get('a1').z - (60 - (37.6 / 2 - 5))) < 0.2, 'parked with its middle, not its nose wheel, on the stand mark');
arrive(gates, 'a2', 'A320', 0, 90, 700000);
assert.equal(gates.parked.get('a2')?.stand, 'N2', 'second arrival not parked at the next free stand');
arrive(gates, 'w1', 'B77W', 0, 90, 1400000);
assert.equal(gates.parked.get('w1')?.stand, 'W1', 'widebody squeezed onto a narrowbody stand');
const d1 = arrive(gates, 'd1', 'A320', 0, 90, 2100000, false);
assert.ok(!gates.parked.has('d1') && d1.every(a => !a.inferred), 'departure lost on the taxiway was parked');
gates.update([rec('a1', 'A320', 2800000, 200, 3, 0)], 2800000);
assert.ok(!gates.parked.has('a1'), 'aircraft pushed off its stand still parked there');
const empty = new Gates(apron);
arrive(empty, 'w2', 'B77W', 0, 90, 0);
assert.equal(empty.parked.get('w2')?.stand, 'W1', 'widebody squeezed onto a free narrowbody stand');
arrive(empty, 'd2', 'A320', 0, 90, 700000, false);
assert.ok(!empty.parked.has('d2'), 'departure lost on the taxiway parked at a free stand');
const west = new Gates({ ...apron, stands: apron.stands.slice(1) });
arrive(west, 'a3', 'A320', 420, 270, 0);
assert.equal(west.parked.get('a3')?.stand, 'N2', 'westbound arrival turned round for the stand behind it');
const spur = new Gates({ runways: [], taxiways: [...apron.taxiways, { line: [[600, 0], [600, -150]] }], stands: [{ ref: 'S1', x: 650, z: -150, hdg: null }] });
arrive(spur, 'a4', 'A320', 420, 270, 0);
assert.ok(!spur.parked.has('a4'), 'arrival turned round at a junction to reach a stand behind it');

// A jet bridge with no stand mapped at it gets one: nose toward the terminal wall, an A320's nose wheel beside the cab.
const pier = { runways: [], taxiways: apron.taxiways, stands: [], jetways: [{ line: [[60, 125], [50, 100]] }], buildings: [{ outer: [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], holes: [] }] };
const [made] = standsOf(pier, taxiGraph(pier));
assert.ok(made && Math.abs(made.x - 64.3) < 0.2 && Math.abs(made.z - 125) < 0.2 && made.hdg === 0, `stand made from a jet bridge ${JSON.stringify(made)}`);

// The aircraft drawn at the gates as scenery fill most of each airport's stands, never touch wingtips, and come out the
// same every time, from the page's own slim file.
for (const code of Object.keys(AIRPORTS)) {
  const page = JSON.parse(readFileSync(new URL(`./public/airports/${code}/page.json`, import.meta.url))), parked = parkedAt(page, code);
  assert.ok(parked.length > 50, `only ${parked.length} aircraft at ${code}'s gates`);
  parked.forEach((p, i) => parked.slice(i + 1).forEach(q => assert.ok(Math.hypot(p.x - q.x, p.z - q.z) >= (p.dims[1] + q.dims[1]) / 2, `parked aircraft overlap at ${code} ${p.x}, ${p.z}`)));
  assert.deepEqual(parkedAt(page, code), parked, `${code}'s gates changed between two visits`);
}

// Parked aircraft kept in Blob across a day with a Delhi stand changing every minute and the function replaced at
// 11:40: an hour or more between writes, the new instance carries on from the file with Mumbai's aircraft alongside,
// nothing unchanged is written, and the first file, Delhi alone as a list, still restores.
const kept = { file: null, writes: [] };
const blobFile = { read: async () => (kept.file ? JSON.parse(kept.file) : Promise.reject(new Error('none'))), write: async body => { kept.file = body; kept.writes.push(JSON.parse(body).savedAt); } };
const day = Date.parse('2026-11-29T00:00:00Z'), before = keeper(blobFile), after = keeper(blobFile);
const early = { del: new Map(), bom: new Map([['b1', { stand: 'A1' }]]) }, late = {};
await before.restore(code => early[code]);
for (let m = 0; m < 700; m++) { early.del.set(`p${m}`, { stand: String(m % 50) }); await before.save(early, day + m * 60_000); }
await after.restore(code => (late[code] ??= new Map()));
for (let m = 700; m < 1440; m++) { late.del.set(`p${m}`, { stand: String(m % 50) }); await after.save(late, day + m * 60_000); }
assert.ok(kept.writes.every((t, i) => !i || t - kept.writes[i - 1] >= 3600_000), `writes closer than an hour: ${kept.writes.map(t => (t - day) / 60_000)}`);
assert.ok(kept.writes.length <= 25 && kept.writes.length >= 20, `${kept.writes.length} writes in a day`);
assert.ok(late.del.has('p600') && late.bom?.has('b1'), 'replacement instance lost what was kept');
const unchanged = [], quiet = keeper({ read: async () => Promise.reject(new Error('none')), write: async body => { unchanged.push(body); } });
const same = { del: new Map([['a', { stand: '1' }]]) };
await quiet.save(same, day);
await quiet.save(same, day + 7_200_000);
assert.equal(unchanged.length, 1, 'unchanged parked aircraft written again');
const oldFile = { del: new Map() };
await keeper({ read: async () => ({ savedAt: day, parked: [['x1', { stand: '7' }]] }), write: async () => {} }).restore(code => oldFile[code]);
assert.ok(oldFile.del.has('x1'), 'the first file, Delhi alone as a list, did not restore');

// The sea from coastline lines, land on their left: a coast running south through the middle of a 10 x 10 box puts the
// sea in its west half, and the same coast drawn north puts it in the east half.
const area = ring => Math.abs(ring.reduce((s, [x, y], i) => { const [x1, y1] = ring[(i + 1) % ring.length]; return s + x * y1 - x1 * y; }, 0)) / 2;
const [seaWest] = sea([[[5, 12], [5, -2]]], [0, 0, 10, 10]);
assert.ok(seaWest && Math.abs(area(seaWest) - 50) < 1e-6 && seaWest.every(([x]) => x <= 5 + 1e-9), `sea west of a southbound coast: ${JSON.stringify(seaWest)}`);
const [seaEast] = sea([[[5, -2], [5, 12]]], [0, 0, 10, 10]);
assert.ok(seaEast && Math.abs(area(seaEast) - 50) < 1e-6 && seaEast.every(([x]) => x >= 5 - 1e-9), `sea east of a northbound coast: ${JSON.stringify(seaEast)}`);

// adsb.fi asks for at most one request a second however many airports are watched: three polls asked for at once go
// out a gap apart.
const turn = spacer(60), went = [];
await Promise.all([1, 2, 3].map(async () => { await turn(); went.push(performance.now()); }));
went.sort((a, b) => a - b);
assert.ok(went[1] - went[0] >= 55 && went[2] - went[1] >= 55, `polls went out ${went.map(t => Math.round(t - went[0]))} ms apart`);

// Delhi, 2026-11-29: solar noon is about 12:15 IST with the sun about 40 degrees up in the south; midnight is well below.
const noon = sun(new Date('2026-11-29T06:45:00Z'), 28.5665, 77.1031);
assert.ok(Math.abs(noon.el * 180 / Math.PI - 40) < 3, `noon elevation ${noon.el * 180 / Math.PI}`);
assert.ok(Math.abs(noon.az * 180 / Math.PI - 180) < 10, `noon azimuth ${noon.az * 180 / Math.PI}`);
assert.ok(sun(new Date('2026-11-28T18:30:00Z'), 28.5665, 77.1031).el < -0.5);
const morning = sun(new Date('2026-11-29T02:30:00Z'), 28.5665, 77.1031);
assert.ok(morning.az > 0 && morning.az < Math.PI, 'morning sun is in the east');

console.log('ok');
