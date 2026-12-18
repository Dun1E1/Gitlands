import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildingType, groupKey, isTestFile } from "./classify";
import { fuzzyMatch, fuzzySearch } from "./fuzzy";
import { area, centroid, clipConvex, convexInside, regularPolygon, resample, shrinkConvex, signedArea, rectPoly } from "./geometry";
import { nodeId } from "./hash";
import type { MapNode } from "./types";

describe("hash", () => {
  it("mirrors the Rust node ids", () => {
    // Same pinned value as src-tauri/src/util.rs.
    expect(nodeId("")).toBe("cbf29ce484222325");
    // FNV-1a 64 of "a" is af63dc4c8601ec8c.
    expect(nodeId("a")).toBe("af63dc4c8601ec8c");
    expect(nodeId("A/C/D/F")).not.toBe(nodeId("A/C/D/E"));
    expect(nodeId("ünïcødé/路径")).toMatch(/^[0-9a-f]{16}$/);
  });

  it("matches every id in a Rust-made snapshot", () => {
    const f = join(__dirname, "../../fixtures/medium.json");
    if (!existsSync(f)) return;
    const snap = JSON.parse(readFileSync(f, "utf8")) as { nodes: Record<string, MapNode> };
    for (const n of Object.values(snap.nodes)) expect(nodeId(n.path)).toBe(n.id);
  });
});

describe("geometry", () => {
  it("shrinks and clips convex polygons", () => {
    const sq = rectPoly(0, 0, 10, 10);
    expect(area(sq)).toBe(100);
    const s = shrinkConvex(sq, 1);
    expect(area(s)).toBeCloseTo(64, 6);
    expect(convexInside(s, sq)).toBe(true);
    expect(area(clipConvex(rectPoly(5, 5, 15, 15), sq))).toBeCloseTo(25, 6);
  });

  it("resamples to a fixed, CCW outline", () => {
    const p = resample(regularPolygon(0, 0, 10, 7), 64);
    expect(p).toHaveLength(64);
    expect(signedArea(p)).toBeGreaterThan(0);
    const c = centroid(p);
    expect(Math.hypot(c[0], c[1])).toBeLessThan(0.5);
  });
});

function file(path: string, extra: Partial<MapNode> = {}): MapNode {
  const name = path.split("/").pop()!;
  return { id: nodeId(path), path, name, kind: "file", parent: null, children: [], bytes: 100, lines: 10, fileCount: 1, ...extra };
}

describe("classify", () => {
  it("maps files to buildings", () => {
    expect(buildingType(file("README.md", { language: "Markdown" }))).toBe("lighthouse");
    expect(buildingType(file("src/main.rs", { language: "Rust" }))).toBe("castle");
    expect(buildingType(file("src/index.ts", { language: "TypeScript" }))).toBe("castle");
    expect(buildingType(file("src/a.test.ts", { language: "TypeScript" }))).toBe("greenhouse");
    expect(buildingType(file("tests/test_a.py", { language: "Python" }))).toBe("greenhouse");
    expect(buildingType(file("docs/guide.md", { language: "Markdown" }))).toBe("library");
    expect(buildingType(file("package.json", { language: "JSON" }))).toBe("workshop");
    expect(buildingType(file("Cargo.lock", { language: "Lockfile" }))).toBe("shed");
    expect(buildingType(file("logo.png", { language: "Image", binary: true }))).toBe("market");
    expect(buildingType(file("blob.bin", { binary: true, bytes: 5_000_000 }))).toBe("warehouse");
    expect(buildingType(file("src/util.ts", { language: "TypeScript" }))).toBe("house");
    expect(buildingType(file("link", { kind: "symlink" }))).toBe("signpost");
  });

  it("groups related files", () => {
    expect(groupKey("x.ts")).toBe(groupKey("x.test.ts"));
    expect(groupKey("handler.go")).toBe(groupKey("handler_test.go"));
    expect(groupKey("store.py")).toBe(groupKey("test_store.py"));
    expect(isTestFile("Foo.spec.ts", "src/Foo.spec.ts")).toBe(true);
  });
});

describe("fuzzy", () => {
  it("prefers basename matches", () => {
    const r = fuzzySearch("f", ["A/C/D/F", "A/B/notes.md", "A/C/D/F/f.ts"], (s) => s);
    expect(r[0].item).toBe("A/C/D/F");
    expect(fuzzyMatch("gtsr", "gateway/token/server.go")).not.toBeNull();
    expect(fuzzyMatch("zzz", "gateway/token/server.go")).toBeNull();
    const r2 = fuzzySearch("server", ["a/server.go", "b/observer.go", "server/x.go"], (s) => s);
    expect(r2[0].item).toBe("a/server.go");
  });
});
