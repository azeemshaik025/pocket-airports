// Turns position reports into continuous motion. Aircraft are drawn DELAY in the past, so most frames fall between two
// reports and follow a curve through both: a report takes up to about 6 s to reach the page through adsb.fi, the
// server and the CDN. Past the last report an aircraft coasts: in the air at its last velocity, landing if its descent
// reaches the ground, and on the ground slowing after GROUND_FULL seconds, since ground reception drops out for 10 s
// and more. When a new report revises the path,
// the drawn aircraft closes on it at a bounded speed instead of jumping, and never backs up along its track. Taxiing, it
// keeps to the taxiways between two reports and past the last one, rather than cutting across the grass.
import { onGraph, wayBetween, wayOn } from './stands.js';

const KT = 0.5144;
const DEG = Math.PI / 180;
export const DELAY = 6000;
// Pushed back tail first by a tug at walking pace; anything faster moving against the nose has turned round unseen.
const PUSH_KT = 7;
const GROUND_FULL = 8, GROUND_FADE = 4;
// A landing rolls out slowing by e every ROLL seconds: about 1 km from 133 kt, at taxi speed in 30 s.
const ROLL = 15;
const CURVE_MAX_GAP = 15;
const SNAP = 1500;
const ON_LINE = 14;

export const shortest = d => ((d % 360) + 540) % 360 - 180;

// The page's clock against the server's. Feed answers can come from the CDN a few seconds old, so their `now` trails
// it; the freshest answer says most. Keeps the largest offset seen, easing down 1 ms a second for a drifting clock.
export const clockOffset = (prev, sample, seconds) => (prev == null ? sample : Math.max(sample, prev - seconds));

const velocity = r => [Math.sin(r.trk * DEG) * r.gs * KT, -Math.cos(r.trk * DEG) * r.gs * KT];

export class Track {
  reports = [];

  // `graph`, from taxiGraph, is the taxiways aircraft on the ground keep to.
  constructor(graph) { this.graph = graph; }

  // A report: { t ms, x, y, z metres, gs kt, trk degrees (the way it moves), vy m/s, ground }. `add` gives it `hdg`,
  // where the nose points, and `push`: on the ground, moving more than 110° away from the nose is a pushback, tail
  // first. Below 1.5 kt the reported track wanders, so a slow report keeps the nose and only ends a push.
  add(r) {
    const last = this.reports.at(-1);
    if (last && r.t <= last.t + 300) return;
    r.said = r.trk;
    // On the ground a reported track can freeze while the aircraft moves on: where it moved at least 5 m since a
    // report at most 5 s before, more than 45 degrees off the track it reports, the movement is the track, and the last
    // report, if it said the same, was moving this way too. Across a longer gap the straight line says nothing.
    if (r.ground && last && r.t - last.t <= 5000 && Math.hypot(r.x - last.x, r.z - last.z) >= 5) {
      const moved = (Math.atan2(r.x - last.x, -(r.z - last.z)) / DEG + 360) % 360;
      if (Math.abs(shortest(moved - r.trk)) > 45) {
        if (last.said === r.trk && !last.push) Object.assign(last, { trk: moved, hdg: moved });
        r.trk = moved;
      }
    }
    const nose = last?.hdg ?? r.trk;
    if (!r.ground) Object.assign(r, { hdg: r.trk, push: false });
    else if (r.gs > 1.5) {
      const back = r.gs <= PUSH_KT && Math.abs(shortest(r.trk - nose)) > 110;
      Object.assign(r, { hdg: back ? (r.trk + 180) % 360 : r.trk, push: back });
    } else Object.assign(r, { hdg: nose, push: !!last?.push && r.gs > 0.3 });
    // Reported positions are a few metres out: moving along a taxiway means on its centre line.
    const on = this.graph && r.ground && r.gs > 1.5 && onGraph(this.graph, r.x, r.z, r.trk);
    if (on?.d < ON_LINE) Object.assign(r, { on, x: on.x, z: on.z });
    if (r.on && last?.on) last.way = wayBetween(this.graph, last.on, last.trk, r.on, r.trk, Math.hypot(r.x - last.x, r.z - last.z) * 1.7 + 15);
    this.reports.push(r);
    if (this.reports.length > 8) this.reports.shift();
  }

  at(t) {
    const r = this.reports;
    if (t <= r[0].t) return pose(r[0], r[0].x, r[0].y, r[0].z, 0);
    for (let i = 1; i < r.length; i++) if (t <= r[i].t) return between(r[i - 1], r[i], t);
    return coast(r.at(-1), (t - r.at(-1).t) / 1000, this.graph);
  }
}

const pose = (r, x, y, z, speed, trk = r.trk, hdg = r.hdg, push = r.push) => ({ x, y, z, trk, hdg, push, speed, ground: r.ground });

