/**
 * Semantic zoom (§2): walk each world's region tree from the root, open regions that cover
 * enough of the screen, request layouts slightly earlier, cull what's off-screen.
 */
import { Plane, Ray, Vector3, type PerspectiveCamera } from "three";
import { LOD, WORLD } from "../config";
import type { WorldLayout } from "../layout/client";
import { isDistrictId } from "../layout/weights";
import type { BuildingGeom, RegionGeom } from "../layout/types";
import { clipConvex, pointInPolygon, rectPoly, type Poly } from "../lib/geometry";

export interface RegionView {
  r: RegionGeom;
  /** Share of the screen covered (0..1). */
  coverage: number;
  open: boolean;
  /** Projected size in pixels (sqrt of covered pixel area). */
  px: number;
}

export interface WorldView {
  world: string;
  offset: [number, number];
  regions: RegionView[];
  byId: Map<string, RegionView>;
  /** Regions whose buildings are visible. */
  buildingRegions: string[];
  buildings: BuildingGeom[];
  expand: string[];
  /** Deepest open region under the camera target (for the breadcrumb). */
  focus: string[];
}

export function topHeight(depth: number): number {
  return WORLD.baseHeight + depth * WORLD.terraceStep;
}

const _plane = new Plane(new Vector3(0, 1, 0), 0);
const _ray = new Ray();
const _v = new Vector3();

/** Ground (y = 0) under a point in NDC, or null if it looks above the horizon. */
export function groundAt(cam: PerspectiveCamera, ndcX: number, ndcY: number, y = 0): Vector3 | null {
  _ray.origin.setFromMatrixPosition(cam.matrixWorld);
  _ray.direction.set(ndcX, ndcY, 0.5).unproject(cam).sub(_ray.origin).normalize();
  _plane.constant = -y;
  const hit = _ray.intersectPlane(_plane, new Vector3());
  return hit;
}

/** The visible ground footprint (convex polygon in x/z). */
export function footprint(cam: PerspectiveCamera): Poly {
  const corners: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const out: Poly = [];
  const origin = new Vector3().setFromMatrixPosition(cam.matrixWorld);
  for (const [x, y] of corners) {
    const hit = groundAt(cam, x, y);
    if (hit && hit.distanceTo(origin) < cam.far) out.push([hit.x, hit.z]);
    else {
      // Above the horizon: clamp at a far point along the ray's ground direction.
      const dir = new Vector3(x, y, 0.5).unproject(cam).sub(origin);
      dir.y = 0;
      dir.normalize().multiplyScalar(cam.far * 0.6);
      out.push([origin.x + dir.x, origin.z + dir.z]);
    }
  }
  return out;
}

function screenArea(poly: Poly, h: number, cam: PerspectiveCamera, w: number, hgt: number): number {
  let a = 0;
  const pts: Array<[number, number]> = poly.map(([x, z]) => {
    _v.set(x, h, z).project(cam);
    return [((_v.x + 1) / 2) * w, ((1 - _v.y) / 2) * hgt];
  });
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function computeWorldView(
  wl: WorldLayout,
  offset: [number, number],
  cam: PerspectiveCamera,
  foot: Poly,
  width: number,
  height: number,
  target: [number, number],
  reveal: number = LOD.revealCoverage,
): WorldView {
  const view: WorldView = { world: wl.world, offset, regions: [], byId: new Map(), buildingRegions: [], buildings: [], expand: [], focus: [] };
  const screenPx = width * height;
  const [ox, oz] = offset;
  const tree = wl.tree;

  const visit = (id: string) => {
    const r = wl.regions.get(id);
    if (!r) return;
    const b = r.bbox;
    const rect = rectPoly(b.minX + ox, b.minY + oz, b.maxX + ox, b.maxY + oz);
    const vis = clipConvex(rect, foot);
    if (vis.length < 3 && r.parent !== null) return;
    const pxArea = vis.length >= 3 ? screenArea(vis, topHeight(r.depth), cam, width, height) : 0;
    // The bbox overestimates the region; scale by how much of the bbox the region fills.
    const fill = r.area / Math.max(1e-9, (b.maxX - b.minX) * (b.maxY - b.minY));
    const coverage = Math.min(1, (pxArea * fill) / screenPx);
    const node = tree.nodes[id];
    const hasRegions = (node?.regions.length ?? 0) > 0;
    const hasFiles = (node?.files.length ?? 0) > 0;
    const laid = wl.laidOut.has(id);
    // A wrapper dir with a single sub-region and no files opens with its parent (D → F).
    const wrapper = hasRegions && !hasFiles && node!.regions.length === 1;
    const threshold = wrapper ? reveal * 0.2 : reveal;
    if (!laid && (hasRegions || hasFiles) && coverage >= Math.min(LOD.prefetchCoverage, threshold)) view.expand.push(id);
    const open = laid && hasRegions && (coverage >= threshold || r.parent === null);
    const rv: RegionView = { r, coverage, open, px: Math.sqrt(pxArea * fill) };
    view.regions.push(rv);
    view.byId.set(id, rv);
    if (laid && hasFiles && coverage >= LOD.prefetchCoverage * 0.5) view.buildingRegions.push(id);
    if (open) for (const c of node!.regions) visit(c);
  };
  visit(tree.rootId);

  for (const rid of view.buildingRegions) {
    for (const f of tree.nodes[rid]?.files ?? []) {
      const b = wl.buildings.get(f);
      if (b) view.buildings.push(b);
    }
  }

  // Focus chain: deepest open region containing the camera target.
  let cur: string | null = tree.rootId;
  const p: [number, number] = [target[0] - ox, target[1] - oz];
  while (cur) {
    // A loose-files district (`dir~files`) stands for its own directory: don't list it twice.
    if (!isDistrictId(cur)) view.focus.push(cur);
    const node: (typeof tree.nodes)[string] | undefined = tree.nodes[cur];
    const rv = view.byId.get(cur);
    if (!node || !rv?.open) break;
    let next: string | null = null;
    for (const c of node.regions) {
      const cr = wl.regions.get(c);
      if (cr && pointInPolygon(p, cr.cell)) {
        next = c;
        break;
      }
    }
    cur = next;
  }
  return view;
}

/** Deepest drawn region / visible building under a ground point. */
export function pick(view: WorldView, wl: WorldLayout, x: number, z: number): { region: string | null; building: string | null } {
  const p: [number, number] = [x - view.offset[0], z - view.offset[1]];
  let region: string | null = null;
  let depth = -1;
  for (const rv of view.regions) {
    if (rv.r.depth > depth && pointInPolygon(p, rv.r.cell)) {
      region = rv.r.id;
      depth = rv.r.depth;
    }
  }
  let building: string | null = null;
  let best = Infinity;
  for (const b of view.buildings) {
    const d = Math.hypot(b.x - p[0], b.y - p[1]);
    if (d < b.size * 0.75 && d < best) {
      best = d;
      building = b.id;
    }
  }
  void wl;
  return { region, building };
}
