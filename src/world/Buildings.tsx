/**
 * Buildings (files) + Git status markers, drawn with one InstancedMesh per model.
 * Untracked files are translucent blueprints, deleted/removed ones dashed ghosts.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import {
  BackSide,
  type BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  MeshBasicMaterial,
  MeshToonMaterial,
  Quaternion,
  Vector3,
  DynamicDrawUsage,
} from "three";
import { ANIM } from "../config";
import { layoutClient } from "../layout/client";
import { BUILDING_TYPES, buildingType, type BuildingType } from "../lib/classify";
import { easeOutBack, easeInOutCubic, clamp01 } from "../lib/geometry";
import { PALETTES } from "../lib/palette";
import type { FileStatus } from "../lib/types";
import { useApp, type CompareMark } from "../store";
import { prefersReducedMotion } from "../store/settings";
import { topHeight } from "./lod";
import { interiorView } from "./Interior";
import { buildingModel, markerModel, type MarkerType } from "./models";
import { patchMaterial, toonGradient } from "./shaders";
import { viewState } from "./viewState";

type Variant = "solid" | "blueprint" | "ghost";

interface Pose {
  x: number;
  z: number;
  y: number;
  size: number;
  height: number;
  rot: number;
}

interface Inst {
  key: string;
  world: string;
  id: string;
  type: BuildingType;
  variant: Variant;
  markers: MarkerType[];
  to: Pose;
  from: Pose;
  t0: number;
  /** Rise from below the ground (compare "added"). */
  rise: boolean;
}

const MARKERS: MarkerType[] = ["scaffold", "flag", "sparkle", "forsale", "balloon", "renamed", "added"];
const BOB: Partial<Record<MarkerType, number>> = { scaffold: 0.04, sparkle: 0.25, balloon: 0.18, flag: 0.03 };

/** Status → (variant, markers). Shape + icon + color for each state. */
function statusLook(status: FileStatus | undefined, mark: CompareMark | undefined): { variant: Variant; markers: MarkerType[] } {
  if (mark) {
    switch (mark) {
      case "added":
        return { variant: "solid", markers: ["added"] };
      case "removed":
        return { variant: "ghost", markers: ["forsale"] };
      case "modified":
        return { variant: "solid", markers: ["scaffold"] };
      case "renamed":
        return { variant: "solid", markers: ["renamed"] };
    }
  }
  switch (status) {
    case "modified":
      return { variant: "solid", markers: ["scaffold"] };
    case "staged":
      return { variant: "solid", markers: ["flag"] };
    case "untracked":
      return { variant: "blueprint", markers: ["sparkle"] };
    case "deleted":
      return { variant: "ghost", markers: ["forsale"] };
    case "conflicted":
      return { variant: "solid", markers: ["balloon"] };
    case "renamed":
      return { variant: "solid", markers: ["renamed", "flag"] };
    default:
      return { variant: "solid", markers: [] };
  }
}

