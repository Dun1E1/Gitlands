/**
 * Scene extras: biome decorations, villagers (authors), commit highlight paths, the search
 * pin, and submodule islets with bridges.
 */
import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshToonMaterial,
  Quaternion,
  Vector3,
  BoxGeometry,
  TorusGeometry,
  MeshBasicMaterial,
} from "three";
import { LAYOUT, WORLD } from "../config";
import { layoutClient } from "../layout/client";
import { isDistrictId } from "../layout/weights";
import { biomeOf, type Biome } from "../lib/classify";
import { bbox, pointInPolygon } from "../lib/geometry";
import { authorColor, PALETTES } from "../lib/palette";
import { rngFor } from "../lib/prng";
import { useApp } from "../store";
import { regionNode } from "./colors";
import { isletsOf } from "./islets";
import { topHeight } from "./lod";
import { decoModel, pinModel, villagerModel, type DecoType } from "./models";
import { patchMaterial, toonGradient } from "./shaders";
import { viewState } from "./viewState";

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _c = new Color();
const UP = new Vector3(0, 1, 0);

function instanced(geo: BufferGeometry, cap: number, bob = 0): InstancedMesh {
  const mat = patchMaterial(new MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() }), { bob });
  const m = new InstancedMesh(geo, mat, cap);
  m.instanceMatrix.setUsage(DynamicDrawUsage);
  m.count = 0;
  m.frustumCulled = false;
  m.setColorAt(0, new Color(1, 1, 1));
  return m;
}

const DECO_FOR: Record<Biome, Array<[DecoType, string]>> = {
  meadow: [["roundTree", "#7cc46a"], ["flowers", "#ffffff"], ["roundTree", "#94d07a"]],
  autumn: [["coneTree", "#e8904a"], ["roundTree", "#f0b048"], ["coneTree", "#d86a3a"]],
  jungle: [["roundTree", "#3f9a5a"], ["coneTree", "#2f7a48"], ["roundTree", "#58b06a"]],
  beach: [["palm", "#6cbf6a"], ["rock", "#e0d0a8"]],
  farmland: [["wheat", "#e8c860"], ["wheat", "#d8b848"], ["roundTree", "#8cc46a"]],
  highlands: [["rock", "#a8a49c"], ["rock", "#bcb8b0"], ["coneTree", "#6a9a7a"]],
  flowers: [["flowers", "#f8a8c8"], ["flowers", "#c8a8f8"], ["flowers", "#ffe27a"]],
  plaza: [["rock", "#d8d4cc"], ["roundTree", "#8cc46a"]],
  grassland: [["roundTree", "#8cc46a"], ["flowers", "#ffffff"]],
  fog: [["rock", "#e0e4ea"]],
};

const DECOS: DecoType[] = ["roundTree", "coneTree", "rock", "flowers", "palm", "wheat"];
const MAX_DECO = 6000;

