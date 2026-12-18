import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { area, bboxDiameter, convexInside, intersectionArea, isConvex } from "../lib/geometry";
import type { RepoSnapshot } from "../lib/types";
import { LayoutEngine, levelWeights } from "./engine";
import { snapshotFromFiles, syntheticMedium } from "./testing";
import type { LayoutAlgo, LTree } from "./types";
import { buildLayoutTree } from "./weights";

function mediumSnapshot(): RepoSnapshot {
  const f = join(__dirname, "../../fixtures/medium.json");
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  return snapshotFromFiles(syntheticMedium());
}

/** Lay out every region level of the tree. */
function layoutAll(engine: LayoutEngine) {
  const queue = [engine.tree.rootId];
  while (queue.length) {
    const id = queue.shift()!;
    const r = engine.layoutChildren(id);
    if (r) queue.push(...r.regions.map((x) => x.id));
  }
}

const medium = mediumSnapshot();
const tree = buildLayoutTree(medium);

describe.each<LayoutAlgo>(["voronoi", "treemap"])("%s layout on medium", (algo) => {
  const engine = new LayoutEngine(tree, { algo });
  layoutAll(engine);
  const levels = engine.allLevels().filter((l) => l.regions.length > 0);

  it("lays out every directory", () => {
    const dirs = Object.values(tree.nodes).filter((n) => n.kind === "dir" || n.kind === "district");
    expect(dirs.every((d) => engine.regions.has(d.id))).toBe(true);
    const files = Object.values(tree.nodes).filter((n) => n.kind === "file");
    expect(files.every((f) => engine.buildings.has(f.id))).toBe(true);
  });

  it("keeps every child inside its parent, cells convex", () => {
    for (const l of levels) {
      const parent = engine.regions.get(l.parentId)!;
      const tol = 1e-6 * Math.sqrt(parent.area) + 1e-9;
      for (const r of l.regions) {
        expect(isConvex(r.cell)).toBe(true);
        expect(convexInside(r.cell, parent.inner, tol)).toBe(true);
        expect(convexInside(r.inner, r.cell, tol)).toBe(true);
      }
    }
  });

  it("does not overlap siblings", () => {
    for (const l of levels) {
      const parent = engine.regions.get(l.parentId)!;
      const rs = l.regions;
      for (let i = 0; i < rs.length; i++)
        for (let j = i + 1; j < rs.length; j++) expect(intersectionArea(rs[i].cell, rs[j].cell)).toBeLessThan(1e-6 * parent.area);
    }
  });

  it("makes area proportional to weight (±10%)", () => {
    const errors: number[] = [];
    for (const l of levels) {
      if (l.regions.length < 2) continue;
      // Effective layout weights (raw weights with the min-share floor of config.ts).
      const ws = levelWeights(tree.nodes[l.parentId].regions.map((id) => tree.nodes[id].weight));
      const wOf = new Map(tree.nodes[l.parentId].regions.map((id, i) => [id, ws[i]]));
      const total = l.regions.reduce((s, r) => s + wOf.get(r.id)!, 0);
      const totalArea = l.regions.reduce((s, r) => s + area(r.cell), 0);
      for (const r of l.regions) {
        const want = wOf.get(r.id)! / total;
        const got = area(r.cell) / totalArea;
        errors.push(Math.abs(got / want - 1));
      }
    }
    const worst = Math.max(...errors);
    expect(worst).toBeLessThanOrEqual(0.1);
  });

  it("places buildings inside their region, without overlaps", () => {
    for (const l of engine.allLevels()) {
      if (!l.buildings.length) continue;
      const region = engine.regions.get(l.parentId)!;
      for (const b of l.buildings) {
        const half = b.size / 2;
        const box: Array<[number, number]> = [
          [b.x - half, b.y - half],
          [b.x + half, b.y - half],
          [b.x + half, b.y + half],
          [b.x - half, b.y + half],
        ];
        expect(convexInside(box, region.cell, 1e-6)).toBe(true);
      }
      for (let i = 0; i < l.buildings.length; i++)
        for (let j = i + 1; j < l.buildings.length; j++) {
          const a = l.buildings[i];
          const c = l.buildings[j];
          expect(Math.hypot(a.x - c.x, a.y - c.y)).toBeGreaterThan((a.size + c.size) / 2 * 0.7);
        }
    }
  });
});

describe("determinism", () => {
  it("same input → byte-identical geometry", () => {
    const a = new LayoutEngine(tree, { algo: "voronoi" });
    const b = new LayoutEngine(buildLayoutTree(mediumSnapshot()), { algo: "voronoi" });
    expect(JSON.stringify(a.layoutEager(3))).toBe(JSON.stringify(b.layoutEager(3)));
  });
});

/** Add one file to a mid-sized directory of the snapshot. */
function withExtraFile(snap: RepoSnapshot): LTree {
  const s = structuredClone(snap) as RepoSnapshot;
  const dirs = Object.values(s.nodes)
    .filter((n) => n.kind === "dir" && n.children.length > 3 && n.path.split("/").length >= 2)
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const dir = dirs[Math.floor(dirs.length / 2)];
  const path = dir.path + "/zz_new_file.ts";
  const id = "f".repeat(16);
  s.nodes[id] = { id, path, name: "zz_new_file.ts", kind: "file", parent: dir.id, children: [], bytes: 2000, lines: 50, fileCount: 1 };
  dir.children.push(id);
  return buildLayoutTree(s);
}

describe("stability", () => {
  it("adding one file moves <5% of other regions' centroids by >2% of the parent's diameter", () => {
    const engine = new LayoutEngine(tree, { algo: "voronoi" });
    layoutAll(engine);
    const before = new Map([...engine.regions.values()].map((r) => [r.id, r]));
    engine.setTree(withExtraFile(medium));
    layoutAll(engine);
    let moved = 0;
    let total = 0;
    for (const [id, r0] of before) {
      const r1 = engine.regions.get(id);
      if (!r1 || !r0.parent) continue;
      const parent = before.get(r0.parent)!;
      const d = Math.hypot(r1.centroid[0] - r0.centroid[0], r1.centroid[1] - r0.centroid[1]);
      total++;
      if (d > 0.02 * bboxDiameter(parent.bbox)) moved++;
    }
    expect(total).toBeGreaterThan(50);
    expect(moved / total).toBeLessThan(0.05);
  });
});
