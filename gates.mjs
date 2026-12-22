// Which stand each aircraft is on. Delhi's receivers lose most arrivals somewhere between the runway and the gate, and
// many crews switch the transponder off on stand, so few aircraft are ever heard stopping. An arrival unheard on the
// ground for STALE_S is drawn taxiing on along the taxiways to the nearest free stand that fits it, by taxi distance
// so one ahead of it, and parked there until it is heard somewhere else or PARK_KEEP_MS passes.
import { dimsOf } from './public/types.js';
import { taxiGraph, onGraph, standsOf, onMark, headed, distances, reach, nodesTo, pathOf } from './public/stands.js';

export const STALE_S = 15;
const PARK_KEEP_MS = 12 * 3600_000;
const KT = 0.5144;
const TAXI = 7.5, ROLL_IN = 2, ROLL_IN_M = 40;
// OSM stand positions are a few metres out, so neighbours may sit this much closer than their wingtips allow.
const SLACK = 3;

const spanOf = a => dimsOf(a.type, a.cat)[1];
const lengthOf = a => dimsOf(a.type, a.cat)[0];
const parks = a => !['vehicle', 'heli'].includes(dimsOf(a.type, a.cat)[3]);

// A path walked at taxi speed and rolled in slowly over the last ROLL_IN_M.
function walk(points) {
  const path = pathOf(points), total = path.length, slow = Math.max(0, total - ROLL_IN_M), end = slow / TAXI + (total - slow) / ROLL_IN;
  return seconds => {
    const s = seconds < slow / TAXI ? seconds * TAXI : Math.min(total, slow + (seconds - slow / TAXI) * ROLL_IN);
    return { ...path.at(s), speed: s < slow ? TAXI : ROLL_IN, done: seconds >= end };
  };
}

export class Gates {
  plans = new Map();
  heard = new Map();

  constructor(airport, parked = []) {
    this.graph = taxiGraph(airport);
    this.parked = new Map(parked);
    const stands = standsOf(airport, this.graph);
    this.stands = stands.map(s => ({ ...s, cap: Math.min(...stands.filter(o => o !== s).map(o => Math.hypot(o.x - s.x, o.z - s.z))) + 10 }));
  }

  standAt(x, z, max) {
    let best = null, bestD = max;
    for (const s of this.stands) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bestD) { best = s; bestD = d; }
    }
    return best;
  }

  park(a, s, t) {
    for (const [hex, p] of this.parked) if (hex !== a.hex && p.sx === s.x && p.sz === s.z) this.parked.delete(hex);
    const trk = a.inferred || s.known ? s.hdg : a.trk, [x, z] = onMark(s, lengthOf(a), trk);
    this.parked.set(a.hex, { ...a, x, z, sx: s.x, sz: s.z, trk, stand: s.ref, gs: 0, t, seenAt: t });
  }

  // Wingtip clearance against every parked or stopped aircraft and every stand another arrival is taxiing to.
  fits(s, span, live, hex) {
    if (span > s.cap) return false;
    const taken = [
      ...[...this.parked.values()].filter(p => p.hex !== hex),
      ...live.filter(a => a.ground && a.gs < 3 && a.hex !== hex),
      ...[...this.plans.values()].filter(p => p && p.hex !== hex).map(p => ({ ...p.stand, type: p.type, cat: p.cat })),
    ];
    return taken.every(o => Math.hypot(o.x - s.x, o.z - s.z) >= (span + spanOf(o)) / 2 - SLACK);
  }

  plan(a, live) {
    const g = this.graph, from = onGraph(g, a.x, a.z), ahead = a.gs < 1 ? null : headed(g, from, a.trk);
    const search = distances(g, from, ahead);
    let best = null;
    for (const s of this.stands) {
      if (!this.fits(s, spanOf(a), live, a.hex)) continue;
      const way = reach(g, search, from, ahead, s.entry);
      if (way.d < (best?.d ?? Infinity)) best = { s, ...way };
    }
    if (!best) return null;
    const nodes = nodesTo(g, search, best.n), { s } = best, rad = s.hdg * Math.PI / 180;
    const lead = s.known ? [[s.x - Math.sin(rad) * ROLL_IN_M, s.z + Math.cos(rad) * ROLL_IN_M]] : [];
    const path = [[a.x, a.z], ...nodes, [s.entry.x, s.entry.z], ...lead, onMark(s, lengthOf(a), s.hdg)];
    return { hex: a.hex, type: a.type, cat: a.cat, stand: s, at: walk(path.filter((p, i) => !i || Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) > 0.5)) };
  }

  // Where an arrival that has gone quiet on the ground is now, or null once it is parked or is not an arrival.
  taxiing(h, live, now) {
    const a = h.a;
    if (!h.air || !a.ground || this.parked.has(a.hex) || !parks(a)) return null;
    if (!this.plans.has(a.hex)) this.plans.set(a.hex, this.plan(a, live));
    const plan = this.plans.get(a.hex);
    if (!plan) return null;
    const at = plan.at((now - a.t) / 1000);
    if (at.done) {
      this.plans.delete(a.hex);
      this.park({ ...a, inferred: true }, plan.stand, now);
      return null;
    }
    return { ...a, x: Math.round(at.x), z: Math.round(at.z), trk: at.trk, gs: at.speed / KT, t: now, inferred: true };
  }

  // Takes this poll's aircraft, each with `t` when its position was heard, and returns what to draw as live.
  update(reports, now) {
    const live = [], present = new Set(reports.map(a => a.hex));
    for (const a of reports) {
      const h = { air: this.heard.get(a.hex)?.air || !a.ground, a };
      this.heard.set(a.hex, h);
      if (!a.ground) {
        this.plans.delete(a.hex);
        if (a.alt > 1500) this.parked.delete(a.hex);
        live.push(a);
      } else if (now - a.t < STALE_S * 1000) {
        this.plans.delete(a.hex);
        const p = this.parked.get(a.hex);
        if (p && Math.hypot(p.x - a.x, p.z - a.z) > 30) this.parked.delete(a.hex);
        // Only a stopped aircraft is parked: snapping a slow taxi to a stand it passes would yank it sideways.
        if (a.gs < 0.5 && parks(a)) { const s = this.standAt(a.x, a.z, 25); if (s) this.park(a, s, a.t); }
        live.push(a);
      } else {
        const shown = this.taxiing(h, reports, now);
        if (shown) live.push(shown);
        else if (!this.parked.has(a.hex)) live.push(a);
      }
    }
    for (const [hex, h] of this.heard) {
      if (present.has(hex)) continue;
      const shown = this.taxiing(h, reports, now);
      if (shown) live.push(shown);
      else if (!this.plans.get(hex) && now - h.a.t > 120_000) { this.heard.delete(hex); this.plans.delete(hex); }
    }
    for (const [hex, p] of this.parked) if (p.seenAt < now - PARK_KEEP_MS) this.parked.delete(hex);
    return live;
  }
}
