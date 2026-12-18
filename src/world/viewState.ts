import type { Poly } from "../lib/geometry";
import type { WorldView } from "./lod";

/** Per-frame view data shared by the scene components (mutable, not React state). */
export const viewState = {
  /** Bumped whenever views are recomputed. */
  version: 0,
  /** Bumped when the set of drawn regions / visible buildings changes. */
  structure: 0,
  structureKey: "",
  views: [] as WorldView[],
  footprint: [] as Poly,
  /** Breadcrumb chain in the main world. */
  focus: [] as string[],
  focusKey: "",
};

export function viewOf(world: string): WorldView | undefined {
  return viewState.views.find((v) => v.world === world);
}
