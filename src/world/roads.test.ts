import { describe, expect, it } from "vitest";
import type { Poly } from "../lib/geometry";
import { rngFor } from "../lib/prng";
import { agentPose, buildRoadGraph, spawnAgent, stepAgent } from "./roads";

const rect = (x0: number, y0: number, x1: number, y1: number): Poly => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

describe("road graph", () => {
  it("2×2 grid: a plus-shaped crossing, no roads along the coast", () => {
    const g = buildRoadGraph([rect(0, 0, 5, 5), rect(5, 0, 10, 5), rect(0, 5, 5, 10), rect(5, 5, 10, 10)], rect(0, 0, 10, 10), 1);
    expect(g.edges).toHaveLength(4);
    expect(g.length).toBeCloseTo(20);
    const centre = g.nodes.findIndex(([x, y]) => x === 5 && y === 5);
    expect(g.adj[centre]).toHaveLength(4);
  });

  it("splits T-junctions (treemap-style rectangles)", () => {
    // Left half, right top, right bottom: the vertical street is split where the horizontal one meets it.
    const g = buildRoadGraph([rect(0, 0, 5, 10), rect(5, 0, 10, 4), rect(5, 4, 10, 10)], rect(0, 0, 10, 10), 1);
    expect(g.edges).toHaveLength(3);
    const t = g.nodes.findIndex(([x, y]) => x === 5 && y === 4);
    expect(g.adj[t]).toHaveLength(3);
    expect(g.length).toBeCloseTo(15);
  });

  it("joins nearly-equal vertices from neighbouring cells", () => {
    const g = buildRoadGraph([rect(0, 0, 5, 10), rect(5.00001, 0, 10, 10)], rect(0, 0, 10, 10), 1);
    expect(g.edges).toHaveLength(1);
  });
});

describe("agents", () => {
  const g = buildRoadGraph([rect(0, 0, 5, 5), rect(5, 0, 10, 5), rect(0, 5, 5, 10), rect(5, 5, 10, 10)], rect(0, 0, 10, 10), 1);

  it("stay on the network and keep moving", () => {
    const rnd = rngFor("agents");
    const a = spawnAgent(g, rnd, 2)!;
    let travelled = 0;
    for (let i = 0; i < 500; i++) {
      const before = agentPose(g, a, 0);
      stepAgent(g, a, 0.05, rnd);
      const after = agentPose(g, a, 0);
      expect(Number.isFinite(after.x) && Number.isFinite(after.z)).toBe(true);
      // On the plus: x = 5 or z = 5 (centre lines), within the square.
      expect(Math.min(Math.abs(after.x - 5), Math.abs(after.z - 5))).toBeLessThan(1e-9);
      travelled += Math.hypot(after.x - before.x, after.z - before.z);
    }
    expect(travelled).toBeGreaterThan(10);
  });

  it("keeps to the right of the direction of travel", () => {
    // Heading +x along z = 5: right = forward × up = (-dz, dx) = (0, 1), i.e. +z.
    const e = g.edges.findIndex((x) => g.nodes[x.a][1] === 5 && g.nodes[x.b][1] === 5);
    const from = g.nodes[g.edges[e].a][0] < g.nodes[g.edges[e].b][0] ? g.edges[e].a : g.edges[e].b;
    const p = agentPose(g, { edge: e, from, s: 1, speed: 1, wait: 0 }, 0.3);
    expect(p.dx).toBeCloseTo(1);
    expect(p.z).toBeCloseTo(5.3);
  });

  it("U-turns at dead ends", () => {
    const line = buildRoadGraph([rect(0, 0, 5, 10), rect(5, 0, 10, 10)], rect(0, 0, 10, 10), 1);
    const a = { edge: 0, from: line.edges[0].a, s: 9.5, speed: 1, wait: 0 };
    stepAgent(line, a, 1, () => 0);
    expect(a.from).toBe(line.edges[0].b);
    expect(a.s).toBeCloseTo(0.5);
  });
});