// `s` metres along a taxiway, pointing the way an aircraft this side of a bend and that side of it would.
function onWay(r, way, s, y, speed, push) {
  const { x, z } = way.at(s), a = way.at(Math.max(0, s - 9)), b = way.at(Math.min(way.length, s + 9));
  const trk = (Math.atan2(b.x - a.x, -(b.z - a.z)) / DEG + 360) % 360;
  return pose(r, x, y, z, speed, trk, push ? (trk + 180) % 360 : trk, push);
}

// Cubic Hermite through both reports with their own velocities, so a turn between them is drawn as a turn. A straight
// line instead when the gap is too long for the velocities to say much, or on the ground when a report's track points
// more than 60 degrees off the way the aircraft actually went.
function between(a, b, t) {
  const h = (b.t - a.t) / 1000, s = (t - a.t) / (b.t - a.t);
  const trk = a.trk + shortest(b.trk - a.trk) * s, speed = (a.gs + (b.gs - a.gs) * s) * KT;
  const hdg = a.hdg + shortest(b.hdg - a.hdg) * s, push = a.push || b.push;
  const y = a.y + (b.y - a.y) * s;
  const s2 = s * s, s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
  if (a.way) {
    const L = a.way.length, top = 3 * L / h, d = h10 * Math.min(a.gs * KT, top) * h + h01 * L + h11 * Math.min(b.gs * KT, top) * h;
    return onWay(a, a.way, Math.min(L, Math.max(0, d)), y, speed, push);
  }
  const went = (Math.atan2(b.x - a.x, -(b.z - a.z)) / DEG + 360) % 360;
  const astray = a.ground && Math.hypot(b.x - a.x, b.z - a.z) >= 5 && [a.trk, b.trk].some(k => Math.abs(shortest(k - went)) > 60);
  if (h > CURVE_MAX_GAP || astray) return pose(a, a.x + (b.x - a.x) * s, y, a.z + (b.z - a.z) * s, speed, astray ? went : trk, astray && !push ? went : hdg, push);
  const [ax, az] = velocity(a), [bx, bz] = velocity(b);
  return pose(a, h00 * a.x + h10 * ax * h + h01 * b.x + h11 * bx * h, y, h00 * a.z + h10 * az * h + h01 * b.z + h11 * bz * h, speed, trk, hdg, push);
}

// Receivers lose most arrivals just before touchdown, so a descent that reaches the ground is a landing: the aircraft
// touches down there and rolls out along its track instead of flying on past the airport.
// ponytail: any descent that meets the ground before the page drops the aircraft counts, wherever it is.
function coast(r, e, graph) {
  const [vx, vz] = velocity(r);
  if (!r.ground) {
    const land = r.vy < 0 ? r.y / -r.vy : Infinity;
    if (e < land) return pose(r, r.x + vx * e, r.y + r.vy * (r.vy < 0 ? e : Math.min(e, 30)), r.z + vz * e, r.gs * KT);
    const fade = Math.exp(-(e - land) / ROLL), d = land + ROLL * (1 - fade);
    return pose(r, r.x + vx * d, 0, r.z + vz * d, r.gs * KT * fade);
  }
  const fade = Math.exp(-Math.max(0, e - GROUND_FULL) / GROUND_FADE);
  const d = e < GROUND_FULL ? e : GROUND_FULL + GROUND_FADE * (1 - fade);
  const speed = r.gs * KT * (e < GROUND_FULL ? 1 : fade);
  if (r.on) {
    r.onward ??= wayOn(graph, r.on, r.trk, r.gs * KT * (GROUND_FULL + GROUND_FADE));
    return onWay(r, r.onward, Math.min(r.onward.length, r.gs * KT * d), r.y, speed, r.push);
  }
  return pose(r, r.x + vx * d, r.y, r.z + vz * d, speed);
}

// Moves `drawn` toward `target` no faster than 1.6 times the target's speed plus 4 m/s; a gap over SNAP is a new
// position, not a correction, and is taken at once. Drawn past the target along its track (it coasted on, or a report
// revised the path behind it), it eases to half speed and lets the target catch up instead of backing up; far past,
// the path really changed and it closes the normal way.
export function follow(drawn, target, dt) {
  const ux = Math.sin(target.trk * DEG), uz = -Math.cos(target.trk * DEG);
  const past = (drawn.x - target.x) * ux + (drawn.z - target.z) * uz;
  if (target.speed > 1 && past > 0 && past < Math.max(30, target.speed * 4)) {
    const k = past + target.speed * 0.5 * dt;
    target = { ...target, x: target.x + ux * k, z: target.z + uz * k };
  }
  const dx = target.x - drawn.x, dy = target.y - drawn.y, dz = target.z - drawn.z;
  const dist = Math.hypot(dx, dy, dz);
  const max = (target.speed * 1.6 + 4) * dt;
  const k = dist > SNAP ? 1 : dist > max ? max / dist : 1;
  drawn.x += dx * k; drawn.y += dy * k; drawn.z += dz * k;
}
