import { describe, expect, it } from "vitest";
import { limits, nextDpr } from "./resolution";

describe("adaptive resolution", () => {
  const lim = limits("auto", 2);

  it("steps down when frames are slow, never below the floor", () => {
    expect(nextDpr(2, 40, lim, true)).toBe(1.6);
    expect(nextDpr(0.7, 40, lim, true)).toBe(0.6);
    expect(nextDpr(0.6, 40, lim, true)).toBe(0.6);
  });

  it("steps up when there's room, but not right after stepping down", () => {
    expect(nextDpr(1, 12, lim, true)).toBe(1.2);
    expect(nextDpr(1, 12, lim, false)).toBe(1);
    expect(nextDpr(1.9, 12, lim, true)).toBe(2);
  });

  it("holds steady in between", () => {
    expect(nextDpr(1.2, 20, lim, true)).toBe(1.2);
  });

  it("has a range per setting", () => {
    expect(limits("sharp", 2)).toMatchObject({ max: 2, min: 2 });
    expect(limits("smooth", 2)).toMatchObject({ max: 1, min: 0.5, idleFps: 20 });
    expect(limits("auto", 1)).toMatchObject({ max: 1, min: 0.6 });
    // 3x phones and odd values are capped.
    expect(limits("auto", 3).max).toBe(2);
  });
});
