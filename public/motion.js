// Turns position reports into continuous motion. Reports are good to a few metres sideways but their times are not, so
// along the way an aircraft goes they are out by 40 m or more, while the speed and climb it reports are clean. So the
// reports give the path, and an aircraft moves along it as one with weight does: at the speed and climb it reports,
// leaning towards where the reports put it by a few percent of its speed, with gentle changes of both and never
// backwards. It is drawn DELAY in the past, so that the next report is nearly always known: one takes up to about 7 s to
// reach the page through adsb.fi, the server and the CDN. Past the last report it coasts: in the air at its last
// velocity, landing if its descent reaches the ground, and on the ground slowing after GROUND_FULL seconds, since ground
// reception drops out for 10 s and more. Taxiing, it keeps to the taxiways.
import { bearing, onGraph, pathOf, wayBetween, wayOn } from './stands.js';

const KT = 0.5144;
const DEG = Math.PI / 180;
export const DELAY = 8000;
// Pushed back tail first by a tug at walking pace; anything faster moving against the nose has turned round unseen.
const PUSH_KT = 7;
const GROUND_FULL = 8;
// Braking after touchdown, m/s²: about 1.5 km from 133 kt.
const BRAKE = 1.5;
const CURVE_MAX_GAP = 15;
// Further off than this is a new position, not a correction.
const SNAP = 1500;
const ON_LINE = 14;
// The most an aircraft speeds up or slows down on the ground and in the air, and pulls up or pushes over, m/s².
const ROLLS = 2.5, FLIES = 1.2, PULLS = 1.5;
// How long the nose takes to come round, s.
const SWING = 0.5;
// How much faster or slower than it reports an aircraft may go to make up for being drawn out of place.
const LEAN = 0.25, LEAN_AIR = 0.06;

export const shortest = d => ((d % 360) + 540) % 360 - 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (dt, seconds) => 1 - Math.exp(-dt / seconds);

// The page's clock against the server's. Feed answers can come from the CDN a few seconds old, so their `now` trails
// it; the freshest answer says most. Keeps the largest offset seen, easing down 1 ms a second for a drifting clock.
export const clockOffset = (prev, sample, seconds) => (prev == null ? sample : Math.max(sample, prev - seconds));

// The time aircraft are drawn at, `ms` after it was `prev`. It makes up the difference to `goal`, which a fresher feed
// answer can move by seconds, at most a twentieth faster or slower than real time, so nothing lurches.
export const drawnAt = (prev, goal, ms) => (prev == null || Math.abs(goal - prev) > 10_000 ? goal : prev + ms * (1 + clamp((goal - prev) / 5000, -0.05, 0.05)));

