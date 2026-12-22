// The taxiway network and how each stand is entered, shared by the server's choice of stand and the painted lead-in lines.
export const bearing = (ax, az, bx, bz) => (Math.atan2(bx - ax, -(bz - az)) * 180 / Math.PI + 360) % 360;

export function taxiGraph(airport) {
  const nodes = [], adj = [], edges = [], ids = new Map();
  const id = ([x, z]) => {
    const k = `${x},${z}`;
    if (!ids.has(k)) { ids.set(k, nodes.length); nodes.push([x, z]); adj.push([]); }
    return ids.get(k);
  };
  for (const { line } of [...airport.taxiways, ...airport.runways]) for (let i = 1; i < line.length; i++) {
    const a = id(line[i - 1]), b = id(line[i]);
    if (a === b) continue;
    const len = Math.hypot(nodes[b][0] - nodes[a][0], nodes[b][1] - nodes[a][1]);
    adj[a].push([b, len]); adj[b].push([a, len]);
    edges.push({ a, b, len, trk: bearing(...nodes[a], ...nodes[b]) });
  }
  return { nodes, adj, edges };
}

const off = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// The point of the network nearest (x, z); given a track, only along taxiways within 40 degrees of it, either way.
export function onGraph(g, x, z, trk) {
  let best = null;
  g.edges.forEach((e, i) => {
    if (trk != null && Math.abs(off(e.trk, trk) - 90) < 50) return;
    const [ax, az] = g.nodes[e.a], [bx, bz] = g.nodes[e.b];
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (e.len * e.len)));
    const px = ax + t * (bx - ax), pz = az + t * (bz - az), d = Math.hypot(x - px, z - pz);
    if (!best || d < best.d) best = { edge: i, t, x: px, z: pz, d };
  });
  return best;
}

// The end of its edge an aircraft on the network moves toward.
export const headed = (g, on, trk) => (off(g.edges[on.edge].trk, trk) < 90 ? 'b' : 'a');

// Shortest taxi distances from `from`, moving off its edge only the way the aircraft faces when it was moving and never
// turning back along the edge it came in on: an airliner cannot turn round on a taxiway. Nothing past `limit` is searched.
// ponytail: linear scan of the open set, fine for a few thousand nodes and a handful of arrivals a minute.
export function distances(g, from, ahead, limit = Infinity) {
  const e = g.edges[from.edge], size = g.nodes.length;
  const dist = new Float64Array(size).fill(Infinity), prev = new Int32Array(size).fill(-1), back = new Int32Array(size).fill(-1);
  const open = [];
  const seed = (n, d, b) => { dist[n] = d; back[n] = b; open.push(n); };
  if (ahead !== 'a') seed(e.b, (1 - from.t) * e.len, e.a);
  if (ahead !== 'b') seed(e.a, from.t * e.len, e.b);
  while (open.length) {
    let k = 0;
    for (let i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[k]]) k = i;
    const n = open[k];
    open[k] = open.at(-1); open.pop();
    for (const [m, w] of g.adj[n]) if (m !== back[n] && dist[n] + w < Math.min(dist[m], limit)) {
      if (dist[m] === Infinity) open.push(m);
      dist[m] = dist[n] + w; prev[m] = n; back[m] = n;
    }
  }
  return { dist, prev, back };
}

// The shortest way on to `to`, a point of the network: its length `d`, and the node `n` it arrives by, -1 for straight
// along one edge without a detour through a junction.
export function reach(g, { dist, back }, from, ahead, to) {
  const e = g.edges[to.edge], ways = [];
  if (back[e.a] !== e.b) ways.push({ n: e.a, d: dist[e.a] + to.t * e.len });
  if (back[e.b] !== e.a) ways.push({ n: e.b, d: dist[e.b] + (1 - to.t) * e.len });
  if (to.edge === from.edge && (ahead !== 'b' || to.t >= from.t) && (ahead !== 'a' || to.t <= from.t)) ways.push({ n: -1, d: Math.abs(to.t - from.t) * e.len });
  return ways.reduce((a, b) => (b.d < a.d ? b : a), { n: -1, d: Infinity });
}

export function nodesTo(g, { prev }, n) {
  const nodes = [];
  for (; n !== -1; n = prev[n]) nodes.unshift(g.nodes[n]);
  return nodes;
}

// A line of points as somewhere to be `s` metres along, and which way it runs there.
export function pathOf(points) {
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return {
    length: along.at(-1),
    at(s) {
      let i = 1;
      while (i < points.length - 1 && along[i] < s) i++;
      const [ax, az] = points[i - 1], [bx, bz] = points[i], k = Math.min(1, (s - along[i - 1]) / ((along[i] - along[i - 1]) || 1));
      return { x: ax + (bx - ax) * k, z: az + (bz - az) * k, trk: bearing(ax, az, bx, bz) };
    },
  };
}

