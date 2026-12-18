import type { BBox, Poly, Pt } from "../lib/geometry";

export type LayoutAlgo = "voronoi" | "treemap";

/** Layout-tree node: dirs and districts are regions; files are buildings. */
export interface LNode {
  id: string;
  path: string;
  name: string;
  kind: "dir" | "file" | "submodule" | "symlink" | "district";
  parent: string | null;
  /** Region children (sub-dirs, fog dirs, and the loose-files district if any). */
  regions: string[];
  /** Files placed as buildings directly in this region. */
  files: string[];
  /** Submodules mounted here (shown as islets offshore). */
  submodules: string[];
  weight: number;
  ignored?: boolean;
}

export interface LTree {
  rootId: string;
  nodes: Record<string, LNode>;
}

/** Warm-start seed for a Voronoi site, relative to the parent's inner bbox. */
export interface Seed {
  u: number;
  v: number;
  /** Power weight divided by the clip area. */
  w: number;
}

export interface RegionGeom {
  id: string;
  parent: string | null;
  depth: number;
  /** Convex layout cell (tiles the parent's inner polygon with its siblings). */
  cell: Poly;
  /** Rendered outline: shrunk, noise-warped, fixed point count (morphable). */
  shape: Poly;
  /** Convex clip polygon for this region's children / buildings. */
  inner: Poly;
  centroid: Pt;
  bbox: BBox;
  area: number;
  district: boolean;
}

export interface BuildingGeom {
  id: string;
  region: string;
  x: number;
  y: number;
  /** Footprint width. */
  size: number;
  height: number;
  rot: number;
}

export interface LevelResult {
  parentId: string;
  regions: RegionGeom[];
  buildings: BuildingGeom[];
}
