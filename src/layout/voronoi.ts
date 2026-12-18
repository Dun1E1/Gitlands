/** Weighted Voronoi treemap, one level at a time inside a convex parent polygon (§7.2). */
import { voronoiMapSimulation } from "d3-voronoi-map";
import { weightedVoronoi } from "d3-weighted-voronoi";
import { LAYOUT } from "../config";
import { area, bbox, clipConvex, centroid, pointInPolygon, rectPoly, toCCW, toD3Orientation, type Poly, type Pt } from "../lib/geometry";
import { rngFor } from "../lib/prng";
import type { Seed } from "./types";

export interface Item {
  id: string;
  weight: number;
  seed?: Seed;
}

export interface Site {
  cell: Poly;
  x: number;
  y: number;
  /** Final power weight. */
  weight: number;
}

/** Deterministic point inside a convex polygon, from the item's id. */
export function hashedPoint(id: string, clip: Poly): Pt {
  const b = bbox(clip);
  const rnd = rngFor("site:" + id);
  for (let i = 0; i < 64; i++) {
    const p: Pt = [b.minX + rnd() * (b.maxX - b.minX), b.minY + rnd() * (b.maxY - b.minY)];
    if (pointInPolygon(p, clip)) return p;
  }
  return centroid(clip);
}

type D3Poly = Pt[] & { site: { x: number; y: number; weight: number; originalObject: unknown } };

/** Largest relative area error of a set of cells against the items' weights. */
export function maxAreaError(cells: Map<string, Site>, items: Item[]): number {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let totalArea = 0;
  for (const c of cells.values()) totalArea += area(c.cell);
  let worst = 0;
  for (const it of items) {
    const c = cells.get(it.id);
    if (!c) return Infinity;
    worst = Math.max(worst, Math.abs(area(c.cell) / totalArea / (it.weight / total) - 1));
  }
  return worst;
}

/**
 * Warm start: the power diagram of the previous sites (relative positions mapped into the
 * new clip, weights scaled by its area). Kept as-is when it already fits the new weights.
 */
function warmDiagram(clip: Poly, items: Item[]): Map<string, Site> | null {
  if (!items.every((i) => i.seed && i.seed.w > 0)) return null;
  const b = bbox(clip);
  const clipArea = area(clip);
  const sites = items.map((i) => ({
    id: i.id,
    x: b.minX + i.seed!.u * (b.maxX - b.minX),
    y: b.minY + i.seed!.v * (b.maxY - b.minY),
    weight: i.seed!.w * clipArea,
  }));
  if (!sites.every((s) => pointInPolygon([s.x, s.y], clip))) return null;
  try {
    const polys = weightedVoronoi().clip(toD3Orientation(clip))(sites) as D3Poly[];
    const out = new Map<string, Site>();
    for (const p of polys) {
      const s = p.site.originalObject as { id: string; x: number; y: number; weight: number };
      out.set(s.id, { cell: toCCW(p.map((q) => [q[0], q[1]] as Pt)), x: s.x, y: s.y, weight: s.weight });
    }
    return out.size === items.length ? out : null;
  } catch {
    return null;
  }
}

export function voronoiLevel(clip: Poly, items: Item[], key: string): Map<string, Site> {
  const out = new Map<string, Site>();
  const clipD3 = toD3Orientation(clip);
  if (items.length === 0) return out;
  if (items.length === 1) {
    const c = centroid(clip);
    out.set(items[0].id, { cell: toCCW(clip), x: c[0], y: c[1], weight: 0 });
    return out;
  }
  const sorted = [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const b = bbox(clip);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  const clipArea = area(clip);

  const initial = (d: Item): Pt => {
    if (d.seed) {
      const p: Pt = [b.minX + d.seed.u * w, b.minY + d.seed.v * h];
      if (pointInPolygon(p, clip)) return p;
    }
    return hashedPoint(d.id, clip);
  };
  // Two sites at the exact same spot break the power diagram: nudge duplicates.
  const used = new Set<string>();
  const positions = new Map<string, Pt>();
  for (const d of sorted) {
    let p = initial(d);
    const rnd = rngFor("dup:" + d.id);
    for (let k = 0; used.has(p[0].toFixed(6) + "," + p[1].toFixed(6)) && k < 16; k++) {
      const q: Pt = [p[0] + (rnd() - 0.5) * w * 0.01, p[1] + (rnd() - 0.5) * h * 0.01];
      if (pointInPolygon(q, clip)) p = q;
    }
    used.add(p[0].toFixed(6) + "," + p[1].toFixed(6));
    positions.set(d.id, p);
  }
  const hasSeeds = sorted.some((d) => d.seed);
  if (hasSeeds) {
    const warm = warmDiagram(clip, sorted);
    if (warm && maxAreaError(warm, sorted) <= LAYOUT.voronoi.warmTolerance) return warm;
  }

  const sim = voronoiMapSimulation(sorted)
    .weight((d: Item) => d.weight)
    .clip(clipD3)
    .convergenceRatio(LAYOUT.voronoi.convergenceRatio)
    .maxIterationCount(LAYOUT.voronoi.maxIterations)
    .minWeightRatio(LAYOUT.voronoi.minWeightRatio)
    .prng(rngFor("voronoi:" + key))
    .initialPosition((d: Item) => positions.get(d.id)!);
  if (hasSeeds) {
    const meanW = clipArea / sorted.length / 20;
    sim.initialWeight((d: Item) => (d.seed && d.seed.w > 0 ? d.seed.w * clipArea : meanW));
  }
  sim.stop();
  let state = sim.state();
  while (!state.ended) {
    sim.tick();
    state = sim.state();
  }
  for (const poly of state.polygons as D3Poly[]) {
    if (!poly) continue;
    const item = (poly.site.originalObject as { data: { originalData: Item } }).data.originalData;
    const cell = toCCW(poly.map((p) => [p[0], p[1]] as Pt));
    out.set(item.id, { cell, x: poly.site.x, y: poly.site.y, weight: poly.site.weight });
  }
  // Items the solver dropped (vanishing weight) get a tiny cell around their site.
  for (const d of sorted) {
    if (out.has(d.id)) continue;
    const p = positions.get(d.id)!;
    const r = Math.sqrt((clipArea * d.weight) / sorted.reduce((s, x) => s + x.weight, 0)) / 2;
    const cell = clipConvex(rectPoly(p[0] - r, p[1] - r, p[0] + r, p[1] + r), clip);
    out.set(d.id, { cell: toCCW(cell), x: p[0], y: p[1], weight: 0 });
  }
  return out;
}