// The taxiways from one point of the network to another, leaving on `trk` and arriving on `end`, or null if that takes
// more than `limit` metres.
export function wayBetween(g, from, trk, to, end, limit) {
  const ahead = headed(g, from, trk), search = distances(g, from, ahead, limit), { n, d } = reach(g, search, from, ahead, to);
  if (d > limit || d < 1) return null;
  const path = pathOf([[from.x, from.z], ...nodesTo(g, search, n), [to.x, to.z]]);
  return off(path.at(d).trk, end) < 90 ? path : null;
}

// Straight on along the taxiways for up to `dist` metres: the gentlest turn at each junction, and none over 60 degrees.
export function wayOn(g, on, trk, dist) {
  const e = g.edges[on.edge], toB = headed(g, on, trk) === 'b', points = [[on.x, on.z]];
  let back = toB ? e.a : e.b, n = toB ? e.b : e.a, run = toB ? e.trk : (e.trk + 180) % 360, left = dist;
  for (;;) {
    left -= Math.hypot(g.nodes[n][0] - points.at(-1)[0], g.nodes[n][1] - points.at(-1)[1]);
    points.push(g.nodes[n]);
    if (left <= 0) break;
    const turn = m => off(bearing(...g.nodes[n], ...g.nodes[m]), run);
    const next = g.adj[n].map(([m]) => m).filter(m => m !== back && turn(m) < 60).sort((a, b) => turn(a) - turn(b))[0];
    if (next == null) break;
    run = bearing(...g.nodes[n], ...g.nodes[next]); back = n; n = next;
  }
  return pathOf(points);
}

// The building wall nearest a point within 200 m, as distance and the wall's direction.
function wallNear(boxes, x, z) {
  let best = { d: 200, ex: 1, ez: 0 };
  for (const { outer, x0, x1, z0, z1 } of boxes) {
    if (x1 < x - best.d || x0 > x + best.d || z1 < z - best.d || z0 > z + best.d) continue;
    for (let i = 1; i < outer.length; i++) {
      const [ax, az] = outer[i - 1], [bx, bz] = outer[i];
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (len * len))), d = Math.hypot(x - ax - t * dx, z - az - t * dz);
      if (d < best.d) best = { d, ex: dx / len, ez: dz / len };
    }
  }
  return best;
}

// Each jet bridge as the rotunda on a building wall and the cab out on the apron: whichever end is nearer a wall.
export function bridgesOf(airport) {
  const boxes = (airport.buildings ?? []).map(({ outer }) => {
    const xs = outer.map(p => p[0]), zs = outer.map(p => p[1]);
    return { outer, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  });
  return (airport.jetways ?? []).map(({ line }) => {
    let [rotunda, cab] = [line[0], line.at(-1)], wall = wallNear(boxes, ...rotunda);
    const other = wallNear(boxes, ...cab);
    if (other.d < wall.d) [rotunda, cab, wall] = [cab, rotunda, other];
    return { rotunda, cab, wall };
  });
}

// OSM maps more jet bridges than stands. A bridge with no stand at it gets one: nose square to the wall it hangs from
// and an A320's forward door, on the side the bridge comes from, at the cab. The door is level with the nose wheel,
// which is what a stand marks, and 4.3 m out from the middle of the fuselage.
function bridgeStands(airport) {
  const made = [];
  for (const { rotunda: [rx, rz], cab: [cx, cz], wall } of bridgesOf(airport)) {
    let nx = -wall.ez, nz = wall.ex;
    if ((cx - rx) * nx + (cz - rz) * nz < 0) { nx = -nx; nz = -nz; }
    const dx = -nx, dz = -nz;
    let lx = dz, lz = -dx;
    if ((rx - cx) * lx + (rz - cz) * lz < 0) { lx = -lx; lz = -lz; }
    const x = Math.round((cx - lx * 4.3) * 10) / 10, z = Math.round((cz - lz * 4.3) * 10) / 10;
    if ([...airport.stands, ...made].some(s => Math.hypot(s.x - x, s.z - z) < 25)) continue;
    made.push({ ref: '', x, z, hdg: Math.round(bearing(0, 0, dx, dz) * 10) / 10 });
  }
  return made;
}

// A stand mark is where the nose wheel stops, about 5 m behind the nose; aircraft are placed by their middle.
export function onMark(s, length, hdg) {
  const back = length / 2 - 5, rad = hdg * Math.PI / 180;
  return [s.x - Math.sin(rad) * back, s.z + Math.cos(rad) * back];
}

// With no direction in OSM a stand's nose points away from the taxilane the aircraft rolls in from.
export const standsOf = (airport, g) => [...airport.stands, ...bridgeStands(airport)].map(s => {
  const entry = onGraph(g, s.x, s.z);
  return { ...s, entry, known: s.hdg != null, hdg: s.hdg ?? bearing(entry.x, entry.z, s.x, s.z) };
});