// Whether to go by `d`, a feed answer about an aircraft last shown as `was`, `ms` ago. Vercel can run several servers at
// once, and each guesses for itself where an arrival gone quiet taxis and parks. So the page keeps to the story it is
// telling, unless that one has not been heard for 20 s, and never goes back to a report older than what it shows.
export function believes(was, d, ms) {
  if (!d.parked && d.t < was.t) return false;
  const far = Math.hypot(d.x - was.x, d.z - was.z) > 40 + 8 * Math.max(0, d.t - was.t) / 1000;
  return !(far && d.inferred && was.inferred && ms < 20_000);
}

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
    // In the air a speed of 0 is one the aircraft did not send: how far it moved tells.
    if (last && !r.ground && !r.gs) Object.assign(r, { gs: Math.hypot(r.x - last.x, r.z - last.z) / (r.t - last.t) * 1000 / KT, trk: bearing(last.x, last.z, r.x, r.z) });
    if (last && !last.ground && !last.gs) { Object.assign(last, { gs: r.gs, trk: r.trk, hdg: r.trk }); this.s = null; }
    r.said = r.trk;
    // On the ground a reported track can freeze while the aircraft moves on, or be where the nose points while a tug
    // pushes it back. Where it moved at least 5 m more than 45 degrees off the track it reports, the movement is the
    // track, and the last report, if it said the same, was moving this way too. After more than 5 s the straight line
    // says so only if it is about as long as the speed makes it.
    const gap = last ? Math.hypot(r.x - last.x, r.z - last.z) : 0, h = last ? (r.t - last.t) / 1000 : 0;
    if (r.ground && gap >= 5 && (h <= 5 || (r.gs <= PUSH_KT && gap > (last.gs + r.gs) / 2 * KT * h * 0.7))) {
      const moved = bearing(last.x, last.z, r.x, r.z), off = Math.abs(shortest(moved - r.trk));
      if (off > 45) {
        const tail = off > 110 && r.gs <= PUSH_KT;
        if (!last.push && Math.abs(shortest(last.said - r.trk)) < (tail ? 30 : 0.01)) Object.assign(last, tail ? { trk: moved, push: true } : { trk: moved, hdg: moved });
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
    const seen = this.s != null && this.place(this.s);
    if (last) link(this.graph, last, r); else Object.assign(r, { s: 0, goal: 0 });
    this.reports.push(r);
    if (this.reports.length > 12) this.reports.shift();
    // A report can move the path from under an aircraft that had coasted on. It eases across to the new one.
    if (seen) {
      const p = this.place(this.s), o = this.aside, d = Math.hypot(o.x += seen.x - p.x, o.z += seen.z - p.z);
      o.tau = Math.max(1.5, d / (2 + this.v * 0.12));
      if (d > SNAP) this.s = null;
    }
  }

  // Where the reports put the aircraft at `t`: `s` metres along its path, `y` high, at `v` and `vy` m/s, gaining `a` m/s².
  aim(t) {
    const r = this.reports, i = r.findIndex(b => t <= b.t);
    if (i > 0) return between(r[i - 1], r[i], (t - r[i - 1].t) / 1000);
    if (i < 0) return coast(r.at(-1), (t - r.at(-1).t) / 1000);
    const [first] = r, e = (first.t - t) / 1000, v = first.gs * KT;
    return { s: first.goal - v * e, v, a: 0, y: first.ground ? first.y : Math.max(0, first.y - first.vy * e), vy: first.ground ? 0 : first.vy };
  }

  // The point `s` metres along the path, before the first report and past the last one too.
  on(s) {
    const r = this.reports;
    let i = r.length - 1;
    while (i > 0 && r[i].s > s) i--;
    const a = r[i], b = r[i + 1], d = s - a.s;
    if (d < 0) return onWay(a, a.before ??= a.on ? wayOn(this.graph, a.on, a.trk + 180, 2000) : null, d);
    if (!b) return onWay(a, a.after ??= a.on ? wayOn(this.graph, a.on, a.trk, 2000) : null, d);
    const p = onWay(a, a.way, d);
    p.push ||= b.push;
    return a.free ? { ...p, nose: a.hdg + shortest(b.hdg - a.hdg) * d / (b.s - a.s) } : p;
  }

  // Where an aircraft `s` metres along the path is and which way its nose points. The taxiways of the map meet at sharp
  // corners; an aircraft rounds them, at the middle of the stretch from a little behind it to a little ahead, but not
  // round a stop, where it may set off another way.
  place(s) {
    const c = this.on(s);
    let w = c.ground ? 9 : 60, x = 0, z = 0;
    for (const q of this.reports) if (q.ground && q.gs <= 1.5) w = Math.min(w, Math.abs(q.s - s));
    const stretch = [-3, -2, -1, 0, 1, 2, 3].map(i => this.on(s + i * w / 3));
    stretch.forEach((p, i) => { const k = i % 6 ? 1 / 6 : 1 / 12; x += p.x * k; z += p.z * k; });
    const [a, b] = [stretch[0], stretch[6]], trk = Math.hypot(b.x - a.x, b.z - a.z) > w ? bearing(a.x, a.z, b.x, b.z) : c.trk;
    return { x, z, trk, hdg: c.nose ?? (c.push ? trk + 180 : trk) % 360, push: c.push, ground: c.ground };
  }

  at(t) { const g = this.aim(t); return { ...this.place(g.s), y: g.y, speed: g.v }; }

  // Moves the drawn aircraft on by `ms`, to time `t`, and says where it is. After a second or more unseen, as when the
  // page was hidden, it is put straight where the reports have it.
  move(t, ms) {
    const g = this.aim(t);
    let dt = ms / 1000;
    if (this.s == null || dt > 1 || Math.abs(g.s - this.s) > SNAP) dt = 0, Object.assign(this, { s: g.s, v: g.v, a: 0, y: g.y, vy: g.vy, ay: 0, hdg: null, turn: 0, aside: { x: 0, z: 0, vx: 0, vz: 0, tau: 1.5 } });
    const air = this.y > 0, lag = g.s - this.s, lean = g.v * (air ? LEAN_AIR : LEAN) + (lag > 0 ? 1 : 0), most = air ? FLIES : ROLLS;
    const want = Math.max(0, g.v + clamp(lag / 10, -lean, lean));
    this.a += (clamp(g.a + (want - this.v) / 2, -most, most) - this.a) * ease(dt, 0.6);
    this.v = Math.max(0, this.v + this.a * dt);
    if (!this.v) this.a = Math.max(0, this.a);
    this.s += this.v * dt;

    const low = g.y - this.y, rate = g.vy + clamp(low / 6, -1 - Math.abs(g.vy) * 0.25, 1 + Math.abs(g.vy) * 0.25);
    // The flare: the lower it is, the slower it sinks.
    this.ay += (clamp((Math.max(rate, -0.8 - this.y / 4) - this.vy) / 1.2, -PULLS, PULLS) - this.ay) * ease(dt, 0.4);
    this.vy += this.ay * dt;
    this.y += this.vy * dt;
    if (this.y < 0) this.y = this.vy = this.ay = 0;

    const o = this.aside, p = this.place(this.s);
    for (const [k, v] of [['x', 'vx'], ['z', 'vz']]) { o[v] -= (o[k] / o.tau + 2 * o[v]) / o.tau * dt; o[k] += o[v] * dt; }
    this.hdg ??= p.hdg;
    this.turn += (shortest(p.hdg - this.hdg) / SWING - 2 * this.turn) / SWING * dt;
    this.hdg += this.turn * dt;
    return { ...p, x: p.x + o.x, z: p.z + o.z, y: this.y, vy: this.vy, speed: this.v, hdg: this.hdg, turn: this.turn };
  }
}

