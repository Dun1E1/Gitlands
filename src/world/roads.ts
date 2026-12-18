/**
 * Street networks (pure logic, no three.js): inside an open region, roads run along the borders
 * between its sub-regions' layout cells — exactly the gaps the terrain leaves between them.
 * Cars and walking villagers move along the resulting graph.
 */
import { distToBoundary, type Poly, type Pt } from "../lib/geometry";

export interface RoadGraph {
  nodes: Pt[];
  /** Undirected edges as node index pairs, with their length. */
  edges: Array<{ a: number; b: number; len: number }>;
  /** Edge ids touching each node. */
  adj: number[][];
  /** Road width (world units). */
  width: number;
  /** Sum of edge lengths. */
  length: number;
}

/**
 * Build the street graph for sibling cells that tile `inner`. Edges lying on the `inner`
 * boundary are skipped (that's the coast of the region, not a street between neighbours), and
 * T-junctions (one long cell side against two neighbours, common with treemaps) are split.
 */
export function buildRoadGraph(cells: Poly[], inner: Poly, width: number, snapRatio = 0.05): RoadGraph {
  const eps = Math.max(1e-6, width * snapRatio);
  const nodes: Pt[] = [];
  const grid = new Map<string, number[]>();
  const cellKey = (x: number, y: number) => `${Math.round(x / eps)},${Math.round(y / eps)}`;
  const nodeOf = (p: Pt): number => {
    const cx = Math.round(p[0] / eps);
    const cy = Math.round(p[1] / eps);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (Math.hypot(nodes[i][0] - p[0], nodes[i][1] - p[1]) <= eps) return i;
    nodes.push([p[0], p[1]]);
    const k = cellKey(p[0], p[1]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(nodes.length - 1);
    return nodes.length - 1;
  };

  // Candidate segments: every cell side that isn't on the region's own boundary.
  const segs: Array<[number, number]> = [];
  for (const cell of cells) {
    for (let i = 0; i < cell.length; i++) {
      const p = cell[i];
      const q = cell[(i + 1) % cell.length];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= eps) continue;
      const mid: Pt = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const onCoast = distToBoundary(mid, inner) <= eps * 2 && distToBoundary(p, inner) <= eps * 2 && distToBoundary(q, inner) <= eps * 2;
      if (onCoast) continue;
      segs.push([nodeOf(p), nodeOf(q)]);
    }
  }

  // Split at T-junctions, then deduplicate (each shared side comes from both neighbours).
  const seen = new Set<string>();
  const edges: RoadGraph["edges"] = [];
  const addEdge = (a: number, b: number) => {
    if (a === b) return;
    const k = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seen.has(k)) return;
    seen.add(k);
    edges.push({ a, b, len: Math.hypot(nodes[b][0] - nodes[a][0], nodes[b][1] - nodes[a][1]) });
  };
  for (const [a, b] of segs) {
    const pa = nodes[a];
    const pb = nodes[b];
    const dx = pb[0] - pa[0];
    const dy = pb[1] - pa[1];
    const L2 = dx * dx + dy * dy;
    const inner: Array<{ t: number; i: number }> = [];
    for (let i = 0; i < nodes.length; i++) {
      if (i === a || i === b) continue;
      const t = ((nodes[i][0] - pa[0]) * dx + (nodes[i][1] - pa[1]) * dy) / L2;
      if (t <= 0 || t >= 1) continue;
      const px = pa[0] + t * dx - nodes[i][0];
      const py = pa[1] + t * dy - nodes[i][1];
      if (Math.hypot(px, py) <= eps) inner.push({ t, i });
    }
    inner.sort((x, y) => x.t - y.t);
    let prev = a;
    for (const { i } of inner) {
      addEdge(prev, i);
      prev = i;
    }
    addEdge(prev, b);
  }

  const adj: number[][] = nodes.map(() => []);
  edges.forEach((e, i) => {
    adj[e.a].push(i);
    adj[e.b].push(i);
  });
  return { nodes, edges, adj, width, length: edges.reduce((s, e) => s + e.len, 0) };
}

/** Something moving along a road graph: on edge `edge`, heading from `from` to the other end. */
export interface Agent {
  edge: number;
  from: number;
  /** Distance travelled along the edge. */
  s: number;
  speed: number;
  /** Seconds left to wait (villagers pause now and then). */
  wait: number;
}

const other = (g: RoadGraph, edge: number, node: number) => (g.edges[edge].a === node ? g.edges[edge].b : g.edges[edge].a);

export function spawnAgent(g: RoadGraph, rnd: () => number, speed: number): Agent | null {
  if (!g.edges.length) return null;
  const edge = Math.floor(rnd() * g.edges.length);
  const e = g.edges[edge];
  return { edge, from: rnd() < 0.5 ? e.a : e.b, s: rnd() * e.len, speed: speed * (0.75 + rnd() * 0.5), wait: 0 };
}

/** Advance along the graph; at a junction pick another street (U-turn only at dead ends). */
export function stepAgent(g: RoadGraph, a: Agent, dt: number, rnd: () => number): void {
  if (a.wait > 0) {
    a.wait = Math.max(0, a.wait - dt);
    return;
  }
  a.s += a.speed * dt;
  let guard = 0;
  while (a.s >= g.edges[a.edge].len && guard++ < 32) {
    a.s -= g.edges[a.edge].len;
    const node = other(g, a.edge, a.from);
    const choices = g.adj[node].filter((e) => e !== a.edge);
    const next = choices.length ? choices[Math.floor(rnd() * choices.length)] : a.edge;
    a.from = node;
    a.edge = next;
  }
  if (guard >= 32) a.s = 0;
}

/**
 * World position (x, z) and heading of an agent, shifted sideways by `offset` (positive = to
 * the right of the direction of travel, so traffic keeps right).
 */
export function agentPose(g: RoadGraph, a: Agent, offset: number): { x: number; z: number; dx: number; dz: number } {
  const e = g.edges[a.edge];
  const p = g.nodes[a.from];
  const q = g.nodes[other(g, a.edge, a.from)];
  const len = e.len || 1;
  const dx = (q[0] - p[0]) / len;
  const dz = (q[1] - p[1]) / len;
  const t = Math.min(a.s, len);
  // right = forward × up = (-dz, dx) in the x/z plane
  return { x: p[0] + dx * t - dz * offset, z: p[1] + dz * t + dx * offset, dx, dz };
}
