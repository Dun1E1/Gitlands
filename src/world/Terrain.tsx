/** Terraced regions of every world as one merged, morphing mesh. */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Color, DoubleSide, type Mesh, MeshToonMaterial } from "three";
import { ANIM } from "../config";
import { layoutClient } from "../layout/client";
import { easeOutBack, resample } from "../lib/geometry";
import { PALETTES } from "../lib/palette";
import { useApp } from "../store";
import { prefersReducedMotion } from "../store/settings";
import { maxChurnOf, regionColor } from "./colors";
import { topHeight } from "./lod";
import { patchMaterial, toonGradient } from "./shaders";
import { buildTerrain, type TerrainItem } from "./terrainGeometry";
import { viewState } from "./viewState";

export function Terrain() {
  const mesh = useRef<Mesh>(null);
  const mix = useMemo(() => ({ value: 1 }), []);
  const material = useMemo(
    () => patchMaterial(new MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: DoubleSide }), { morph: true, mix }),
    [mix],
  );
  const built = useRef({ structure: -1, colors: "", t0: 0 });
  const lastShapes = useRef(new Map<string, { shape: [number, number][]; top: number }>());

  useEffect(() => () => material.dispose(), [material]);

  useFrame(() => {
    const st = useApp.getState();
    const colorKey = [st.settings.palette, st.settings.heat, st.settings.ownership, st.settings.algo, st.history?.windowEnd ?? "", st.history ? 1 : 0, st.worlds.map((w) => w.snapshot.scannedAt + (w.snapshot.atCommit ?? "")).join()].join("|");
    const b = built.current;
    const now = performance.now();
    if (b.structure !== viewState.structure || b.colors !== colorKey) {
      b.structure = viewState.structure;
      b.colors = colorKey;
      const items: TerrainItem[] = [];
      const color = new Color();
      const pal = PALETTES[st.settings.palette];
      for (const v of viewState.views) {
        const w = st.worlds.find((x) => x.id === v.world);
        const wl = layoutClient().worlds.get(v.world);
        if (!w || !wl) continue;
        const [ox, oz] = v.offset;
        const maxChurn = maxChurnOf(st.history, w.snapshot);
        for (const rv of v.regions) {
          const r = rv.r;
          const key = v.world + ":" + r.id;
          const top = topHeight(r.depth);
          const base = r.depth === 0 ? -4 : topHeight(r.depth - 1);
          if (r.depth === 0) color.set(pal.beach);
          else regionColor(color, w.snapshot, r.id, r.depth, rv.open, st.settings, w.kind === "main" ? st.history : null, maxChurn);
          const prev = lastShapes.current.get(key);
          items.push({ id: key, shape: r.shape, top, base, color: color.clone(), prevShape: prev?.shape, prevTop: prev?.top, ox, oz });
          if (r.depth === 0 && rv.open && wl.algo === "voronoi") {
            // Rivers between the countries: water just above the beach plateau.
            const rk = key + ":river";
            const shape = resample(r.inner, 160);
            const p = lastShapes.current.get(rk);
            items.push({ id: rk, shape, top: top + 0.04, base: top - 0.2, color: new Color(pal.river), prevShape: p?.shape, prevTop: p?.top, ox, oz, wallShade: 0 });
          }
        }
      }
      const geo = buildTerrain(items);
      const m = mesh.current;
      if (m) {
        m.geometry.dispose();
        m.geometry = geo;
      }
      const next = new Map<string, { shape: [number, number][]; top: number }>();
      for (const it of items) next.set(it.id, { shape: it.shape, top: it.top });
      lastShapes.current = next;
      b.t0 = now;
      mix.value = 0;
    }
    const reduced = prefersReducedMotion(st.settings);
    const t = reduced ? 1 : Math.min(1, (now - b.t0) / ANIM.growMs);
    mix.value = t >= 1 ? 1 : easeOutBack(t);
  }, -5);

  return <mesh ref={mesh} material={material} frustumCulled={false} receiveShadow />;
}