// The path from report `a` to report `b`, and `goal`, how far along it the aircraft should be by `b`: as far as its speed
// takes it, drawn a little to where `b` puts it, and the more so the longer it went unheard.
function link(graph, a, b) {
  const h = (b.t - a.t) / 1000, went = (a.gs + b.gs) / 2 * KT * h, dx = b.x - a.x, dz = b.z - a.z, gap = Math.hypot(dx, dz);
  const to = bearing(a.x, a.z, b.x, b.z), astray = k => Math.abs(shortest(k - to)) > 60;
  let far = gap;
  // Heard behind where it was: the time is out, or the guess ran ahead, and it waits there. It is not backing up.
  if (went && Math.abs(shortest(to - a.trk)) > 90 && astray(b.trk) && gap < (a.inferred ? 80 : 3 + (a.gs + b.gs) / 2 * KT * 1.5)) { Object.assign(b, { x: a.x, z: a.z, on: a.on }); far = -gap; }
  else {
    a.way = a.on && b.on && wayBetween(graph, a.on, a.trk, b.on, b.trk, gap * 1.7 + 15);
    if (!a.way) {
      const straight = h > CURVE_MAX_GAP || (a.ground && (astray(a.trk) || astray(b.trk)));
      Object.assign(a, { way: straight ? pathOf([[a.x, a.z], [b.x, b.z]]) : curve(a, b, gap), free: !a.ground || gap < 5 });
    }
    far = a.way.length;
  }
  b.s = a.s + (far > 0 ? a.way.length : 0);
  b.goal = a.goal + went + (a.s + far - a.goal - went) * h / (h + 8);
}

