import { describe, expect, it } from "vitest";
import type { Poly } from "../lib/geometry";
import { topHeight } from "./lod";
import { heightAt, parkingSpot, planLeg, poseAt, type Ground } from "./tourPath";

const square = (x0: number, z0: number, x1: number, z1: number): Poly => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
];

// The island (-100..100) with a raised town (0..50) in it.
const regions: Record<string, { cell: Poly; depth: number; children: string[] }> = {
  root: { cell: square(-100, -100, 100, 100), depth: 0, children: ["town"] },
  town: { cell: square(0, -50, 50, 50), depth: 1, children: [] },
};
const g: Ground = { rootId: "root", children: (id) => regions[id]?.children ?? [], region: (id) => regions[id] };

describe("tour bus drive", () => {
  it("finds the terrace height under a point", () => {
    expect(heightAt(g, -50, 0)).toBe(topHeight(0));
    expect(heightAt(g, 25, 0)).toBe(topHeight(1));
    expect(heightAt(g, 500, 0)).toBe(0);
  });

  it("starts and ends on the ground, and rolls up onto a terrace instead of stepping", () => {
    const leg = planLeg(g, -90, 0, 40, 0, 100, 20, false);
    const first = poseAt(leg, 0);
    const last = poseAt(leg, 1);
    expect(first.x).toBe(-90);
    expect(first.y).toBeCloseTo(topHeight(0));
    expect(last.x).toBeCloseTo(40);
    expect(last.y).toBeCloseTo(topHeight(1));
    // Heights along the way never jump by a whole terrace between neighbouring samples.
    const ys = Array.from({ length: 101 }, (_, i) => poseAt(leg, i / 100).y);
    const step = topHeight(1) - topHeight(0);
    for (let i = 1; i < ys.length; i++) expect(Math.abs(ys[i] - ys[i - 1])).toBeLessThan(step * 0.75);
    // Heading east (+x).
    expect(poseAt(leg, 0.5).yaw).toBeCloseTo(Math.PI / 2);
  });

  it("zooms from the start view to the stop's view, pulling back on long trips", () => {
    const leg = planLeg(g, -90, 0, 90, 0, 10, 20, false);
    expect(poseAt(leg, 0).distance).toBeCloseTo(10);
    expect(poseAt(leg, 1).distance).toBeCloseTo(20);
    expect(poseAt(leg, 0.5).distance).toBeGreaterThan(20);
    expect(leg.duration).toBeGreaterThanOrEqual(1800);
    expect(leg.duration).toBeLessThanOrEqual(6500);
  });

  it("jumps straight there under reduced motion", () => {
    expect(planLeg(g, -90, 0, 90, 0, 10, 20, true).duration).toBe(0);
  });

  it("parks beside a building on the side it comes from", () => {
    const [x, z] = parkingSpot(-100, 0, 0, 0, 4, 2);
    expect(z).toBeCloseTo(0);
    expect(x).toBeLessThan(-3);
    expect(x).toBeGreaterThan(-6);
  });
});
