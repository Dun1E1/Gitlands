/** 2D polygon helpers. Polygons are open arrays of [x, y] (no repeated closing point). */

export type Pt = [number, number];
export type Poly = Pt[];

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Standard shoelace signed area (positive = counter-clockwise with y up). */
export function signedArea(p: Poly): number {
  let a = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const [x1, y1] = p[i];
    const [x2, y2] = p[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function area(p: Poly): number {
  return Math.abs(signedArea(p));
}

/** d3-voronoi-map expects d3 orientation: d3.polygonArea(p) > 0, i.e. shoelace < 0. */
export function toD3Orientation(p: Poly): Poly {
  return signedArea(p) > 0 ? [...p].reverse() : p;
}

/** Counter-clockwise (y up) copy. */
export function toCCW(p: Poly): Poly {
  return signedArea(p) < 0 ? [...p].reverse() : p;
}

export function centroid(p: Poly): Pt {
  let cx = 0;
  let cy = 0;
  let a = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const [x1, y1] = p[i];
    const [x2, y2] = p[(i + 1) % n];
    const f = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * f;
    cy += (y1 + y2) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-12) {
    // Degenerate: average of points.
    let sx = 0;
    let sy = 0;
    for (const [x, y] of p) {
      sx += x;
      sy += y;
    }
    return [sx / Math.max(1, p.length), sy / Math.max(1, p.length)];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function bbox(p: Poly): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of p) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export function bboxDiameter(b: BBox): number {
  return Math.hypot(b.maxX - b.minX, b.maxY - b.minY);
}

export function pointInPolygon(pt: Pt, poly: Poly): boolean {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from a point to the polygon boundary. */
export function distToBoundary(pt: Pt, poly: Poly): number {
  let best = Infinity;
  for (let i = 0, n = poly.length; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    best = Math.min(best, distToSegment(pt, a, b));
  }
  return best;
}

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Clip a polygon by the half-plane on the left of the directed line a→b (Sutherland–Hodgman). */
function clipHalfPlane(poly: Poly, a: Pt, b: Pt): Poly {
  const out: Poly = [];
  const side = (p: Pt) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let i = 0, n = poly.length; i < n; i++) {
    const cur = poly[i];
    const prev = poly[(i + n - 1) % n];
    const sc = side(cur);
    const sp = side(prev);
    if (sc >= 0) {
      if (sp < 0) out.push(intersect(prev, cur, sp, sc));
      out.push(cur);
    } else if (sp >= 0) {
      out.push(intersect(prev, cur, sp, sc));
    }
  }
  return out;
}

function intersect(p: Pt, q: Pt, sp: number, sq: number): Pt {
  const t = sp / (sp - sq);
  return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
}

/** Clip `subject` to a convex `clip` polygon. */
export function clipConvex(subject: Poly, clip: Poly): Poly {
  const c = toCCW(clip);
  let out = subject;
  for (let i = 0, n = c.length; i < n && out.length > 0; i++) out = clipHalfPlane(out, c[i], c[(i + 1) % n]);
  return out;
}

/** Inward offset of a convex polygon by distance d (intersection of shifted half-planes). */
export function shrinkConvex(poly: Poly, d: number): Poly {
  if (d <= 0) return poly;
  const p = toCCW(poly);
  let out: Poly = p;
  for (let i = 0, n = p.length; i < n && out.length > 0; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-12) continue;
    // Left normal of a CCW edge points inward.
    const nx = -(b[1] - a[1]) / len;
    const ny = (b[0] - a[0]) / len;
    out = clipHalfPlane(out, [a[0] + nx * d, a[1] + ny * d], [b[0] + nx * d, b[1] + ny * d]);
  }
  return dedupe(out);
}

/** Remove consecutive near-duplicate points. */
export function dedupe(p: Poly, eps = 1e-9): Poly {
  const out: Poly = [];
  for (const q of p) {
    const last = out[out.length - 1];
    if (!last || Math.abs(last[0] - q[0]) > eps || Math.abs(last[1] - q[1]) > eps) out.push(q);
  }
  if (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps) out.pop();
  }
  return out;
}

export function perimeter(p: Poly): number {
  let s = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}

/**
 * Resample a closed polygon to exactly `count` points evenly spaced by arc length, starting
 * from the vertex closest to angle 0 around the centroid (so outlines of the same region at
 * two moments line up and can be morphed point by point). Output is CCW.
 */
export function resample(poly: Poly, count: number): Poly {
  const p = toCCW(poly);
  const n = p.length;
  if (n === 0) return [];
  const c = centroid(p);
  // Start at the point where the ray from the centroid along +x crosses the outline.
  let start = 0;
  let startT = 0;
  for (let i = 0; i < n; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    const ay = a[1] - c[1];
    const by = b[1] - c[1];
    if (ay <= 0 && by > 0) {
      const t = -ay / (by - ay);
      const x = a[0] + t * (b[0] - a[0]);
      if (x > c[0]) {
        start = i;
        startT = t;
        break;
      }
    }
  }
  const pts: Poly = [];
  const sa = p[start];
  const sb = p[(start + 1) % n];
  pts.push([sa[0] + startT * (sb[0] - sa[0]), sa[1] + startT * (sb[1] - sa[1])]);
  for (let k = 1; k <= n; k++) pts.push(p[(start + k) % n]);
  // pts is the outline starting at the +x crossing, ending at p[start] (before the crossing).
  pts.push(pts[0]);
  const seg: number[] = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    seg.push(l);
    total += l;
  }
  const out: Poly = [];
  let i = 0;
  let acc = 0;
  for (let k = 0; k < count; k++) {
    const target = (k / count) * total;
    while (i < seg.length - 1 && acc + seg[i] < target) {
      acc += seg[i];
      i++;
    }
    const t = seg[i] > 0 ? (target - acc) / seg[i] : 0;
    out.push([pts[i][0] + t * (pts[i + 1][0] - pts[i][0]), pts[i][1] + t * (pts[i + 1][1] - pts[i][1])]);
  }
  return out;
}

/** Regular polygon (CCW). */
export function regularPolygon(cx: number, cy: number, r: number, sides: number, rot = 0): Poly {
  const out: Poly = [];
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

export function rectPoly(minX: number, minY: number, maxX: number, maxY: number): Poly {
  return [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY],
  ];
}

export function isConvex(p: Poly): boolean {
  const n = p.length;
  if (n < 4) return true;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    const c = p[(i + 2) % n];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) < 1e-9) continue;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Convex polygon intersection area helper: area of a ∩ b where b is convex. */
export function intersectionArea(a: Poly, convexB: Poly): number {
  const c = clipConvex(a, convexB);
  return c.length >= 3 ? area(c) : 0;
}

/** Does convex polygon `inner` lie inside convex polygon `outer` (with tolerance)? */
export function convexInside(inner: Poly, outer: Poly, tol = 1e-6): boolean {
  const o = toCCW(outer);
  for (const p of inner) {
    for (let i = 0, n = o.length; i < n; i++) {
      const a = o[i];
      const b = o[(i + 1) % n];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const side = ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len;
      if (side < -tol) return false;
    }
  }
  return true;
}

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
export const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
