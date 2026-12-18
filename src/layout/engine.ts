/**
 * Lazy, level-by-level layout of one world (§7). Pure and deterministic: runs in the worker
 * and directly in tests. Each level is laid out independently inside its parent's inner
 * polygon, so changes stay local; Voronoi sites warm-start from previous positions.
 */
import { LAYOUT } from "../config";
import { area, bbox, centroid, clipConvex, rectPoly, regularPolygon, toCCW, type Poly } from "../lib/geometry";
import { placeBuildings } from "./placement";
import { borderGap, coastline, safeShrink } from "./shape";
import { makeSeed } from "./stability";
import { treemapLevel } from "./treemap";
import type { BuildingGeom, LayoutAlgo, LevelResult, LTree, RegionGeom, Seed } from "./types";
import { voronoiLevel, type Item, type Site } from "./voronoi";

export interface EngineOptions {
  algo: LayoutAlgo;
  seeds?: Map<string, Seed>;
}

export function rootCell(algo: LayoutAlgo): Poly {
  const R = LAYOUT.worldRadius;
  if (algo === "treemap") {
    const h = (R * Math.sqrt(Math.PI)) / 2; // same area as the round continent
    return rectPoly(-h, -h, h, h);
  }
  return regularPolygon(0, 0, R, LAYOUT.rootSides, Math.PI / LAYOUT.rootSides);
}

/** Layout weights of one level: raw weights floored at a minimum share of the level total. */
export function levelWeights(raw: number[]): number[] {
  const total = raw.reduce((s, w) => s + w, 0);
  if (raw.length < 2 || total <= 0) return raw.map((w) => Math.max(w, 1e-6));
  const floor = LAYOUT.minSiblingShare * total;
  return raw.map((w) => Math.max(w, floor));
}

/** The root continent: a round (Voronoi) or square (treemap) cell with a beach ring. */
export function makeRootRegion(id: string, algo: LayoutAlgo): RegionGeom {
  const cell = toCCW(rootCell(algo));
  const R = LAYOUT.worldRadius;
  const coastNoise = algo === "voronoi" ? R * 0.035 : 0;
  const shape = coastline(cell, 0, coastNoise, id, 160);
  const inner = safeShrink(cell, coastNoise + R * 0.03);
  return { id, parent: null, depth: 0, cell, shape, inner, centroid: centroid(cell), bbox: bbox(shape), area: area(cell), district: false };
}

export class LayoutEngine {
  tree: LTree;
  readonly algo: LayoutAlgo;
  readonly seeds: Map<string, Seed>;
  readonly regions = new Map<string, RegionGeom>();
  readonly buildings = new Map<string, BuildingGeom>();
  private readonly levels = new Map<string, LevelResult>();

  constructor(tree: LTree, opts: EngineOptions) {
    this.tree = tree;
    this.algo = opts.algo;
    this.seeds = opts.seeds ?? new Map();
    this.initRoot();
  }

  private initRoot() {
    this.regions.set(this.tree.rootId, makeRootRegion(this.tree.rootId, this.algo));
  }

  isLaidOut(parentId: string): boolean {
    return this.levels.has(parentId);
  }

  level(parentId: string): LevelResult | undefined {
    return this.levels.get(parentId);
  }

  allLevels(): LevelResult[] {
    return [...this.levels.values()];
  }

