// Which jet bridge serves which aircraft door. A door is offered on both sides of the fuselage under one key, since a
// parked heading read off ADS-B can be wrong; the side nearer a bridge wins. Bridges and doors pair nearest first.
// A door: { key, x, z, ... }. A bridge: { rx, rz } its rotunda, { cx, cz } its cab at rest, `rest` the tunnel's length.
export function assign(doors, bridges) {
  const pairs = [];
  for (const d of doors) bridges.forEach((b, i) => {
    const fromRest = Math.hypot(d.x - b.cx, d.z - b.cz), reach = Math.hypot(d.x - b.rx, d.z - b.rz);
    if (fromRest < 45 && reach > 8 && reach < b.rest * 1.8 + 12) pairs.push([fromRest, d, i]);
  });
  pairs.sort((a, b) => a[0] - b[0]);
  const served = new Map(), docked = new Set();
  for (const [, d, i] of pairs) if (!served.has(i) && !docked.has(d.key)) { served.set(i, d); docked.add(d.key); }
  return served;
}
