import { describe, expect, it } from "vitest";
import { islandOffsets, islandsBox, pickIslands } from "./islands";

const f = (name: string, isRepo = true) => ({ name, path: `C:/Example/${name}`, isRepo });

describe("archipelago", () => {
  it("lays islands out on a grid without overlaps", () => {
    for (let n = 1; n <= 24; n++) {
      const o = islandOffsets(n, 100);
      expect(o).toHaveLength(n);
      for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) expect(Math.hypot(o[i][0] - o[j][0], o[i][1] - o[j][1])).toBeGreaterThanOrEqual(99.9);
    }
    expect(islandOffsets(3, 100)).toEqual([[0, 0], [100, 0], [50, 100]]);
  });

  it("keeps the island being shown where it is", () => {
    expect(islandOffsets(3, 100, 1, [7, 9])[1]).toEqual([7, 9]);
  });

  it("frames every island", () => {
    expect(islandsBox([[0, 0], [100, 0], [50, 100]], 10)).toEqual({ minX: -10, maxX: 110, minZ: -10, maxZ: 110 });
  });

  it("drops plain folders first when there are too many, never the open one", () => {
    const all = [f("a", false), f("b"), f("c", false), f("d")];
    expect(pickIslands(all, "C:/Example/a", 9)).toEqual(all);
    expect(pickIslands(all, "c:\\Example\\c", 3).map((x) => x.name)).toEqual(["b", "c", "d"]);
  });
});
