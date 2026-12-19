import { describe, expect, it } from "vitest";
import { nodeId } from "./hash";
import { autoTour, parseTourFile } from "./tours";
import type { DepGraph, HistorySummary, MapNode, RepoSnapshot } from "./types";

/** A snapshot with these files (folders are created along the way). */
function snapOf(files: string[]): Pick<RepoSnapshot, "nodes" | "rootId"> {
  const nodes: Record<string, MapNode> = {};
  const mk = (path: string, kind: "dir" | "file"): MapNode => {
    const id = nodeId(path);
    if (!nodes[id]) {
      const parent = path === "" ? null : nodeId(path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
      nodes[id] = { id, path, name: path === "" ? "shop" : path.slice(path.lastIndexOf("/") + 1), kind, parent, children: [], bytes: 10, fileCount: kind === "file" ? 1 : 0 };
      if (parent) nodes[parent].children.push(id);
    }
    return nodes[id];
  };
  mk("", "dir");
  for (const f of files) {
    const parts = f.split("/");
    for (let i = 1; i < parts.length; i++) mk(parts.slice(0, i).join("/"), "dir");
    mk(f, "file");
  }
  return { nodes, rootId: nodeId("") };
}

const files = [
  "README.md",
  "web/README.md",
  "web/src/main.tsx",
  "web/src/App.tsx",
  "web/src/api/client.ts",
  "web/src/api/orders.ts",
  "web/src/hooks/useCart.ts",
  "web/src/hooks/useCart.test.ts",
  "server/cmd/server/main.go",
  "server/internal/orders/orders.go",
  "server/internal/orders/orders_test.go",
  "server/internal/auth/auth.go",
  "ml/recommender/model.py",
  "ml/recommender/test_model.py",
  "ml/recommender/__init__.py",
  "infra/main.tf",
];
const snap = snapOf(files);
const deps: DepGraph = {
  edges: [
    { from: "web/src/main.tsx", to: "web/src/App.tsx", count: 1 },
    { from: "web/src/App.tsx", to: "web/src/api/client.ts", count: 1 },
    { from: "web/src/api/orders.ts", to: "web/src/api/client.ts", count: 1 },
    { from: "web/src/hooks/useCart.ts", to: "web/src/api/client.ts", count: 2 },
    { from: "web/src/hooks/useCart.test.ts", to: "web/src/hooks/useCart.ts", count: 1 },
    { from: "web/src/App.tsx", to: "web/src/hooks/useCart.ts", count: 1 },
    { from: "server/cmd/server/main.go", to: "server/internal/orders", count: 1 },
  ],
  filesScanned: 15,
  imports: 7,
  resolved: 7,
};
const history: HistorySummary = {
  sinceDays: 30,
  windowEnd: "2024-12-17T00:00:00Z",
  authors: [],
  recentCommits: [],
  nodes: {
    [nodeId("server")]: { churn: 6, topAuthors: [{ name: "Bob", share: 0.8 }] },
    [nodeId("server/internal")]: { churn: 6, topAuthors: [{ name: "Bob", share: 0.8 }], lastCommit: { sha: "abc", summary: "Orders pagination", author: "Bob", date: "2024-12-09T14:00:00Z" } },
    [nodeId("web")]: { churn: 3, topAuthors: [] },
  },
};

describe("automatic tour", () => {
  it("visits the README, entry points, most-used files, busy area and tests, then the island", () => {
    const t = autoTour({ snap, deps, history });
    expect(t.stops.map((s) => [s.title, s.path])).toEqual([
      ["Welcome sign", "README.md"],
      ["Entry point of web", "web/src/main.tsx"],
      ["Entry point of server", "server/cmd/server/main.go"],
      ["The busiest crossroads", "web/src/api/client.ts"],
      ["A well-used crossroads", "web/src/hooks/useCart.ts"],
      ["Under construction", "server/internal"],
      ["The greenhouses", "ml/recommender"],
      ["That's the tour!", ""],
    ]);
  });

  it("writes notes from facts", () => {
    const t = autoTour({ snap, deps, history });
    const note = (path: string) => t.stops.find((s) => s.path === path)!.note;
    expect(note("web/src/api/client.ts")).toBe("client.ts is used by 3 files, including App.tsx, orders.ts and useCart.ts. A change here travels far.");
    expect(note("web/src/main.tsx")).toContain("It brings in 1 other file from this repo.");
    expect(note("server/internal")).toBe("internal is the busiest part of the island: 6 commits in the last 30 days. Bob did the most work here (80%). Latest: “Orders pagination”.");
    expect(note("")).toBe("shop: 16 files in 4 regions. Explore on your own, or press 🧭 to take another tour.");
  });

  it("counts the rest when more files use a place", () => {
    const many: DepGraph = { ...deps, edges: [...deps.edges, { from: "web/src/main.tsx", to: "web/src/api/client.ts", count: 1 }] };
    const note = autoTour({ snap, deps: many, history }).stops.find((s) => s.path === "web/src/api/client.ts")!.note;
    expect(note).toBe("client.ts is used by 4 files, including App.tsx, main.tsx, orders.ts and 1 more. A change here travels far.");
  });

  it("still works with no imports, history or tests", () => {
    const t = autoTour({ snap: snapOf(["notes.txt", "src/lib.rs"]) });
    expect(t.stops.map((s) => s.path)).toEqual(["src/lib.rs", ""]);
  });

  it("stays within the stop limit", () => {
    expect(autoTour({ snap, deps, history, max: 3 }).stops.map((s) => s.path)).toEqual(["README.md", "web/src/main.tsx", ""]);
  });
});

describe(".gitlands.yml", () => {
  it("reads tours and drops stops that aren't on the map", () => {
    const { tours, warnings } = parseTourFile(
      `tours:
  - name: Getting started
    description: The basics.
    stops:
      - path: README.md
        note: Start here.
      - path: ./web/src/api/
        title: The API layer
      - web/src/App.tsx
      - path: gone/old.ts
  - name: Empty
    stops: []
`,
      snap,
    );
    expect(tours).toHaveLength(1);
    expect(tours[0]).toMatchObject({ id: "file:0", name: "Getting started", description: "The basics.", source: "file" });
    expect(tours[0].stops).toEqual([
      { path: "README.md", title: "README.md", note: "Start here." },
      { path: "web/src/api", title: "The API layer", note: "" },
      { path: "web/src/App.tsx", title: "App.tsx", note: "" },
    ]);
    expect(warnings).toEqual(['"Getting started": gone/old.ts isn\'t in this repository any more.', '"Empty" has no stops on the map, so it\'s left out.']);
  });

  it("explains files it can't use", () => {
    expect(parseTourFile("tours: [", snap).warnings[0]).toMatch(/^\.gitlands\.yml can't be read/);
    expect(parseTourFile("other: 1", snap).warnings).toEqual(["`.gitlands.yml` has no `tours:` list."]);
    expect(parseTourFile("", snap)).toEqual({ tours: [], warnings: [] });
  });
});
