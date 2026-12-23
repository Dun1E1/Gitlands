import { describe, expect, it } from "vitest";
import type { DepGraph } from "../lib/types";
import { topHeight } from "./lod";
import { computeRoutes, endpointFor, idOf, neighbors, type RouteContext } from "./routes";

// A tiny island:  (root) ── web ── src ── {App.tsx, api/{client.ts, orders.ts}}
//                        └─ server ── {main.go, internal/auth}
const dirs = ["", "web", "web/src", "web/src/api", "server", "server/internal", "server/internal/auth"];
const files = ["web/src/App.tsx", "web/src/api/client.ts", "web/src/api/orders.ts", "server/main.go", "server/internal/auth/auth.go"];
const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

function ctx(open: string[], drawn: string[], townRegions: string[] = []): RouteContext {
  const nodes: RouteContext["nodes"] = {};
  for (const p of [...dirs, ...files]) nodes[idOf(p)] = { parent: p === "" ? null : idOf(parentOf(p)) };
  const regions: RouteContext["regions"] = new Map();
  dirs.forEach((p, i) => regions.set(idOf(p), { centroid: [i * 10, 0], depth: p === "" ? 0 : p.split("/").length }));
  const buildings: RouteContext["buildings"] = new Map();
  files.forEach((p, i) => buildings.set(idOf(p), { x: i, y: 100, height: 2, region: idOf(parentOf(p)) }));
  return {
    nodes,
    regions,
    buildings,
    drawn: new Map(drawn.map((p) => [idOf(p), { open: open.includes(p) }])),
    buildingRegions: new Set(townRegions.map(idOf)),
  };
}

const graph: DepGraph = {
  edges: [
    { from: "web/src/App.tsx", to: "web/src/api/orders.ts", count: 1 },
    { from: "web/src/api/orders.ts", to: "web/src/api/client.ts", count: 2 },
    { from: "web/src/App.tsx", to: "web/src/api/client.ts", count: 1 },
    { from: "server/main.go", to: "server/internal/auth", count: 1 },
  ],
  filesScanned: 5,
  imports: 4,
  resolved: 4,
};

describe("trade routes", () => {
  it("lands on buildings when their town is shown, else on the closed region around them", () => {
    const c = ctx(["", "web", "web/src"], ["", "web", "server", "web/src", "web/src/api"], ["web/src"]);
    expect(endpointFor(c, idOf("web/src/App.tsx"))).toMatchObject({ id: idOf("web/src/App.tsx"), y: topHeight(2) + 2 });
    expect(endpointFor(c, idOf("web/src/api/client.ts"))?.id).toBe(idOf("web/src/api"));
    expect(endpointFor(c, idOf("server/internal/auth"))?.id).toBe(idOf("server"));
  });

  it("drops ends that only an open ancestor holds (off-screen)", () => {
    const c = ctx(["", "web", "web/src"], ["", "web", "web/src"], []);
    expect(endpointFor(c, idOf("web/src/api/client.ts"))).toBeNull();
    // An open region is still a fine end for a route to that region itself.
    expect(endpointFor(c, idOf("web/src"))?.id).toBe(idOf("web/src"));
  });

  it("merges parallel imports and hides ones inside a single place", () => {
    // Zoomed out: only the top-level regions are drawn, so everything inside web/ is internal.
    const far = ctx([""], ["", "web", "server"]);
    expect(computeRoutes(graph, far, null, 10)).toEqual([]);
    // Closer: App.tsx's town is visible, api/ is a closed region → two App routes merge.
    const near = ctx(["", "web", "web/src"], ["", "web", "server", "web/src", "web/src/api"], ["web/src"]);
    const routes = computeRoutes(graph, near, null, 10);
    expect(routes.map((r) => [r.from.id, r.to.id, r.count, r.role])).toEqual([[idOf("web/src/App.tsx"), idOf("web/src/api"), 2, "all"]]);
  });

  it("keeps the busiest routes in the overview", () => {
    const open = ["", "web", "web/src", "web/src/api", "server", "server/internal"];
    const c = ctx(open, [...dirs], ["web/src", "web/src/api", "server", "server/internal/auth"]);
    const routes = computeRoutes(graph, c, null, 2);
    expect(routes).toHaveLength(2);
    expect(routes[0]).toMatchObject({ from: { id: idOf("web/src/api/orders.ts") }, to: { id: idOf("web/src/api/client.ts") }, count: 2 });
  });

  it("marks places that import each other, and keeps what each route carries", () => {
    const both: DepGraph = { ...graph, edges: [...graph.edges, { from: "web/src/api/client.ts", to: "server/main.go", count: 3 }, { from: "server/main.go", to: "web/src/App.tsx", count: 1 }] };
    const routes = computeRoutes(both, ctx([""], ["", "web", "server"]), null, 10);
    expect(routes.map((r) => [r.from.id, r.to.id, r.count, r.back, r.role])).toEqual([
      [idOf("web"), idOf("server"), 3, 1, "mutual"],
      [idOf("server"), idOf("web"), 1, 3, "mutual"],
    ]);
    expect(routes[0].edges).toEqual([{ from: "web/src/api/client.ts", to: "server/main.go", count: 3 }]);
  });

  it("shows a selection's routes in both directions", () => {
    const c = ctx(["", "web", "web/src"], ["", "web", "server", "web/src", "web/src/api"], ["web/src"]);
    const routes = computeRoutes(graph, c, { path: "web/src/api", isDir: true }, 10);
    expect(routes.map((r) => [r.from.id, r.to.id, r.count, r.role])).toEqual([[idOf("web/src/App.tsx"), idOf("web/src/api"), 2, "in"]]);
    const out = computeRoutes(graph, c, { path: "web/src/App.tsx", isDir: false }, 10);
    expect(out.map((r) => [r.to.id, r.role])).toEqual([[idOf("web/src/api"), "out"]]);
    // Zoomed into src/ (api/ off-screen): the selection's routes still point at their targets.
    const offscreen = ctx(["", "web", "web/src"], ["", "web", "web/src"], ["web/src"]);
    expect(computeRoutes(graph, offscreen, null, 10)).toEqual([]);
    const sel = computeRoutes(graph, offscreen, { path: "web/src/App.tsx", isDir: false }, 10);
    expect(sel.map((r) => r.to.id).sort()).toEqual([idOf("web/src/api/client.ts"), idOf("web/src/api/orders.ts")].sort());
  });

  it("lists what a file or folder uses and is used by", () => {
    expect(neighbors(graph.edges, { path: "web/src/api/client.ts", isDir: false })).toEqual({
      uses: [],
      usedBy: [
        { path: "web/src/api/orders.ts", count: 2 },
        { path: "web/src/App.tsx", count: 1 },
      ],
    });
    expect(neighbors(graph.edges, { path: "web/src/api", isDir: true })).toEqual({ uses: [], usedBy: [{ path: "web/src/App.tsx", count: 2 }] });
    expect(neighbors(graph.edges, { path: "server", isDir: true })).toEqual({ uses: [], usedBy: [] });
  });
});
