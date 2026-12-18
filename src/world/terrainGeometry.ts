/**
 * Merged terrace geometry for all visible regions: a fan-triangulated top (outlines are
 * star-shaped around the centroid) plus side walls down to the parent's plateau. Carries
 * `aPrev` so the whole terrain can morph/grow from its previous state in the shader.
 */
import { BufferAttribute, BufferGeometry, type Color } from "three";
import { centroid, type Poly } from "../lib/geometry";

export interface TerrainItem {
  id: string;
  shape: Poly;
  top: number;
  base: number;
  color: Color;
  /** Previous outline + height (same point count) to morph from; else it grows from `base`. */
  prevShape?: Poly;
  prevTop?: number;
  ox: number;
  oz: number;
  /** Darken the side walls a touch. */
  wallShade?: number;
}

export function buildTerrain(items: TerrainItem[]): BufferGeometry {
  let verts = 0;
  let idx = 0;
  for (const it of items) {
    const k = it.shape.length;
    verts += 1 + k + 4 * k;
    idx += 3 * k + 6 * k;
  }
  const pos = new Float32Array(verts * 3);
  const prev = new Float32Array(verts * 3);
  const nor = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const index = verts > 65535 ? new Uint32Array(idx) : new Uint16Array(idx);
  let v = 0;
  let i = 0;

  const put = (x: number, y: number, z: number, px: number, py: number, pz: number, nx: number, ny: number, nz: number, r: number, g: number, b: number) => {
    pos[v * 3] = x;
    pos[v * 3 + 1] = y;
    pos[v * 3 + 2] = z;
    prev[v * 3] = px;
    prev[v * 3 + 1] = py;
    prev[v * 3 + 2] = pz;
    nor[v * 3] = nx;
    nor[v * 3 + 1] = ny;
    nor[v * 3 + 2] = nz;
    col[v * 3] = r;
    col[v * 3 + 1] = g;
    col[v * 3 + 2] = b;
    return v++;
  };

  for (const it of items) {
    const s = it.shape;
    const k = s.length;
    const ps = it.prevShape && it.prevShape.length === k ? it.prevShape : s;
    const pTop = it.prevShape ? (it.prevTop ?? it.top) : it.base;
    const { r, g, b } = it.color;
    const c = centroid(s);
    const pc = centroid(ps);
    const ox = it.ox;
    const oz = it.oz;
    // Top fan.
    const center = put(c[0] + ox, it.top, c[1] + oz, pc[0] + ox, pTop, pc[1] + oz, 0, 1, 0, r, g, b);
    const ring0 = v;
    for (let j = 0; j < k; j++) put(s[j][0] + ox, it.top, s[j][1] + oz, ps[j][0] + ox, pTop, ps[j][1] + oz, 0, 1, 0, r, g, b);
    for (let j = 0; j < k; j++) {
      // Outlines are CCW in (x, y); with y → z the winding flips, so (center, j+1, j) faces up.
      index[i++] = center;
      index[i++] = ring0 + ((j + 1) % k);
      index[i++] = ring0 + j;
    }
    // Walls.
    const shade = 1 - (it.wallShade ?? 0.18);
    const wr = r * shade;
    const wg = g * shade;
    const wb = b * shade;
    for (let j = 0; j < k; j++) {
      const a = s[j];
      const bb = s[(j + 1) % k];
      const pa = ps[j];
      const pb = ps[(j + 1) % k];
      const dx = bb[0] - a[0];
      const dz = bb[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      // Outward normal in x/z for a CCW (x, y) outline.
      const nx = dz / len;
      const nz = -dx / len;
      const t0 = put(a[0] + ox, it.top, a[1] + oz, pa[0] + ox, pTop, pa[1] + oz, nx, 0, nz, wr, wg, wb);
      const t1 = put(bb[0] + ox, it.top, bb[1] + oz, pb[0] + ox, pTop, pb[1] + oz, nx, 0, nz, wr, wg, wb);
      const b0 = put(a[0] + ox, it.base, a[1] + oz, pa[0] + ox, it.base, pa[1] + oz, nx, 0, nz, wr * 0.85, wg * 0.85, wb * 0.85);
      const b1 = put(bb[0] + ox, it.base, bb[1] + oz, pb[0] + ox, it.base, pb[1] + oz, nx, 0, nz, wr * 0.85, wg * 0.85, wb * 0.85);
      index[i++] = t0;
      index[i++] = b0;
      index[i++] = t1;
      index[i++] = t1;
      index[i++] = b0;
      index[i++] = b1;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("aPrev", new BufferAttribute(prev, 3));
  geo.setAttribute("normal", new BufferAttribute(nor, 3));
  geo.setAttribute("color", new BufferAttribute(col, 3));
  geo.setIndex(new BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  return geo;
}
