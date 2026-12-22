// Which stands scenery.js fills, and with what. The same airport always gets the same aircraft in the same places.
import { dimsOf } from './types.js';
import { standsOf, taxiGraph, onMark } from './stands.js';

// Who parks where: [type, airline, weight].
const NARROW = {
  del: [['A20N', 'IGO', 30], ['A21N', 'IGO', 14], ['A20N', 'AIC', 16], ['A21N', 'AIC', 8], ['B38M', 'AXB', 8], ['B38M', 'AKJ', 5], ['B738', 'SEJ', 5], ['A320', 'AFG', 1]],
  bom: [['A20N', 'IGO', 28], ['A21N', 'IGO', 14], ['A20N', 'AIC', 14], ['A21N', 'AIC', 8], ['B38M', 'AKJ', 10], ['B38M', 'AXB', 8], ['B738', 'SEJ', 5], ['A320', 'ABY', 2]],
  blr: [['A20N', 'IGO', 34], ['A21N', 'IGO', 14], ['A20N', 'AIC', 10], ['B38M', 'AXB', 14], ['B38M', 'AKJ', 10], ['B738', 'SEJ', 3], ['A320', 'ABY', 1]],
};
const WIDE = {
  del: [['B788', 'AIC', 8], ['A359', 'AIC', 3], ['B77W', 'AIC', 4], ['B77W', 'UAE', 2], ['B788', 'QTR', 1], ['B789', 'BAW', 1], ['A359', 'DLH', 1], ['A359', 'SIA', 1], ['B789', 'ETD', 1], ['B789', 'JAL', 1]],
  bom: [['B788', 'AIC', 6], ['B77W', 'AIC', 4], ['B77W', 'UAE', 3], ['A359', 'QTR', 1], ['B789', 'BAW', 1], ['A359', 'SIA', 1], ['B789', 'ETD', 1], ['A333', 'THY', 1]],
  blr: [['B788', 'AIC', 4], ['B77W', 'UAE', 2], ['A359', 'SIA', 1], ['B789', 'BAW', 1], ['A359', 'DLH', 1], ['B789', 'JAL', 1]],
};
const SMALL = [['AT76', 'IGO', 5], ['AT76', 'LLR', 2]];
const FULL = 0.74;

function random(seed) {
  return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
}

export function parkedAt(airport, code) {
  const rnd = random(20261), pick = list => { let n = rnd() * list.reduce((s, x) => s + x[2], 0); return list.find(x => (n -= x[2]) < 0); };
  const stands = standsOf(airport, taxiGraph(airport)).filter(s => s.entry.d <= 150), parked = [];
  for (const s of stands) {
    if (rnd() > FULL) continue;
    const gap = Math.min(80, ...stands.filter(o => o !== s).map(o => Math.hypot(o.x - s.x, o.z - s.z)));
    const [type, airline] = pick(gap > 58 && rnd() < 0.6 ? WIDE[code] : gap < 34 ? SMALL : NARROW[code]);
    const dims = dimsOf(type), [x, z] = onMark(s, dims[0], s.hdg);
    if (parked.some(p => Math.hypot(p.x - x, p.z - z) < (p.dims[1] + dims[1]) / 2 + 1)) continue;
    parked.push({ x, z, hdg: s.hdg, dims, airline });
  }
  return parked;
}
