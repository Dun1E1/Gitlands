/** Snapshot → layout tree with weights (§7.1). */
import { LAYOUT } from "../config";
import type { MapNode, RepoSnapshot } from "../lib/types";
import type { LNode, LTree } from "./types";

export const DISTRICT_SUFFIX = "~files";

export function districtId(dirId: string): string {
  return dirId + DISTRICT_SUFFIX;
}

export function isDistrictId(id: string): boolean {
  return id.endsWith(DISTRICT_SUFFIX);
}

/** w = max(minW, sqrt(lines ?? bytes/40)); binaries are capped. */
export function fileWeight(n: Pick<MapNode, "lines" | "bytes" | "binary">): number {
  if (n.lines != null && !n.binary) return Math.max(LAYOUT.minFileWeight, Math.sqrt(n.lines));
  const w = Math.sqrt(n.bytes / LAYOUT.bytesPerLine);
  return Math.max(LAYOUT.minFileWeight, Math.min(LAYOUT.binaryWeightCap, w));
}

export function buildLayoutTree(snap: Pick<RepoSnapshot, "nodes" | "rootId">): LTree {
  const out: Record<string, LNode> = {};
  const src = snap.nodes;

  const visit = (id: string): number => {
    const n = src[id];
    if (!n) return 0;
    if (n.kind !== "dir") {
      const w = n.kind === "submodule" ? 0 : fileWeight(n);
      out[id] = { id, path: n.path, name: n.name, kind: n.kind, parent: n.parent, regions: [], files: [], submodules: [], weight: w };
      return w;
    }
    if (n.ignored) {
      out[id] = { id, path: n.path, name: n.name, kind: "dir", parent: n.parent, regions: [], files: [], submodules: [], weight: LAYOUT.fogWeight, ignored: true };
      return LAYOUT.fogWeight;
    }
    const subRegions: string[] = [];
    const files: string[] = [];
    const subs: string[] = [];
    let regionW = 0;
    let fileW = 0;
    for (const c of n.children) {
      const cn = src[c];
      if (!cn) continue;
      const w = visit(c);
      if (cn.kind === "dir") {
        subRegions.push(c);
        regionW += w;
      } else if (cn.kind === "submodule") {
        subs.push(c);
      } else {
        files.push(c);
        fileW += w;
      }
    }
    const node: LNode = { id, path: n.path, name: n.name, kind: "dir", parent: n.parent, regions: subRegions, files: [], submodules: subs, weight: 0 };
    if (files.length > 0 && subRegions.length > 0) {
      // Mixed dir: loose files live in their own district next to the sub-regions.
      const did = districtId(id);
      out[did] = {
        id: did,
        path: n.path,
        name: n.name,
        kind: "district",
        parent: id,
        regions: [],
        files,
        submodules: [],
        weight: fileW * (1 + LAYOUT.dirPadding),
      };
      for (const f of files) out[f].parent = did;
      node.regions = [...subRegions, did];
      regionW += out[did].weight;
    } else {
      node.files = files;
      regionW += fileW;
    }
    node.weight = Math.max(LAYOUT.minFileWeight, regionW * (1 + LAYOUT.dirPadding));
    out[id] = node;
    return node.weight;
  };
  visit(snap.rootId);
  return { rootId: snap.rootId, nodes: out };
}