  /** Lay out the children (regions + buildings) of a region. Returns null if impossible. */
  layoutChildren(parentId: string): LevelResult | null {
    const cached = this.levels.get(parentId);
    if (cached) return cached;
    const node = this.tree.nodes[parentId];
    const parent = this.regions.get(parentId);
    if (!node || !parent) return null;

    const clip = parent.inner;
    const clipArea = area(clip);
    const weights = levelWeights(node.regions.map((id) => this.tree.nodes[id].weight));
    const items: Item[] = node.regions.map((id, i) => ({ id, weight: weights[i], seed: this.seeds.get(id) }));
    const sites = this.solve(clip, items, parentId);
    const gap = borderGap(clipArea);
    const half = gap / 2;
    const noise = this.algo === "voronoi" ? LAYOUT.coastNoise * half : 0;

    const regions: RegionGeom[] = [];
    for (const it of items) {
      const site = sites.get(it.id);
      if (!site || site.cell.length < 3) continue;
      const cell = site.cell;
      // Keep tiny cells' outlines star-shaped (the renderer fan-triangulates them).
      const n = Math.min(noise, 0.06 * Math.sqrt(area(cell)));
      const shape = coastline(cell, half, n, it.id);
      const inner = safeShrink(cell, half + n + gap * 0.05);
      const r: RegionGeom = {
        id: it.id,
        parent: parentId,
        depth: parent.depth + 1,
        cell,
        shape,
        inner,
        centroid: centroid(cell),
        bbox: bbox(cell),
        area: area(cell),
        district: this.tree.nodes[it.id].kind === "district",
      };
      this.regions.set(it.id, r);
      regions.push(r);
      this.seeds.set(it.id, makeSeed(site.x, site.y, site.weight, clip, clipArea));
    }

    let buildings: BuildingGeom[] = [];
    if (node.files.length > 0) {
      buildings = placeBuildings(
        clip,
        node.files.map((f) => ({ id: f, name: this.tree.nodes[f].name, weight: this.tree.nodes[f].weight })),
        parentId,
      );
      for (const b of buildings) this.buildings.set(b.id, b);
    }
    const res: LevelResult = { parentId, regions, buildings };
    this.levels.set(parentId, res);
    return res;
  }

  private solve(clip: Poly, items: Item[], key: string): Map<string, Site> {
    if (this.algo === "treemap") return treemapLevel(clip, items);
    for (const k of [key, key + ":retry"]) {
      try {
        return voronoiLevel(clip, items, k);
      } catch {
        /* degenerate configuration: retry with another seed, then fall back */
      }
    }
    const tm = treemapLevel(clip, items);
    for (const s of tm.values()) s.cell = toCCW(clipConvex(s.cell, clip));
    return tm;
  }

  /** Layout-tree ancestors of a node (root first), excluding the node itself. */
  ancestors(id: string): string[] {
    const chain: string[] = [];
    let cur = this.tree.nodes[id]?.parent ?? null;
    while (cur) {
      chain.push(cur);
      cur = this.tree.nodes[cur]?.parent ?? null;
    }
    return chain.reverse();
  }

  /** Make sure a node's region / building exists by laying out its ancestor chain. */
  ensurePath(id: string): LevelResult[] {
    const out: LevelResult[] = [];
    for (const a of this.ancestors(id)) {
      const was = this.levels.has(a);
      const r = this.layoutChildren(a);
      if (r && !was) out.push(r);
    }
    return out;
  }

  /** Eager levels for the first paint: root down to `depth`. */
  layoutEager(depth: number): LevelResult[] {
    const out: LevelResult[] = [];
    let frontier = [this.tree.rootId];
    for (let d = 0; d < depth && frontier.length; d++) {
      const next: string[] = [];
      for (const id of frontier) {
        const r = this.layoutChildren(id);
        if (r) {
          out.push(r);
          next.push(...r.regions.map((x) => x.id));
        }
      }
      frontier = next;
    }
    return out;
  }

  /**
   * Swap in a new tree (files added/removed, another commit). Seeds keep the previous sites,
   * and every level that was laid out before is recomputed, parents first.
   */
  setTree(tree: LTree): LevelResult[] {
    const before = [...this.levels.keys()]
      .map((id) => ({ id, depth: this.regions.get(id)?.depth ?? 0 }))
      .sort((a, b) => a.depth - b.depth || (a.id < b.id ? -1 : 1));
    this.tree = tree;
    this.regions.clear();
    this.buildings.clear();
    this.levels.clear();
    this.initRoot();
    const out: LevelResult[] = [];
    for (const { id } of before) {
      if (!tree.nodes[id]) continue;
      const r = this.layoutChildren(id);
      if (r) out.push(r);
    }
    return out;
  }

  rootRegion(): RegionGeom {
    return this.regions.get(this.tree.rootId)!;
  }
}