// A cubic through both reports along their tracks, so a turn between them is drawn as a turn.
function curve(a, b, gap) {
  const [ux, uz, vx, vz] = [a.trk, b.trk].flatMap(k => [Math.sin(k * DEG) * gap, -Math.cos(k * DEG) * gap]);
  return pathOf(Array.from({ length: 13 }, (_, i) => {
    const s = i / 12, s2 = s * s, s3 = s2 * s, h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = 3 * s2 - 2 * s3, h11 = s3 - s2;
    return [h00 * a.x + h10 * ux + h01 * b.x + h11 * vx, h00 * a.z + h10 * uz + h01 * b.z + h11 * vz];
  }));
}

// `d` metres along `way`, or straight on along the track of `r` without one; below 0, `way` leads back from `r`.
function onWay(r, way, d) {
  const { push, ground } = r, back = d < 0 ? 180 : 0;
  if (!way) return { ...ahead(r, r.trk, d), trk: r.trk, push, ground, nose: r.hdg };
  const p = way.at(Math.abs(d)), over = Math.abs(d) - way.length;
  return { ...(over > 0 ? ahead(way.at(way.length), p.trk, over) : { x: p.x, z: p.z }), trk: (p.trk + back) % 360, push, ground };
}
const ahead = ({ x, z }, trk, d) => ({ x: x + Math.sin(trk * DEG) * d, z: z - Math.cos(trk * DEG) * d });

// `e` seconds after report `a`, on the way to report `b`. It leaves the ground and meets it at the climb it reports in the
// air, not on a slope from one report to the next.
function between(a, b, e) {
  const h = (b.t - a.t) / 1000, k = e / h, va = a.gs * KT, vb = b.gs * KT;
  const went = va * e + (vb - va) * e * k / 2, rest = b.goal - a.goal - (va + vb) / 2 * h;
  const p = { s: a.goal + went + rest * k, v: va + (vb - va) * k, a: (vb - va) / h, y: a.y + (b.y - a.y) * k, vy: a.vy + (b.vy - a.vy) * k };
  if (a.ground && !b.ground && b.vy > 0) Object.assign(p, { y: Math.max(a.y, b.y - b.vy * (h - e)) }, { vy: b.y - b.vy * (h - e) > a.y ? b.vy : 0 });
  else if (!a.ground && b.ground && a.vy < 0) Object.assign(p, { y: Math.max(b.y, a.y + a.vy * e) }, { vy: a.y + a.vy * e > b.y ? a.vy : 0 });
  else if (a.ground && b.ground) p.vy = 0;
  return p;
}

// Slowing by `brake` m/s² from `v` after `e` seconds: how far it went, and its speed.
const slowing = (v, brake, e) => { const t = Math.min(e, v / brake); return { d: v * t - brake * t * t / 2, v: v - brake * t, a: t < e || !v ? 0 : -brake }; };

// Receivers lose most arrivals just before touchdown, so a descent that reaches the ground is a landing: the aircraft
// touches down there and rolls out along its track instead of flying on past the airport.
// ponytail: any descent that meets the ground before the page drops the aircraft counts, wherever it is.
function coast(r, e) {
  const v = r.gs * KT, full = r.ground ? GROUND_FULL : r.vy < 0 ? r.y / -r.vy : Infinity;
  if (e < full) {
    const vy = r.ground || (r.vy > 0 && e > 30) ? 0 : r.vy;
    return { s: r.goal + v * e, v, a: 0, y: r.ground ? r.y : r.y + r.vy * (r.vy < 0 ? e : Math.min(e, 30)), vy };
  }
  const roll = slowing(v, r.ground ? Math.max(1, v / 30) : BRAKE, e - full);
  return { s: r.goal + v * full + roll.d, v: roll.v, a: roll.a, y: r.ground ? r.y : 0, vy: 0 };
}
