/** Region colors: biome by language, terrace shading, heat, ownership, fog. */
import { Color } from "three";
import { isDistrictId } from "../layout/weights";
import { biomeOf } from "../lib/classify";
import { authorColor, PALETTES } from "../lib/palette";
import type { HistorySummary, MapNode, RepoSnapshot } from "../lib/types";
import type { Settings } from "../store/settings";

const tmp = new Color();
const tmp2 = new Color();

export function dirIdOf(regionId: string): string {
  return isDistrictId(regionId) ? regionId.slice(0, -"~files".length) : regionId;
}

export function regionNode(snap: RepoSnapshot, regionId: string): MapNode | undefined {
  return snap.nodes[dirIdOf(regionId)];
}

/** Relative churn (0..1) of a node in the history window. */
export function heatOf(history: HistorySummary | null, id: string, maxChurn: number): number {
  const c = history?.nodes[id]?.churn ?? 0;
  return maxChurn > 0 ? Math.min(1, c / maxChurn) : 0;
}

export function maxChurnOf(history: HistorySummary | null, snap: RepoSnapshot): number {
  if (!history) return 0;
  let m = 0;
  for (const [id, h] of Object.entries(history.nodes)) if (id !== snap.rootId && snap.nodes[id]?.kind === "dir") m = Math.max(m, h.churn);
  return m;
}

export function regionColor(
  out: Color,
  snap: RepoSnapshot,
  regionId: string,
  depth: number,
  open: boolean,
  settings: Settings,
  history: HistorySummary | null,
  maxChurn: number,
): Color {
  const pal = PALETTES[settings.palette];
  const node = regionNode(snap, regionId);
  const biome = biomeOf(node?.language, node?.ignored);
  out.set(pal.biome[biome]);
  // Alternate terraces slightly so nesting reads as plateaus within plateaus.
  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);
  out.setHSL(hsl.h, hsl.s, Math.min(0.92, hsl.l + (depth % 2 ? 0.035 : -0.02)));
  if (isDistrictId(regionId)) out.lerp(tmp.set(pal.biome.plaza), 0.25);
  if (open && depth > 0) {
    // An open region's top becomes the paths between its children.
    out.lerp(tmp.set("#efe4cc"), 0.55);
  }
  if (settings.heat && history && node) {
    const h = heatOf(history, node.id, maxChurn);
    if (h > 0) out.lerp(tmp.set(pal.heatHot), 0.15 + 0.5 * h);
    else out.lerp(tmp2.set(pal.heatCold), 0.45);
  }
  if (settings.ownership && history && node) {
    const owner = history.nodes[node.id]?.topAuthors[0];
    if (owner) out.lerp(tmp.setStyle(authorColor(owner.name)), 0.55 * Math.min(1, owner.share + 0.3));
  }
  return out;
}
