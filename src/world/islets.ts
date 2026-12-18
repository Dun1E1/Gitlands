/** Submodule islets: small islands offshore, bridged to the coast nearest their mount dir. */
import { LAYOUT, WORLD } from "../config";
import { layoutClient } from "../layout/client";
import type { WorldInfo } from "../store";

export interface Islet {
  world: string;
  id: string;
  name: string;
  path: string;
  x: number;
  z: number;
  /** Bridge start on the coast. */
  bx: number;
  bz: number;
}

export function isletsOf(w: WorldInfo): Islet[] {
  const wl = layoutClient().worlds.get(w.id);
  if (!wl) return [];
  const subs = Object.values(w.snapshot.nodes).filter((n) => n.kind === "submodule");
  const out: Islet[] = [];
  const R = LAYOUT.worldRadius;
  const used: number[] = [];
  for (const s of subs.sort((a, b) => (a.path < b.path ? -1 : 1))) {
    // Deepest laid-out ancestor region gives the direction.
    let p = s.parent;
    let reg = p ? wl.regions.get(p) : undefined;
    while (!reg && p) {
      p = w.snapshot.nodes[p]?.parent ?? null;
      reg = p ? wl.regions.get(p) : undefined;
    }
    const c = reg && reg.depth > 0 ? reg.centroid : [0.0001, -1];
    let ang = Math.atan2(c[1], c[0]);
    while (used.some((u) => Math.abs(u - ang) < 0.22)) ang += 0.23;
    used.push(ang);
    const dist = R + WORLD.isletOffshore;
    out.push({
      world: w.id,
      id: s.id,
      name: s.name,
      path: s.path,
      x: w.offset[0] + Math.cos(ang) * dist,
      z: w.offset[1] + Math.sin(ang) * dist,
      bx: w.offset[0] + Math.cos(ang) * R * 0.96,
      bz: w.offset[1] + Math.sin(ang) * R * 0.96,
    });
  }
  return out;
}
