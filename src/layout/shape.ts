/** Region outlines: shrink the convex cell for borders, resample, warp with seeded noise. */
import { LAYOUT } from "../config";
import { area, centroid, shrinkConvex, resample, toCCW, type Poly, type Pt } from "../lib/geometry";
import { rngFor } from "../lib/prng";

export function borderGap(parentInnerArea: number): number {
  return Math.min(LAYOUT.borderGapMax, Math.max(LAYOUT.borderGapMin, LAYOUT.borderGapRatio * Math.sqrt(parentInnerArea)));
}

/** Shrink a convex polygon; if it collapses, fall back to scaling toward the centroid. */
export function safeShrink(cell: Poly, d: number): Poly {
  const s = shrinkConvex(cell, d);
  if (s.length >= 3 && area(s) > area(cell) * 0.02) return s;
  const c = centroid(cell);
  return toCCW(cell).map(([x, y]) => [c[0] + (x - c[0]) * 0.35, c[1] + (y - c[1]) * 0.35] as Pt);
}

/**
 * Organic outline: the cell shrunk by half the gap, resampled to a fixed count, displaced
 * along its normals by low-frequency periodic noise of amplitude `noise` (≤ half gap).
 */
export function coastline(cell: Poly, halfGap: number, noise: number, key: string, points: number = LAYOUT.outlinePoints): Poly {
  const base = resample(safeShrink(cell, halfGap), points);
  if (noise <= 0) return base;
  const rnd = rngFor("coast:" + key);
  const waves = [
    { f: 2 + Math.floor(rnd() * 2), a: 0.5, ph: rnd() * Math.PI * 2 },
    { f: 4 + Math.floor(rnd() * 3), a: 0.32, ph: rnd() * Math.PI * 2 },
    { f: 9 + Math.floor(rnd() * 5), a: 0.18, ph: rnd() * Math.PI * 2 },
  ];
  const n = base.length;
  return base.map((p, i) => {
    const prev = base[(i + n - 1) % n];
    const next = base[(i + 1) % n];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    // Outward normal of a CCW outline.
    const nx = dy / len;
    const ny = -dx / len;
    const t = i / n;
    let v = 0;
    for (const w of waves) v += w.a * Math.sin(2 * Math.PI * w.f * t + w.ph);
    const d = v * noise;
    return [p[0] + nx * d, p[1] + ny * d] as Pt;
  });
}