export function Extras() {
  const group = useMemo(() => new Group(), []);
  const parts = useMemo(() => {
    const deco = new Map<DecoType, InstancedMesh>();
    for (const t of DECOS) {
      const m = instanced(decoModel(t), MAX_DECO);
      deco.set(t, m);
      group.add(m);
    }
    const villagers = instanced(villagerModel(), 512, 0.12);
    group.add(villagers);
    const pin = new Mesh(pinModel(), patchMaterial(new MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() })));
    pin.visible = false;
    group.add(pin);
    const lines = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: "#ffe680", transparent: true, opacity: 0.95, blending: AdditiveBlending, depthTest: false }));
    lines.frustumCulled = false;
    lines.renderOrder = 10;
    group.add(lines);
    const rings = new InstancedMesh(new TorusGeometry(1, 0.12, 6, 20), patchMaterial(new MeshBasicMaterial({ color: "#ffe680", transparent: true, opacity: 0.85, depthTest: false })), 4096);
    rings.count = 0;
    rings.frustumCulled = false;
    rings.renderOrder = 11;
    group.add(rings);
    const isle = instanced(new CylinderGeometry(1, 1.15, 1, 16).toNonIndexed(), 64);
    const isleGeo = isle.geometry;
    const cols = new Float32Array(isleGeo.getAttribute("position").count * 3).fill(1);
    isleGeo.setAttribute("color", new BufferAttribute(cols, 3));
    group.add(isle);
    const bridge = instanced(new BoxGeometry(1, 1, 1).toNonIndexed(), 64);
    const bcols = new Float32Array(bridge.geometry.getAttribute("position").count * 3).fill(1);
    bridge.geometry.setAttribute("color", new BufferAttribute(bcols, 3));
    group.add(bridge);
    group.add(villagers);
    return { deco, villagers, pin, lines, rings, isle, bridge, key: "", hkey: "" };
  }, [group]);

  useFrame((state) => {
    const st = useApp.getState();
    const pal = PALETTES[st.settings.palette];
    const t = state.clock.elapsedTime;

    // --- decorations + villagers + islets (rebuilt when the drawn set changes)
    const key = [viewState.structure, st.settings.decorations, st.settings.flat, st.settings.villagers, st.settings.heat, st.history ? 1 : 0, st.worlds.length].join("|");
    if (key !== parts.key) {
      parts.key = key;
      const counts = new Map<DecoType, number>();
      let villagers = 0;
      const showDeco = st.settings.decorations && !st.settings.flat;
      let isles = 0;
      for (const v of viewState.views) {
        const w = st.worlds.find((x) => x.id === v.world);
        const wl = layoutClient().worlds.get(v.world);
        if (!w || !wl) continue;
        const [ox, oz] = v.offset;
        for (const rv of v.regions) {
          const r = rv.r;
          if (r.depth === 0) continue;
          const node = regionNode(w.snapshot, r.id);
          const hasBuildings = v.buildingRegions.includes(r.id);
          if (showDeco && !rv.open && !hasBuildings) {
            const biome = biomeOf(node?.language, node?.ignored);
            const kinds = DECO_FOR[biome];
            const stale = st.settings.heat && w.kind === "main" && st.history && (st.history.nodes[node?.id ?? ""]?.churn ?? 0) === 0;
            const rnd = rngFor("deco:" + r.id);
            const side = Math.sqrt(r.area);
            const n = Math.min(stale ? 22 : 12, Math.max(2, Math.round(side / 8)));
            const scale = Math.max(0.5, Math.min(26, side * 0.07));
            const b = bbox(r.shape);
            for (let i = 0, tries = 0; i < n && tries < n * 6; tries++) {
              const x = b.minX + rnd() * (b.maxX - b.minX);
              const z = b.minY + rnd() * (b.maxY - b.minY);
              const [type, color] = kinds[Math.floor(rnd() * kinds.length)];
              if (!pointInPolygon([x, z], r.shape)) continue;
              const m = parts.deco.get(type)!;
              const k = counts.get(type) ?? 0;
              if (k >= MAX_DECO) break;
              const sc = scale * (0.7 + rnd() * 0.6);
              _q.setFromAxisAngle(UP, rnd() * Math.PI * 2);
              _m.compose(_p.set(x + ox, topHeight(r.depth), z + oz), _q, _s.set(sc, sc, sc));
              m.setMatrixAt(k, _m);
              _c.set(color);
              if (stale) _c.lerp(new Color(pal.heatCold), 0.5);
              m.setColorAt(k, _c);
              counts.set(type, k + 1);
              i++;
            }
          }
          // Villagers stand in the regions their author owns most.
          if (st.settings.villagers && w.kind === "main" && st.history && node && !isDistrictId(r.id) && rv.px > 70 && villagers < 512) {
            const owner = st.history.nodes[node.id]?.topAuthors[0];
            if (owner && owner.share >= 0.4) {
              const rnd = rngFor("villager:" + r.id);
              const ang = rnd() * Math.PI * 2;
              const rr = Math.sqrt(r.area) * 0.12;
              const sc = Math.max(0.8, Math.min(14, Math.sqrt(r.area) * 0.035));
              _q.setFromAxisAngle(UP, rnd() * Math.PI * 2);
              _m.compose(_p.set(r.centroid[0] + ox + Math.cos(ang) * rr, topHeight(r.depth), r.centroid[1] + oz + Math.sin(ang) * rr), _q, _s.set(sc, sc, sc));
              parts.villagers.setMatrixAt(villagers, _m);
              parts.villagers.setColorAt(villagers, _c.setStyle(authorColor(owner.name)));
              villagers++;
            }
          }
        }
        for (const islet of isletsOf(w)) {
          if (isles >= 60) break;
          const R = WORLD.isletRadius;
          _m.compose(_p.set(islet.x, WORLD.baseHeight * 0.5, islet.z), _q.identity(), _s.set(R, WORLD.baseHeight + 1, R));
          parts.isle.setMatrixAt(isles, _m);
          parts.isle.setColorAt(isles, _c.set(pal.biome.grassland));
          const dx = islet.x - islet.bx;
          const dz = islet.z - islet.bz;
          const len = Math.hypot(dx, dz) - R * 0.9;
          _q.setFromAxisAngle(UP, -Math.atan2(dz, dx));
          _m.compose(_p.set(islet.bx + (dx / Math.hypot(dx, dz)) * len * 0.5, WORLD.baseHeight + 0.4, islet.bz + (dz / Math.hypot(dx, dz)) * len * 0.5), _q, _s.set(len, 0.6, 7));
          parts.bridge.setMatrixAt(isles, _m);
          parts.bridge.setColorAt(isles, _c.set("#c89868"));
          isles++;
        }
      }
      for (const [t2, m] of parts.deco) {
        m.count = counts.get(t2) ?? 0;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
      parts.villagers.count = villagers;
      parts.villagers.instanceMatrix.needsUpdate = true;
      if (parts.villagers.instanceColor) parts.villagers.instanceColor.needsUpdate = true;
      for (const m of [parts.isle, parts.bridge]) {
        m.count = isles;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
    }

    // --- commit highlight: glowing paths between touched files + pulsing rings
    const main = st.worlds.find((w) => w.kind === "main");
    const wl = layoutClient().worlds.get("main");
    const hkey = `${st.highlight?.sha ?? ""}|${wl?.version ?? 0}`;
    if (hkey !== parts.hkey) {
      parts.hkey = hkey;
      const pts: Vector3[] = [];
      if (st.highlight && wl && main) {
        for (const id of [...st.highlight.ids].sort((a, b) => (main.snapshot.nodes[a].path < main.snapshot.nodes[b].path ? -1 : 1))) {
          const b = wl.buildings.get(id);
          if (b) {
            pts.push(new Vector3(b.x, topHeight(wl.regions.get(b.region)?.depth ?? 1) + b.height + 0.5, b.y));
            continue;
          }
          let p = main.snapshot.nodes[id]?.parent ?? null;
          while (p && !wl.regions.get(p)) p = main.snapshot.nodes[p]?.parent ?? null;
          const r = p ? wl.regions.get(p) : undefined;
          if (r) pts.push(new Vector3(r.centroid[0], topHeight(r.depth) + 1, r.centroid[1]));
        }
      }
      const seg: number[] = [];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        // A gentle arc between consecutive files.
        const steps = 12;
        const lift = a.distanceTo(b) * 0.15;
        let prev = a;
        for (let k = 1; k <= steps; k++) {
          const u = k / steps;
          const cur = new Vector3().lerpVectors(a, b, u);
          cur.y += Math.sin(Math.PI * u) * lift;
          seg.push(prev.x, prev.y, prev.z, cur.x, cur.y, cur.z);
          prev = cur;
        }
      }
      parts.lines.geometry.dispose();
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(seg), 3));
      parts.lines.geometry = g;
      parts.rings.count = Math.min(pts.length, 4096);
      pts.forEach((p, i) => {
        if (i >= 4096) return;
        _q.setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
        _m.compose(p, _q, _s.set(1.5, 1.5, 1.5));
        parts.rings.setMatrixAt(i, _m);
      });
      parts.rings.instanceMatrix.needsUpdate = true;
    }
    const pulse = 1 + 0.25 * Math.sin(t * 4);
    parts.rings.scale.setScalar(1);
    (parts.rings.material as MeshBasicMaterial).opacity = 0.55 + 0.35 * Math.sin(t * 4) * 0.5 + 0.2;
    void pulse;

    // --- search pin
    const pin = st.pin;
    parts.pin.visible = false;
    if (pin) {
      const w = st.worlds.find((x) => x.id === pin.world);
      const pwl = layoutClient().worlds.get(pin.world);
      if (w && pwl) {
        const b = pwl.buildings.get(pin.id);
        const r = pwl.regions.get(pin.id);
        const [ox, oz] = w.offset;
        if (b) {
          const y = topHeight(pwl.regions.get(b.region)?.depth ?? 1) + b.height + 0.4;
          parts.pin.position.set(b.x + ox, y + Math.sin(t * 2.5) * 0.15 * b.size, b.y + oz);
          parts.pin.scale.setScalar(Math.max(0.6, b.size * 0.9));
          parts.pin.visible = true;
        } else if (r) {
          const s = Math.max(1, Math.sqrt(r.area) * 0.08);
          parts.pin.position.set(r.centroid[0] + ox, topHeight(r.depth) + Math.sin(t * 2.5) * 0.15 * s, r.centroid[1] + oz);
          parts.pin.scale.setScalar(s);
          parts.pin.visible = true;
        }
      }
    }
    void LAYOUT;
  }, -3);

  return <primitive object={group} />;
}
