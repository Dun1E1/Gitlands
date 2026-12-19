import { describe, expect, it } from "vitest";
import { commonDir, pullPins, pullsTouching } from "./pulls";
import type { PullRequest } from "./types";

const pr = (number: number, files: Array<[string, string]> | null): PullRequest => ({
  number,
  title: `PR ${number}`,
  author: "alice",
  url: `https://github.com/o/r/pull/${number}`,
  draft: false,
  base: "main",
  head: `b${number}`,
  updatedAt: "",
  additions: null,
  deletions: null,
  changedFiles: null,
  review: null,
  checks: null,
  files: files && files.map(([path, change]) => ({ path, change, additions: 1, deletions: 0 })),
});

describe("pull requests on the map", () => {
  const pulls = [pr(1, [["web/a.ts", "modified"], ["web/b.ts", "added"]]), pr(2, [["web/a.ts", "modified"], ["old.ts", "removed"]]), pr(3, null)];

  it("finds the PRs touching a file or a folder", () => {
    expect(pullsTouching(pulls, "web/a.ts", false).map((p) => p.number)).toEqual([1, 2]);
    expect(pullsTouching(pulls, "web/b.ts", false).map((p) => p.number)).toEqual([1]);
    expect(pullsTouching(pulls, "web", true).map((p) => p.number)).toEqual([1, 2]);
    expect(pullsTouching(pulls, "we", true)).toEqual([]);
    expect(pullsTouching(pulls, "", true).map((p) => p.number)).toEqual([1, 2]);
  });

  it("pins every changed file, or only the focused PR's", () => {
    expect(pullPins(pulls, null)).toEqual([
      { path: "web/a.ts", numbers: [1, 2] },
      { path: "web/b.ts", numbers: [1] },
    ]);
    expect(pullPins(pulls, 2)).toEqual([{ path: "web/a.ts", numbers: [2] }]);
    expect(pullPins(pulls, 3)).toEqual([]);
  });
});

describe("commonDir", () => {
  it("is the deepest folder holding every file", () => {
    expect(commonDir(["src/a/x.ts", "src/a/y.ts"])).toBe("src/a");
    expect(commonDir(["src/a/x.ts", "src/b/y.ts"])).toBe("src");
    expect(commonDir(["src/a/x.ts", "README.md"])).toBe("");
    expect(commonDir(["src/a/x.ts"])).toBe("src/a");
    expect(commonDir([])).toBe("");
  });
});