class Pool {
  mesh: InstancedMesh;
  outline?: InstancedMesh;
  constructor(
    public group: Group,
    public geo: BufferGeometry,
    public mat: Material,
    public outlineMat: Material | null,
    public cap = 64,
  ) {
    this.mesh = this.make();
  }
  private make(): InstancedMesh {
    const m = new InstancedMesh(this.geo, this.mat, this.cap);
    m.instanceMatrix.setUsage(DynamicDrawUsage);
    m.count = 0;
    m.frustumCulled = false;
    m.setColorAt(0, new Color(1, 1, 1));
    this.group.add(m);
    if (this.outlineMat) {
      const o = new InstancedMesh(this.geo, this.outlineMat, this.cap);
      o.instanceMatrix = m.instanceMatrix;
      o.count = 0;
      o.frustumCulled = false;
      this.outline = o;
      this.group.add(o);
    }
    return m;
  }
  ensure(n: number) {
    if (n <= this.cap) return;
    while (this.cap < n) this.cap *= 2;
    this.group.remove(this.mesh);
    this.mesh.dispose();
    if (this.outline) {
      this.group.remove(this.outline);
      this.outline.dispose();
    }
    this.mesh = this.make();
  }
  setCount(n: number) {
    this.mesh.count = n;
    if (this.outline) this.outline.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  dispose() {
    this.group.remove(this.mesh);
    this.mesh.dispose();
    if (this.outline) {
      this.group.remove(this.outline);
      this.outline.dispose();
    }
  }
}

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _up = new Vector3(0, 1, 0);
const _c = new Color();

export function Buildings() {
  const group = useMemo(() => new Group(), []);
  const layer = useMemo(() => {
    const outlineMat = patchMaterial(new MeshBasicMaterial({ color: "#4a3b35", side: BackSide }), { outline: 0.035 });
    const solid = new Map<BuildingType, Pool>();
    const blueprint = new Map<BuildingType, Pool>();
    const ghost = new Map<BuildingType, Pool>();
    const toon = patchMaterial(new MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() }));
    const bpMat = patchMaterial(new MeshBasicMaterial({ color: "#6fa8e8", transparent: true, opacity: 0.45, depthWrite: false }));
    const ghostMat = patchMaterial(new MeshBasicMaterial({ color: "#b0b0b8", transparent: true, opacity: 0.3, depthWrite: false }));
    for (const t of BUILDING_TYPES) {
      const g = buildingModel(t);
      solid.set(t, new Pool(group, g, toon, outlineMat));
      blueprint.set(t, new Pool(group, g, bpMat, null));
      ghost.set(t, new Pool(group, g, ghostMat, null));
    }
    const markers = new Map<MarkerType, Pool>();
    for (const mk of MARKERS) {
      const mat = patchMaterial(new MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() }), { bob: BOB[mk] });
      markers.set(mk, new Pool(group, markerModel(mk), mat, null));
    }
    return { solid, blueprint, ghost, markers, insts: new Map<string, Inst>(), list: [] as Inst[], key: "", animUntil: 0, sel: "" };
  }, [group]);

  useEffect(
    () => () => {
      for (const pools of [layer.solid, layer.blueprint, layer.ghost, layer.markers]) for (const p of pools.values()) p.dispose();
    },
    [layer],
  );

  useFrame(() => {
    const st = useApp.getState();
    const now = performance.now();
    const reduced = prefersReducedMotion(st.settings);
    const key = [viewState.structure, st.statusVersion, st.settings.palette, st.worlds.map((w) => w.snapshot.scannedAt + (w.snapshot.atCommit ?? "") + (w.marks?.size ?? 0)).join()].join("|");
    const selKey = (st.selection?.world ?? "") + ":" + (st.selection?.id ?? "") + "/" + (st.hover?.id ?? "") + "/" + interiorView.id + interiorView.open.toFixed(3);
    const live = st.timeIndex === null && !st.compare;

    if (key !== layer.key) {
      layer.key = key;
      const next = new Map<string, Inst>();
      for (const v of viewState.views) {
        const w = st.worlds.find((x) => x.id === v.world);
        const wl = layoutClient().worlds.get(v.world);
        if (!w || !wl) continue;
        const [ox, oz] = v.offset;
        const recentReset = now - wl.resetAt < ANIM.morphMs;
        for (const b of v.buildings) {
          const node = w.snapshot.nodes[b.id];
          if (!node) continue;
          const region = wl.regions.get(b.region);
          const y = topHeight(region?.depth ?? 1);
          // By folder, not world id: islands trade ids when another becomes the main one.
          const k = w.root + ":" + b.id;
          const status = w.kind === "island" ? node.status : live ? st.statuses.get(b.id) : undefined;
          const mark = w.marks?.get(b.id);
          const look = statusLook(status, mark);
          const type = buildingType(node);
          const landmark = type === "lighthouse" || type === "castle";
          const to: Pose = { x: b.x + ox, z: b.y + oz, y, size: b.size, height: landmark ? Math.max(b.height, b.size * 1.2) : b.height, rot: b.rot };
          const old = layer.insts.get(k);
          let from: Pose;
          let t0 = now;
          if (old && old.to.x === to.x && old.to.z === to.z && old.to.height === to.height && old.to.size === to.size && old.to.y === to.y) {
            from = old.from;
            t0 = old.t0;
          } else if (old) {
            from = currentPose(old, now, reduced);
          } else {
            const pb = recentReset ? wl.prevBuildings.get(b.id) : undefined;
            from = pb ? { x: pb.x + ox, z: pb.y + oz, y, size: pb.size, height: pb.height, rot: pb.rot } : { ...to, height: 0.001 };
          }
          next.set(k, { key: k, world: v.world, id: b.id, type, variant: look.variant, markers: look.markers, to, from, t0, rise: mark === "added" && !old });
        }
      }
      layer.insts = next;
      layer.list = [...next.values()];
      layer.animUntil = now + ANIM.growMs + 50;
      layer.sel = "";
    }

    const animating = now < layer.animUntil;
    if (!animating && layer.sel === selKey) return;
    layer.sel = selKey;

    const pal = PALETTES[st.settings.palette];
    const counts = new Map<Pool, number>();
    const bump = (p: Pool) => {
      const n = (counts.get(p) ?? 0) + 1;
      counts.set(p, n);
      return n - 1;
    };
    // Size pools first.
    const need = new Map<Pool, number>();
    for (const inst of layer.list) {
      const pool = (inst.variant === "solid" ? layer.solid : inst.variant === "blueprint" ? layer.blueprint : layer.ghost).get(inst.type)!;
      need.set(pool, (need.get(pool) ?? 0) + 1);
      for (const mk of inst.markers) {
        const mp = layer.markers.get(mk)!;
        need.set(mp, (need.get(mp) ?? 0) + 1);
      }
    }
    for (const [p, n] of need) p.ensure(n);

    for (const inst of layer.list) {
      const pose = currentPose(inst, now, reduced);
      // An open building (interior) sinks away, leaving its floor plan.
      const opened = inst.id === interiorView.id && inst.world === interiorView.world ? interiorView.open : 0;
      if (opened > 0) pose.height *= 1 - opened;
      const pool = (inst.variant === "solid" ? layer.solid : inst.variant === "blueprint" ? layer.blueprint : layer.ghost).get(inst.type)!;
      const i = bump(pool);
      _q.setFromAxisAngle(_up, pose.rot);
      _p.set(pose.x, pose.y, pose.z);
      _s.set(pose.size, Math.max(0.001, pose.height), pose.size);
      _m.compose(_p, _q, _s);
      pool.mesh.setMatrixAt(i, _m);
      _c.set(pal.building[inst.type]);
      const selected = st.selection?.id === inst.id && st.selection.world === inst.world;
      const hovered = st.hover?.id === inst.id && st.hover.world === inst.world;
      if (selected) _c.lerp(new Color("#ffd75e"), 0.6);
      else if (hovered) _c.lerp(new Color("#ffffff"), 0.5);
      pool.mesh.setColorAt(i, _c);
      for (const mk of opened > 0.3 ? [] : inst.markers) {
        const mp = layer.markers.get(mk)!;
        const j = bump(mp);
        const s = Math.max(pose.size, 0.4);
        if (mk === "scaffold" || mk === "forsale" || mk === "added") _s.set(pose.size, mk === "scaffold" ? Math.max(pose.height, 0.4) : s, pose.size);
        else _s.set(s * 0.8, s * 0.8, s * 0.8);
        const top = mk === "flag" || mk === "sparkle" || mk === "balloon" || mk === "renamed" ? pose.height + (mk === "sparkle" ? s * 0.5 : 0) : 0;
        _p.set(pose.x + (mk === "renamed" ? pose.size * 0.55 : 0), pose.y + top, pose.z);
        _m.compose(_p, _q, _s);
        mp.mesh.setMatrixAt(j, _m);
        mp.mesh.setColorAt(j, _c.set(mk === "scaffold" ? pal.status.modified : mk === "flag" ? pal.status.staged : mk === "balloon" ? pal.status.conflicted : "#ffffff"));
      }
    }
    for (const pools of [layer.solid, layer.blueprint, layer.ghost, layer.markers]) for (const p of pools.values()) p.setCount(counts.get(p) ?? 0);
    buildingStats.buildings = layer.list.length;
    for (const [mk, p] of layer.markers) buildingStats.markers[mk] = counts.get(p) ?? 0;
    buildingStats.variants = { solid: 0, blueprint: 0, ghost: 0 };
    buildingStats.marked = {};
    for (const inst of layer.list) for (const mk of inst.markers) (buildingStats.marked[mk] ??= []).push(inst.id);
    for (const inst of layer.list) buildingStats.variants[inst.variant]++;
  }, -4);

  return <primitive object={group} />;
}

function currentPose(inst: Inst, now: number, reduced: boolean): Pose {
  const t = reduced ? 1 : clamp01((now - inst.t0) / ANIM.growMs);
  const { from, to } = inst;
  const e = easeInOutCubic(t);
  const g = easeOutBack(t);
  const grew = from.height <= 0.002;
  return {
    x: from.x + (to.x - from.x) * e,
    z: from.z + (to.z - from.z) * e,
    y: inst.rise ? to.y - to.height * (1 - e) : to.y,
    size: from.size + (to.size - from.size) * (grew ? g : e),
    height: grew ? to.height * g : from.height + (to.height - from.height) * e,
    rot: to.rot,
  };
}

/** Instance counts currently drawn (read by E2E tests via window.__gitlands). */
export const buildingStats = {
  buildings: 0,
  markers: {} as Record<string, number>,
  variants: {} as Record<string, number>,
  /** Node ids of visible buildings per marker (for tests and debugging). */
  marked: {} as Record<string, string[]>,
};
