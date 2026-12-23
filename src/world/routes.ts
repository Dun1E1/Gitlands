/**
 * Trade routes (§6.6): the import graph drawn between what's visible on the map. Each import
 * edge is attached to the most detailed thing on screen that holds each end — a building when
 * its town is shown, otherwise the closed region around it — and parallel edges merge into one
 * route whose weight is the number of imports it carries.
 */
import type { DepEdge, DepGraph } from "../lib/types";
import { nodeId } from "../lib/hash";
import type { BuildingGeom, LNode, RegionGeom } from "../layout/types";
import { topHeight } from "./lod";

export interface RouteEnd {
  /** Region or file id the route attaches to. */
  id: string;
  x: number;
  z: number;
  /** Ground height at the end (terrace top, or a building's roof). */
  y: number;
}

/** `all`: an overview route, `mutual` when there's one back too; `out`: the selection uses the other end; `in`: the other end uses the selection. */
export type RouteRole = "all" | "mutual" | "out" | "in";

/** Orange (uses) and blue (used by) stay apart for colour-blind eyes too. */
export const ROUTE_COLORS: Record<RouteRole, string> = {
  all: "#f3c84b",
  mutual: "#c86bd6",
  out: "#f08a3c",
  in: "#3fa7e0",
};

/** What's drawn right now, for the UI hint, tests and debugging (window.__gitlands.routes). */
export const routeStats = { routes: 0, arrows: 0, edges: 0, roles: "" };

export interface Route {
  key: string;
  from: RouteEnd;
  to: RouteEnd;
  count: number;
  role: RouteRole;
  /** The imports it carries. */
  edges: DepEdge[];
  /** Imports going the other way, between the same two places. */
  back: number;
}

/** What the routes need from a world's layout and its current view. */
export interface RouteContext {
  nodes: Record<string, Pick<LNode, "parent">>;
  regions: Map<string, Pick<RegionGeom, "centroid" | "depth">>;
  buildings: Map<string, Pick<BuildingGeom, "x" | "y" | "height" | "region">>;
  /** Drawn regions and whether each is open (shows its children instead of itself). */
  drawn: Map<string, { open: boolean }>;
  /** Regions whose buildings are on screen. */
  buildingRegions: Set<string>;
}

export interface RouteSelection {
  path: string;
  isDir: boolean;
}

const ids = new Map<string, string>();
/** nodeId, memoised: the same few thousand paths are looked up on every rebuild. */
export function idOf(path: string): string {
  let id = ids.get(path);
  if (id === undefined) {
    if (ids.size > 200_000) ids.clear();
    id = nodeId(path);
    ids.set(path, id);
  }
  return id;
}

function regionEnd(ctx: RouteContext, id: string): RouteEnd | null {
  const r = ctx.regions.get(id);
  return r ? { id, x: r.centroid[0], z: r.centroid[1], y: topHeight(r.depth) } : null;
}

function buildingEnd(ctx: RouteContext, id: string): RouteEnd | null {
  const b = ctx.buildings.get(id);
  const r = b && ctx.regions.get(b.region);
  return b && r ? { id, x: b.x, z: b.y, y: topHeight(r.depth) + b.height } : null;
}

/**
 * Where a route to `id` lands on screen: its building if visible, the region itself, or the
 * nearest closed ancestor region that is drawn. Null when the end is off-screen (only open
 * ancestors are drawn there, and a route to the middle of one would point nowhere).
 */
export function endpointFor(ctx: RouteContext, id: string): RouteEnd | null {
  const b = ctx.buildings.get(id);
  if (b && ctx.buildingRegions.has(b.region)) return buildingEnd(ctx, id);
  let cur: string | null = id;
  while (cur) {
    const d = ctx.drawn.get(cur);
    if (d) return d.open && cur !== id ? null : regionEnd(ctx, cur);
    cur = ctx.nodes[cur]?.parent ?? null;
  }
  return null;
}

/**
 * Like endpointFor, but never null while the place is laid out: off-screen ends still get a
 * route (pointing off toward them) when it belongs to the selection.
 */
function anchorFor(ctx: RouteContext, id: string): RouteEnd | null {
  const end = endpointFor(ctx, id);
  if (end) return end;
  let cur: string | null = id;
  while (cur) {
    const e = buildingEnd(ctx, cur) ?? regionEnd(ctx, cur);
    if (e) return e;
    cur = ctx.nodes[cur]?.parent ?? null;
  }
  return null;
}

/** The selection's own end: its building or region even when off-screen or open. */
function selectionEnd(ctx: RouteContext, id: string): RouteEnd | null {
  return buildingEnd(ctx, id) ?? regionEnd(ctx, id) ?? anchorFor(ctx, id);
}

export function inside(path: string, sel: RouteSelection): boolean {
  return path === sel.path || (sel.isDir && path.startsWith(sel.path + "/"));
}

/**
 * Routes to draw. Without a selection: the `max` busiest routes between what's on screen.
 * With one: every route into and out of it, off-screen ends included (imports inside the
 * selection are left out).
 */
export function computeRoutes(graph: DepGraph, ctx: RouteContext, sel: RouteSelection | null, max: number): Route[] {
  if (sel && sel.path === "") sel = null; // the whole repo: same as the overview
  const merged = new Map<string, Route>();
  const add = (from: RouteEnd | null, to: RouteEnd | null, edge: DepEdge, role: RouteRole) => {
    if (!from || !to || from.id === to.id) return;
    const key = `${from.id}>${to.id}`;
    const r = merged.get(key);
    if (r) {
      r.count += edge.count;
      r.edges.push(edge);
    } else merged.set(key, { key, from, to, count: edge.count, role, edges: [edge], back: 0 });
  };
  if (!sel) {
    const ends = new Map<string, RouteEnd | null>();
    const end = (path: string) => {
      if (!ends.has(path)) ends.set(path, endpointFor(ctx, idOf(path)));
      return ends.get(path)!;
    };
    for (const e of graph.edges) add(end(e.from), end(e.to), e, "all");
  } else {
    const self = selectionEnd(ctx, idOf(sel.path));
    if (!self) return [];
    for (const e of graph.edges) {
      const a = inside(e.from, sel);
      const b = inside(e.to, sel);
      if (a === b) continue;
      if (a) add(self, anchorFor(ctx, idOf(e.to)), e, "out");
      else add(anchorFor(ctx, idOf(e.from)), self, e, "in");
    }
  }
  for (const r of merged.values()) {
    r.back = merged.get(`${r.to.id}>${r.from.id}`)?.count ?? 0;
    if (r.back && r.role === "all") r.role = "mutual";
  }
  const out = [...merged.values()].sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1));
  return sel ? out : out.slice(0, max);
}

export interface Neighbor {
  path: string;
  count: number;
}

/** What the selection imports ("uses") and what imports it ("usedBy"), busiest first. */
export function neighbors(edges: DepEdge[], sel: RouteSelection): { uses: Neighbor[]; usedBy: Neighbor[] } {
  const uses = new Map<string, number>();
  const usedBy = new Map<string, number>();
  for (const e of edges) {
    const a = inside(e.from, sel);
    const b = inside(e.to, sel);
    if (a === b) continue;
    if (a) uses.set(e.to, (uses.get(e.to) ?? 0) + e.count);
    else usedBy.set(e.from, (usedBy.get(e.from) ?? 0) + e.count);
  }
  const list = (m: Map<string, number>) => [...m].map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count || (a.path < b.path ? -1 : 1));
  return { uses: list(uses), usedBy: list(usedBy) };
}
