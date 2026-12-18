import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nodeId } from "../lib/hash";
import { remoteName, sameRepoPath } from "../lib/remote";
import type { FileStatus, RepoSnapshot } from "../lib/types";
import { ancestorsOf, changeCounts, visibleRows } from "./tree";

const snap: RepoSnapshot = JSON.parse(readFileSync(join(__dirname, "../../fixtures/sketch.json"), "utf8"));
const id = (p: string) => nodeId(p);
const paths = (rows: { node: { path: string } }[]) => rows.map((r) => r.node.path);

describe("file tree", () => {
  it("shows only the top level until folders are opened", () => {
    expect(paths(visibleRows(snap, new Set()))).toEqual(["A"]);
  });

  it("lists folders before files, depth-first", () => {
    const open = new Set([id("A"), id("A/B"), id("A/C"), id("A/C/E")]);
    const rows = visibleRows(snap, open);
    expect(paths(rows)).toEqual(["A", "A/B", "A/B/notes.md", "A/C", "A/C/D", "A/C/E", "A/C/E/e.ts", "A/C/E/scratch.ts"]);
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 2, 1, 2, 2, 3, 3]);
    expect(rows.find((r) => r.node.path === "A/C/D")?.open).toBe(false);
  });

  it("filters by name and opens the matches' folders", () => {
    expect(paths(visibleRows(snap, new Set(), "F.TS"))).toEqual(["A", "A/C", "A/C/D", "A/C/D/F", "A/C/D/F/f.ts"]);
    expect(visibleRows(snap, new Set(), "nothing-matches")).toEqual([]);
  });

  it("finds a node's ancestors, outermost first", () => {
    expect(ancestorsOf(snap, id("A/C/D/F/f.ts"))).toEqual([id("A"), id("A/C"), id("A/C/D"), id("A/C/D/F")]);
    expect(ancestorsOf(snap, id("A"))).toEqual([]);
  });

  it("counts changed files under each folder", () => {
    const statuses = new Map<string, FileStatus>();
    for (const n of Object.values(snap.nodes)) if (n.status && n.status !== "clean") statuses.set(n.id, n.status);
    const counts = changeCounts(snap, statuses);
    expect(counts.get(id("A"))).toBe(3);
    expect(counts.get(id("A/C"))).toBe(2);
    expect(counts.get(id("A/B"))).toBe(1);
    expect(counts.get(id("A/C/E/e.ts"))).toBeUndefined();
  });
});

describe("remote repo helpers", () => {
  it("names a repo from its address", () => {
    expect(remoteName("https://github.com/octo/hello.git")).toBe("octo/hello");
    expect(remoteName("git@github.com:octo/hello.git")).toBe("octo/hello");
    expect(remoteName("octo/hello")).toBe("octo/hello");
    expect(remoteName("https://gitlab.com/group/sub/proj/")).toBe("sub/proj");
  });
  it("compares local paths loosely", () => {
    expect(sameRepoPath("C:\\Cache\\Repo\\", "c:/cache/repo")).toBe(true);
    expect(sameRepoPath("/a/b", "/a/c")).toBe(false);
  });
});
