import { describe, expect, it } from "vitest";
import { parseDiff } from "../lib/diff";
import type { CodeSymbol } from "../lib/types";
import { changedRanges, hasInterior, layoutRooms, roomAt, toLocal, toWorld, touchedRooms, treemap } from "./rooms";

const sym = (name: string, startLine: number, endLine: number, children: CodeSymbol[] = [], kind: CodeSymbol["kind"] = "function"): CodeSymbol => ({
  name,
  kind,
  startLine,
  endLine,
  children,
});

const area = (r: { x0: number; z0: number; x1: number; z1: number }) => (r.x1 - r.x0) * (r.z1 - r.z0);

describe("treemap", () => {
  it("fills the rect with areas that follow the weights, in order", () => {
    const rect = { x0: -0.5, z0: -0.5, x1: 0.5, z1: 0.5 };
    const cells = treemap([6, 6, 4, 3, 2, 2, 1], rect);
    expect(cells).toHaveLength(7);
    const total = cells.reduce((a, c) => a + area(c), 0);
    expect(total).toBeCloseTo(1, 6);
    cells.forEach((c, i) => expect(area(c)).toBeCloseTo([6, 6, 4, 3, 2, 2, 1][i] / 24, 6));
    for (const c of cells) {
      expect(c.x0).toBeGreaterThanOrEqual(-0.5 - 1e-9);
      expect(c.x1).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(c.z0).toBeGreaterThanOrEqual(-0.5 - 1e-9);
      expect(c.z1).toBeLessThanOrEqual(0.5 + 1e-9);
    }
    // The first cell starts in the top-left corner.
    expect([cells[0].x0, cells[0].z0]).toEqual([-0.5, -0.5]);
  });

  it("keeps cells from overlapping", () => {
    const cells = treemap([5, 1, 9, 2, 2, 7, 3], { x0: 0, z0: 0, x1: 2, z1: 1 });
    for (let i = 0; i < cells.length; i++)
      for (let j = i + 1; j < cells.length; j++) {
        const a = cells[i];
        const b = cells[j];
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
        expect(ox <= 1e-9 || oz <= 1e-9).toBe(true);
      }
  });
});

describe("layoutRooms", () => {
  const symbols = [sym("Cart", 1, 40, [sym("add", 3, 10, [], "method"), sym("total", 12, 38, [], "method")], "class"), sym("useCart", 42, 60), sym("useCart", 62, 64)];

  it("nests methods inside their class and keeps keys unique", () => {
    const rooms = layoutRooms(symbols);
    expect(rooms.map((r) => r.key)).toEqual(["Cart", "Cart/add", "Cart/total", "useCart", "useCart#2"]);
    const cart = rooms[0];
    for (const m of rooms.filter((r) => r.parent === "Cart")) {
      expect(m.depth).toBe(1);
      expect(m.x0).toBeGreaterThanOrEqual(cart.x0);
      expect(m.x1).toBeLessThanOrEqual(cart.x1);
      expect(m.z0).toBeGreaterThan(cart.z0); // below the class's sign strip
      expect(m.z1).toBeLessThanOrEqual(cart.z1);
    }
  });

  it("is stable: a slightly longer function barely moves the plan", () => {
    const a = layoutRooms(symbols);
    const b = layoutRooms([symbols[0], sym("useCart", 42, 62), symbols[2]]);
    expect(Math.abs(a[0].x1 - b[0].x1)).toBeLessThan(0.05);
  });

  it("finds the deepest room at a point", () => {
    const rooms = layoutRooms(symbols);
    const add = rooms.find((r) => r.key === "Cart/add")!;
    expect(roomAt(rooms, (add.x0 + add.x1) / 2, (add.z0 + add.z1) / 2)?.key).toBe("Cart/add");
    const cart = rooms[0];
    expect(roomAt(rooms, (cart.x0 + cart.x1) / 2, cart.z0 + 0.01)?.key).toBe("Cart");
    expect(roomAt(rooms, 5, 5)).toBeNull();
  });
});

describe("changed lines", () => {
  it("finds changed ranges in a diff and the rooms they touch", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -4,3 +4,4 @@",
      " a",
      "-b",
      "+B",
      "+B2",
      " c",
      "@@ -50,2 +51,1 @@",
      " x",
      "-y",
    ].join("\n");
    const ranges = changedRanges(parseDiff(diff).rows);
    expect(ranges).toEqual([
      [5, 6],
      [52, 52],
    ]);
    const rooms = layoutRooms([sym("Cart", 1, 40, [sym("add", 3, 10, [], "method"), sym("total", 12, 38, [], "method")], "class"), sym("useCart", 42, 60)]);
    expect([...touchedRooms(rooms, ranges)].sort()).toEqual(["Cart", "Cart/add", "useCart"]);
  });
});

describe("footprint", () => {
  it("maps floor-plan points to the world and back", () => {
    const f = { x: 10, z: -4, size: 3, rot: 0.7 };
    const [x, z] = toWorld(f, 0.2, -0.3);
    const [u, v] = toLocal(f, x, z);
    expect(u).toBeCloseTo(0.2, 9);
    expect(v).toBeCloseTo(-0.3, 9);
  });

  it("knows which files have rooms", () => {
    expect(hasInterior("web/src/Cart.tsx")).toBe(true);
    expect(hasInterior("server/main.go")).toBe(true);
    expect(hasInterior("README.md")).toBe(false);
    expect(hasInterior("Makefile")).toBe(false);
  });
});
