/** Runs first every frame: camera rig → curvature → LOD views → layout requests. */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { Fog, type PerspectiveCamera } from "three";
import { LAYOUT, WORLD } from "../config";
import { layoutClient } from "../layout/client";
import { useApp } from "../store";
import { prefersReducedMotion } from "../store/settings";
import { computeWorldView, footprint } from "./lod";
import { rig } from "./rig";
import { shared } from "./shaders";
import { viewState } from "./viewState";

export function FrameDriver({ onViews }: { onViews?: () => void }) {
  const { camera, size } = useThree();
  const last = useRef({ rig: -1, layout: -1, w: 0, h: 0, worlds: "" });

  useEffect(() => {
    rig.resize(size.width, size.height);
  }, [size.width, size.height]);

  useFrame((state) => {
    const now = performance.now();
    const cam = camera as PerspectiveCamera;
    rig.update(now);
    rig.apply(cam);
    cam.updateMatrixWorld();

    const { settings, worlds, layoutTick, archipelago } = useApp.getState();
    const reduced = prefersReducedMotion(settings);
    shared.uTime.value = state.clock.elapsedTime;
    shared.uMotion.value = reduced ? 0 : 1;
    // Rolling horizon only when zoomed far out (and never in flat/reduced-motion mode).
    const far = Math.max(0, Math.min(1, (rig.distance - LAYOUT.worldRadius * 0.5) / (LAYOUT.worldRadius * 1.5)));
    // An archipelago (or a narrow view) is seen from much higher: keep the haze behind it.
    if (state.scene.fog instanceof Fog) {
      state.scene.fog.near = Math.max(2500, rig.distance * 1.3);
      state.scene.fog.far = Math.max(9000, rig.distance * 4);
    }
    shared.uCurve.value = settings.curvature && !archipelago && !settings.flat && !reduced ? WORLD.curvature * far * (LAYOUT.worldRadius / Math.max(rig.distance, 1)) : 0;
    shared.uCurveCenter.value.set(rig.x, rig.z);

    const worldsKey = worlds.map((w) => w.id).join("|");
    const l = last.current;
    if (l.rig === rig.version && l.layout === layoutTick && l.w === size.width && l.h === size.height && l.worlds === worldsKey) return;
    l.rig = rig.version;
    l.layout = layoutTick;
    l.w = size.width;
    l.h = size.height;
    l.worlds = worldsKey;

    const foot = footprint(cam);
    const views = [];
    for (const w of worlds) {
      const wl = layoutClient().worlds.get(w.id);
      if (!wl) continue;
      const v = computeWorldView(wl, w.offset, cam, foot, size.width, size.height, [rig.x, rig.z]);
      if (v.expand.length) layoutClient().expand(w.id, v.expand);
      views.push(v);
    }
    viewState.views = views;
    viewState.footprint = foot;
    viewState.version++;
    const keyParts: string[] = [];
    for (const v of views) {
      keyParts.push(v.world, String(layoutClient().worlds.get(v.world)?.version ?? 0));
      for (const r of v.regions) keyParts.push(r.open ? r.r.id + "+" : r.r.id);
      keyParts.push("|b", ...v.buildingRegions);
    }
    const key = keyParts.join(",");
    if (key !== viewState.structureKey) {
      viewState.structureKey = key;
      viewState.structure++;
    }
    const main = views.find((v) => v.world === "main");
    const fk = main?.focus.join("/") ?? "";
    if (fk !== viewState.focusKey) {
      viewState.focusKey = fk;
      viewState.focus = main?.focus ?? [];
    }
    onViews?.();
  }, -10);
  return null;
}
