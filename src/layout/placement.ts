/**
 * Buildings inside a file district (§7.2): a jittered lattice of slots along little streets,
 * with related files (x.ts / x.test.ts) next to each other. Slot capacity grows in coarse
 * steps and every file group prefers a hashed spot, so one new file rarely moves the others.
 */
import { LAYOUT } from "../config";
import { groupKey } from "../lib/classify";
import { area, bbox, distToBoundary, pointInPolygon, type Poly, type Pt } from "../lib/geometry";
import { rngFor } from "../lib/prng";
import type { BuildingGeom } from "./types";

export interface PlaceItem {
  id: string;
  name: string;
  weight: number;
}

export function capacityFor(n: number): number {
  let c = 1;
  while (c < n) c = Math.ceil(c * LAYOUT.placement.capacityStep);
  return c;
}

/** Jittered lattice of at least `n` slots inside a convex polygon. Returns slots and spacing. */
export function slotLattice(poly: Poly, n: number, key: string): { slots: Pt[]; spacing: number } {
  const cap = capacityFor(n);
  const a = area(poly);
  const b = bbox(poly);
  let s = Math.sqrt((a * LAYOUT.placement.fill) / cap) * 1.25;
  for (let attempt = 0; attempt < 40; attempt++) {
    const rnd = rngFor("slots:" + key + ":" + attempt);
    const slots: Pt[] = [];
    const rows = Math.ceil((b.maxY - b.minY) / s);
    const cols = Math.ceil((b.maxX - b.minX) / s) + 1;
    const oy = (b.maxY - b.minY - (rows - 1) * s) / 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const jx = (rnd() - 0.5) * 2 * LAYOUT.placement.jitter * s;
        const jy = (rnd() - 0.5) * 2 * LAYOUT.placement.jitter * s;
        const p: Pt = [b.minX + (c + (r % 2) * 0.5) * s + jx, b.minY + oy + r * s + jy];
        if (pointInPolygon(p, poly) && distToBoundary(p, poly) >= s * 0.58) slots.push(p);
      }
    }
    if (slots.length >= n) return { slots, spacing: s };
    s *= 0.9;
  }
  // Pathological sliver: stack along the centroid line.
  const c: Pt = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
  return { slots: Array.from({ length: n }, (_, i) => [c[0] + (i - n / 2) * s * 0.5, c[1]] as Pt), spacing: s * 0.5 };
}

export function placeBuildings(poly: Poly, items: PlaceItem[], regionId: string): BuildingGeom[] {
  if (items.length === 0 || poly.length < 3) return [];
  const { slots, spacing } = slotLattice(poly, items.length, regionId);
  const b = bbox(poly);
  const wMax = Math.max(...items.map((i) => i.weight));
  // Few files in a big district: keep houses house-sized instead of filling their slot.
  const sizeCap = Math.sqrt(area(poly)) * LAYOUT.placement.maxBuildingShare;

  // Groups of related files, heaviest groups pick first (ties by key → deterministic).
  const groups = new Map<string, PlaceItem[]>();
  for (const it of [...items].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))) {
    const k = groupKey(it.name);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(it);
  }
  const ordered = [...groups.entries()].sort((x, y) => {
    const wx = x[1].reduce((s, i) => s + i.weight, 0);
    const wy = y[1].reduce((s, i) => s + i.weight, 0);
    return wy - wx || (x[0] < y[0] ? -1 : 1);
  });

  const free = slots.map((p, i) => ({ p, i, used: false }));
  const take = (target: Pt): Pt => {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < free.length; i++) {
      if (free[i].used) continue;
      const d = (free[i].p[0] - target[0]) ** 2 + (free[i].p[1] - target[1]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    free[best].used = true;
    return free[best].p;
  };

  const out: BuildingGeom[] = [];
  for (const [key, members] of ordered) {
    const rnd = rngFor("group:" + regionId + ":" + key);
    let target: Pt = [b.minX + rnd() * (b.maxX - b.minX), b.minY + rnd() * (b.maxY - b.minY)];
    for (const it of members) {
      const p = take(target);
      target = p; // the next related file goes right next door
      const rel = Math.sqrt(it.weight / wMax);
      const size = Math.min(sizeCap * (0.6 + 0.4 * rel), spacing * Math.min(LAYOUT.placement.maxFootprint, 0.42 + 0.36 * rel));
      const r = rngFor("bld:" + it.id);
      out.push({
        id: it.id,
        region: regionId,
        x: p[0],
        y: p[1],
        size,
        height: size * (0.55 + 1.5 * (it.weight / wMax)),
        rot: (r() - 0.5) * 0.25,
      });
    }
  }
  return out;
}
