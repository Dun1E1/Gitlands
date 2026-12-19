/**
 * The tour bus's drive between two stops: a smooth path over the land (streets only exist in
 * opened areas, so it doesn't follow them), rolling over terraces instead of stepping, with a
 * camera that zooms out on long trips and back in at the stop.
 */
import { pointInPolygon, type Poly } from "../lib/geometry";
import { topHeight } from "./lod";

/** What the drive needs from a world's layout. */
export interface Ground {
  rootId: string;
  children(id: string): string[];
  region(id: string): { cell: Poly; depth: number } | undefined;
}

/** Terrace height at (x, z): the top of the deepest laid-out region there (sea level outside). */
export function heightAt(g: Ground, x: number, z: number): number {
  const root = g.region(g.rootId);
  if (!root || !pointInPolygon([x, z], root.cell)) return 0;
  let depth = root.depth;
  let cur = g.rootId;
  for (;;) {
    let next: string | null = null;
    for (const c of g.children(cur)) {
      const r = g.region(c);
      if (r && pointInPolygon([x, z], r.cell)) {
        next = c;
        depth = r.depth;
        break;
      }
    }
    if (!next) return topHeight(depth);
    cur = next;
  }
}

export interface Leg {
  /** Samples along the path: x, y, z triples. */
  pts: Float32Array;
  /** Distance travelled at each sample. */
  cum: Float32Array;
  length: number;
  /** Camera distance at the start and at the stop, and how far it pulls back on the way. */
  d0: number;
  d1: number;
  bump: number;
  /** Milliseconds (0 = jump straight there). */
  duration: number;
}

const SAMPLES = 72;

/** Plan a drive from (x0, z0) to (x1, z1). Heights are smoothed so the bus rolls over terrace edges. */
export function planLeg(g: Ground, x0: number, z0: number, x1: number, z1: number, d0: number, d1: number, reducedMotion: boolean): Leg {
  const raw = new Float32Array(SAMPLES + 1);
  for (let i = 0; i <= SAMPLES; i++) {
    const t = i / SAMPLES;
    raw[i] = heightAt(g, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
  }
  // Ride over edges: the highest ground nearby, then an average to round it off.
  const W = 3;
  const high = raw.map((_, i) => {
    let m = -Infinity;
    for (let k = Math.max(0, i - W); k <= Math.min(SAMPLES, i + W); k++) m = Math.max(m, raw[k]);
    return m;
  });
  const pts = new Float32Array((SAMPLES + 1) * 3);
  const cum = new Float32Array(SAMPLES + 1);
  for (let i = 0; i <= SAMPLES; i++) {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - W); k <= Math.min(SAMPLES, i + W); k++, n++) sum += high[k];
    const t = i / SAMPLES;
    // The ends sit exactly on the ground where the bus parks.
    const y = i === 0 ? raw[0] : i === SAMPLES ? raw[SAMPLES] : sum / n;
    pts.set([x0 + (x1 - x0) * t, y, z0 + (z1 - z0) * t], i * 3);
    if (i > 0) cum[i] = cum[i - 1] + Math.hypot(pts[i * 3] - pts[i * 3 - 3], y - pts[i * 3 - 2], pts[i * 3 + 2] - pts[i * 3 - 1]);
  }
  const length = cum[SAMPLES];
  const scale = Math.max(d0, d1, 1e-6);
  const travel = Math.hypot(x1 - x0, z1 - z0);
  const bump = Math.max(0, Math.log(travel / scale)) * 0.6;
  const duration = reducedMotion ? 0 : Math.min(6500, Math.max(1800, 1600 + 1100 * Math.log2(1 + travel / (0.25 * scale))));
  return { pts, cum, length, d0, d1, bump, duration };
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Heading (radians, 0 = +z). */
  yaw: number;
  /** Camera distance. */
  distance: number;
}

const smooth = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Where the bus and camera are at progress `t` (0..1) of a leg. */
export function poseAt(leg: Leg, t: number): Pose {
  const e = smooth(Math.min(1, Math.max(0, t)));
  const s = e * leg.length;
  let i = 1;
  while (i < leg.cum.length - 1 && leg.cum[i] < s) i++;
  const span = leg.cum[i] - leg.cum[i - 1];
  const f = span > 0 ? (s - leg.cum[i - 1]) / span : 1;
  const p = leg.pts;
  const ax = p[i * 3 - 3];
  const az = p[i * 3 - 1];
  const bx = p[i * 3];
  const bz = p[i * 3 + 2];
  const logD = Math.log(leg.d0) + (Math.log(leg.d1) - Math.log(leg.d0)) * e + leg.bump * Math.sin(Math.PI * e);
  return {
    x: ax + (bx - ax) * f,
    y: p[i * 3 - 2] + (p[i * 3 + 1] - p[i * 3 - 2]) * f,
    z: az + (bz - az) * f,
    yaw: Math.atan2(bx - ax, bz - az),
    distance: Math.exp(logD),
  };
}

/** Park beside a building of `size` at (bx, bz), on the side the bus comes from. */
export function parkingSpot(fromX: number, fromZ: number, bx: number, bz: number, size: number, busLength: number): [number, number] {
  const dx = bx - fromX;
  const dz = bz - fromZ;
  const d = Math.hypot(dx, dz);
  const gap = size * 0.75 + busLength * 0.35;
  if (d < 1e-6) return [bx, bz + gap];
  return [bx - (dx / d) * gap, bz - (dz / d) * gap];
}
