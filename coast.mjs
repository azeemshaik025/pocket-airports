// OSM does not map the sea as an area: it draws the coastline as lines with the land on their left. Cut to the baked
// box, each line enters and leaves through its edge; walking clockwise round the edge from where one leaves to where
// the next enters closes the sea on their right. Lines and the result are [lon, lat]; box is [south, west, north, east].
// ponytail: an island wholly inside the box is skipped, which would need a hole in the sea; none near BOM.
export function sea(lines, [y0, x0, y1, x1]) {
  const W = x1 - x0, H = y1 - y0, P = 2 * (W + H), EPS = 1e-9;
  // Distance clockwise round the edge from the north-west corner.
  const along = ([x, y]) => (Math.abs(y - y1) < EPS ? x - x0 : Math.abs(x - x1) < EPS ? W + y1 - y : Math.abs(y - y0) < EPS ? W + H + x1 - x : 2 * W + H + y - y0);
  const corners = [[0, [x0, y1]], [W, [x1, y1]], [W + H, [x1, y0]], [2 * W + H, [x0, y0]]];

  const pieces = [];
  for (const line of lines) {
    let cur = null;
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], [bx, by] = line[i], dx = bx - ax, dy = by - ay;
      let t0 = 0, t1 = 1, inside = true;
      for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
        if (p === 0) { if (q < 0) inside = false; continue; }
        const r = q / p;
        if (p < 0) { if (r > t1) inside = false; else t0 = Math.max(t0, r); } else if (r < t0) inside = false; else t1 = Math.min(t1, r);
      }
      if (!inside) { cur = null; continue; }
      const at = t => [ax + dx * t, ay + dy * t];
      if (!cur || t0 > 0) pieces.push(cur = [at(t0)]);
      cur.push(at(t1));
      if (t1 < 1) cur = null;
    }
  }
  const open = pieces.filter(p => p.length > 1 && [p[0], p.at(-1)].every(([x, y]) => Math.min(Math.abs(x - x0), Math.abs(x - x1), Math.abs(y - y0), Math.abs(y - y1)) < EPS))
    .map(points => ({ points, in: along(points[0]), out: along(points.at(-1)) }));

  const seas = [], used = new Set();
  for (const start of open) {
    if (used.has(start)) continue;
    const ring = [];
    for (let p = start; ;) {
      used.add(p);
      ring.push(...p.points);
      const gap = q => (q.in - p.out + P) % P;
      const next = open.filter(q => q === start || !used.has(q)).reduce((a, b) => (gap(b) < gap(a) ? b : a));
      ring.push(...corners.filter(([t]) => (t - p.out + P) % P < gap(next)).sort(([a], [b]) => (a - p.out + P) % P - (b - p.out + P) % P).map(([, c]) => c));
      if (next === start) break;
      p = next;
    }
    seas.push([...ring, ring[0]]);
  }
  return seas;
}
