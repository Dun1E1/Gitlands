/** Squarified treemap, one level at a time (M2 "prove it" layout, also used by flat mode). */
import { hierarchy, treemap, treemapSquarify } from "d3-hierarchy";
import { bbox, rectPoly, type Poly } from "../lib/geometry";
import type { Item, Site } from "./voronoi";

export function treemapLevel(clip: Poly, items: Item[]): Map<string, Site> {
  const out = new Map<string, Site>();
  if (items.length === 0) return out;
  const b = bbox(clip);
  const root = hierarchy<{ id: string; weight: number; children?: Item[] }>({ id: "", weight: 0, children: items })
    .sum((d) => (d.children ? 0 : d.weight))
    .sort((a, b2) => b2.value! - a.value! || (a.data.id < b2.data.id ? -1 : 1));
  treemap<{ id: string; weight: number }>()
    .tile(treemapSquarify.ratio(1.3))
    .size([b.maxX - b.minX, b.maxY - b.minY])
    .round(false)(root);
  for (const leaf of root.leaves()) {
    const l = leaf as unknown as { x0: number; y0: number; x1: number; y1: number; data: Item };
    const cell = rectPoly(b.minX + l.x0, b.minY + l.y0, b.minX + l.x1, b.minY + l.y1);
    out.set(l.data.id, { cell, x: b.minX + (l.x0 + l.x1) / 2, y: b.minY + (l.y0 + l.y1) / 2, weight: 0 });
  }
  return out;
}
