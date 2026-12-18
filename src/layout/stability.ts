/**
 * Layout stability (§7.3): Voronoi sites start from the previous layout's positions and
 * weights, stored relative to the parent's inner bbox so they survive parent changes.
 * The seed map is persisted per repo in the app cache dir.
 */
import { bbox, type Poly } from "../lib/geometry";
import type { Seed } from "./types";

export interface SeedRecord {
  /** Child id → seed relative to its parent's inner polygon. */
  [childId: string]: Seed;
}

export function makeSeed(x: number, y: number, powerWeight: number, parentInner: Poly, parentArea: number): Seed {
  const b = bbox(parentInner);
  const w = b.maxX - b.minX || 1;
  const h = b.maxY - b.minY || 1;
  return {
    u: round((x - b.minX) / w),
    v: round((y - b.minY) / h),
    w: parentArea > 0 ? round(powerWeight / parentArea) : 0,
  };
}

/** Rounded so the cache file is compact and byte-stable. */
function round(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

export const LAYOUT_CACHE_VERSION = 2;

export function serializeSeeds(algo: string, seeds: Map<string, Seed>): string {
  const obj: Record<string, [number, number, number]> = {};
  for (const [k, s] of [...seeds.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) obj[k] = [s.u, s.v, s.w];
  return JSON.stringify({ version: LAYOUT_CACHE_VERSION, algo, seeds: obj });
}

export function parseSeeds(json: string | null, algo: string): Map<string, Seed> {
  const out = new Map<string, Seed>();
  if (!json) return out;
  try {
    const o = JSON.parse(json);
    if (o.version !== LAYOUT_CACHE_VERSION || o.algo !== algo) return out;
    for (const [k, v] of Object.entries(o.seeds as Record<string, [number, number, number]>)) out.set(k, { u: v[0], v: v[1], w: v[2] });
  } catch {
    /* corrupt cache: start fresh */
  }
  return out;
}
