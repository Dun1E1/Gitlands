/**
 * Town life: streets between the sub-regions of every open region, cars driving on them, and
 * villagers (authors) walking — along the sidewalks of open regions, or wandering around the
 * closed regions they own. Everything freezes under reduced motion.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshToonMaterial,
  Quaternion,
  Vector3,
} from "three";
import { LIFE } from "../config";
import { layoutClient } from "../layout/client";
import { borderGap } from "../layout/shape";
import { isDistrictId } from "../layout/weights";
import { area, bbox, distToBoundary, pointInPolygon, type Poly } from "../lib/geometry";
import { authorColor, PALETTES, type Palette } from "../lib/palette";
import { rngFor } from "../lib/prng";
import { useApp } from "../store";
import { prefersReducedMotion } from "../store/settings";
import { maxChurnOf, regionNode } from "./colors";
import { topHeight } from "./lod";
import { carModel, villagerModel } from "./models";
import { agentPose, buildRoadGraph, spawnAgent, stepAgent, type Agent, type RoadGraph } from "./roads";
import { patchMaterial, toonGradient } from "./shaders";
import { viewState } from "./viewState";

/** The street network of one open region, in its world's coordinates. */
interface Net {
  key: string;
  world: string;
  region: string;
  ox: number;
  oz: number;
  y: number;
  g: RoadGraph;
}

interface Car {
  net: Net;
  a: Agent;
  yaw: number;
  color: Color;
}

/** A villager either walks the sidewalks of a net, or wanders inside a closed region. */
interface Villager {
  key: string;
  color: Color;
  size: number;
  yaw: number;
  road?: { net: Net; a: Agent; side: number };
  wander?: { poly: Poly; ox: number; oz: number; y: number; x: number; z: number; tx: number; tz: number; wait: number; rnd: () => number };
}

/** Counts and a sample position, for tests and debugging (window.__gitlands.traffic). */
export const trafficStats = { nets: 0, streets: 0, cars: 0, villagers: 0, walkers: 0, firstCar: null as null | { x: number; z: number } };

const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const UP = new Vector3(0, 1, 0);
const _first = new Vector3();

function instanced(geo: BufferGeometry, cap: number, bob = 0): InstancedMesh {
  const mat = patchMaterial(new MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() }), { bob });
  const m = new InstancedMesh(geo, mat, cap);
  m.instanceMatrix.setUsage(DynamicDrawUsage);
  m.count = 0;
  m.frustumCulled = false;
  m.setColorAt(0, new Color(1, 1, 1));
  return m;
}

/** Turn toward `target` along the shorter way round. */
function turn(yaw: number, target: number, k: number): number {
  let d = target - yaw;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return yaw + d * Math.min(1, k);
}

/** Ribbons for every street, round-ish junctions, and a dashed centre line. */
function roadGeometry(nets: Net[], pal: Palette): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const road = new Color(pal.road);
  const line = new Color(pal.roadLine);
  const tri = (c: Color, y: number, ...pts: Array<[number, number]>) => {
    for (const [x, z] of pts) {
      pos.push(x, y, z);
      col.push(c.r, c.g, c.b);
    }
  };
  for (const net of nets) {
    const { g, ox, oz } = net;
    const hw = g.width / 2;
    const y = net.y + Math.max(0.02, g.width * 0.01);
    for (const e of g.edges) {
      const [ax, az] = g.nodes[e.a];
      const [bx, bz] = g.nodes[e.b];
      const dx = (bx - ax) / e.len;
      const dz = (bz - az) / e.len;
      const nx = -dz * hw;
      const nz = dx * hw;
      const p1: [number, number] = [ax + nx + ox, az + nz + oz];
      const p2: [number, number] = [ax - nx + ox, az - nz + oz];
      const p3: [number, number] = [bx - nx + ox, bz - nz + oz];
      const p4: [number, number] = [bx + nx + ox, bz + nz + oz];
      tri(road, y, p1, p2, p3);
      tri(road, y, p1, p3, p4);
      // Dashes, kept clear of the junctions.
      const dash = g.width * 0.45;
      const step = g.width * 1.1;
      const dw = g.width * 0.04;
      const ly = y + g.width * 0.004;
      for (let s = hw * 1.5; s + dash < e.len - hw * 1.5; s += step) {
        const sx = ax + dx * s + ox;
        const sz = az + dz * s + oz;
        const ex = sx + dx * dash;
        const ez = sz + dz * dash;
        const wx = -dz * dw;
        const wz = dx * dw;
        tri(line, ly, [sx + wx, sz + wz], [sx - wx, sz - wz], [ex - wx, ez - wz]);
        tri(line, ly, [sx + wx, sz + wz], [ex - wx, ez - wz], [ex + wx, ez + wz]);
      }
    }
    // Junctions: an octagon at every node so corners don't show gaps.
    g.nodes.forEach(([x, z], i) => {
      if (!g.adj[i].length) return;
      const cx = x + ox;
      const cz = z + oz;
      for (let k = 0; k < 8; k++) {
        const a0 = (k / 8) * Math.PI * 2;
        const a1 = ((k + 1) / 8) * Math.PI * 2;
        tri(road, y, [cx, cz], [cx + Math.cos(a0) * hw, cz + Math.sin(a0) * hw], [cx + Math.cos(a1) * hw, cz + Math.sin(a1) * hw]);
      }
    });
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("color", new BufferAttribute(new Float32Array(col), 3));
  const normals = new Float32Array(pos.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  geo.setAttribute("normal", new BufferAttribute(normals, 3));
  return geo;
}

/** A random spot inside `poly`, at least `margin` from its edge (falls back to the centre). */
function spotIn(poly: Poly, margin: number, rnd: () => number): [number, number] {
  const b = bbox(poly);
  for (let i = 0; i < 12; i++) {
    const p: [number, number] = [b.minX + rnd() * (b.maxX - b.minX), b.minY + rnd() * (b.maxY - b.minY)];
    if (pointInPolygon(p, poly) && distToBoundary(p, poly) >= margin) return p;
  }
  return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
}

export function Traffic() {
  const group = useMemo(() => new Group(), []);
  const parts = useMemo(() => {
    const roadMat = patchMaterial(new MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient(), side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    const roads = new Mesh(new BufferGeometry(), roadMat);
    roads.frustumCulled = false;
    const cars = instanced(carModel(), LIFE.maxCars, 0.01);
    const villagers = instanced(villagerModel(), LIFE.maxVillagers, 0.12);
    group.add(roads, cars, villagers);
    return { roads, cars, villagers, key: "", carList: [] as Car[], villagerList: [] as Villager[], nets: new Map<string, Net>() };
  }, [group]);

  useEffect(
    () => () => {
      parts.roads.geometry.dispose();
      (parts.roads.material as MeshToonMaterial).dispose();
    },
    [parts],
  );

  useFrame((state, delta) => {
    const st = useApp.getState();
    const pal = PALETTES[st.settings.palette];
    const versions = st.worlds.map((w) => layoutClient().worlds.get(w.id)?.version ?? 0).join(",");
    const key = [viewState.structure, versions, st.settings.palette, st.settings.traffic, st.settings.villagers, st.history?.windowEnd ?? "", st.worlds.map((w) => w.id).join("|")].join("/");

    if (key !== parts.key) {
      parts.key = key;
      rebuild();
    }

    const reduced = prefersReducedMotion(st.settings);
    const dt = reduced ? 0 : Math.min(delta, 0.1);

    // --- cars
    let n = 0;
    for (const car of parts.carList) {
      const { g } = car.net;
      if (dt > 0) stepAgent(g, car.a, dt, Math.random);
      const p = agentPose(g, car.a, g.width * LIFE.lane);
      car.yaw = dt > 0 ? turn(car.yaw, Math.atan2(p.dx, p.dz), dt * 12) : Math.atan2(p.dx, p.dz);
      const sc = g.width * LIFE.carLength;
      _q.setFromAxisAngle(UP, car.yaw);
      _m.compose(_p.set(p.x + car.net.ox, car.net.y, p.z + car.net.oz), _q, _s.set(sc, sc, sc));
      parts.cars.setMatrixAt(n, _m);
      if (n === 0) _first.copy(_p);
      n++;
    }
    parts.cars.count = n;
    trafficStats.cars = n;
    trafficStats.firstCar = parts.carList[0] ? { x: _first.x, z: _first.z } : null;
    parts.cars.instanceMatrix.needsUpdate = true;

    // --- villagers
    let v = 0;
    for (const vil of parts.villagerList) {
      let x: number;
      let z: number;
      let y: number;
      let heading = vil.yaw;
      if (vil.road) {
        const { net, a, side } = vil.road;
        if (dt > 0) {
          stepAgent(net.g, a, dt, Math.random);
          // Now and then, stop for a chat.
          if (a.wait === 0 && Math.random() < dt * 0.08) a.wait = LIFE.pauseMin + Math.random() * (LIFE.pauseMax - LIFE.pauseMin);
        }
        const p = agentPose(net.g, a, net.g.width * LIFE.sidewalk * side);
        x = p.x + net.ox;
        z = p.z + net.oz;
        y = net.y;
        if (a.wait === 0) heading = Math.atan2(p.dx, p.dz);
      } else {
        const w = vil.wander!;
        if (dt > 0) {
          if (w.wait > 0) w.wait = Math.max(0, w.wait - dt);
          else {
            const dx = w.tx - w.x;
            const dz = w.tz - w.z;
            const d = Math.hypot(dx, dz);
            const stepLen = vil.size * LIFE.wanderSpeed * dt;
            if (d <= stepLen) {
              w.x = w.tx;
              w.z = w.tz;
              w.wait = LIFE.pauseMin + w.rnd() * (LIFE.pauseMax - LIFE.pauseMin);
              [w.tx, w.tz] = spotIn(w.poly, vil.size * 0.8, w.rnd);
            } else {
              w.x += (dx / d) * stepLen;
              w.z += (dz / d) * stepLen;
              heading = Math.atan2(dx, dz);
            }
          }
        }
        x = w.x + w.ox;
        z = w.z + w.oz;
        y = w.y;
      }
      vil.yaw = dt > 0 ? turn(vil.yaw, heading, dt * 10) : heading;
      _q.setFromAxisAngle(UP, vil.yaw);
      _m.compose(_p.set(x, y, z), _q, _s.set(vil.size, vil.size, vil.size));
      parts.villagers.setMatrixAt(v, _m);
      v++;
    }
    parts.villagers.count = v;
    trafficStats.villagers = v;
    parts.villagers.instanceMatrix.needsUpdate = true;
    void state;

    function rebuild() {
      const nets = new Map<string, Net>();
      const regionNet = new Map<string, Net>();
      // Street networks for every open region deep enough to have towns.
      for (const view of viewState.views) {
        const wl = layoutClient().worlds.get(view.world);
        if (!wl) continue;
        const [ox, oz] = view.offset;
        for (const rv of view.regions) {
          const r = rv.r;
          if (!rv.open || r.depth < LIFE.minDepth) continue;
          const cells = (wl.tree.nodes[r.id]?.regions ?? []).map((c) => wl.regions.get(c)?.cell).filter((c): c is Poly => !!c && c.length >= 3);
          if (cells.length < 2) continue;
          const nkey = `${view.world}:${r.id}:${wl.version}`;
          const prev = parts.nets.get(nkey);
          const width = borderGap(area(r.inner)) * LIFE.roadWidth;
          const net: Net = prev ?? { key: nkey, world: view.world, region: r.id, ox, oz, y: topHeight(r.depth), g: buildRoadGraph(cells, r.inner, width, LIFE.snap) };
          if (!net.g.edges.length) continue;
          nets.set(nkey, net);
          regionNet.set(`${view.world}:${r.id}`, net);
        }
      }

      // Roads.
      parts.roads.geometry.dispose();
      parts.roads.geometry = roadGeometry([...nets.values()], pal);

      // Cars: more on busy streets (recent churn), kept where their street survives.
      const oldCars = new Map<string, Car[]>();
      for (const c of parts.carList) {
        if (!oldCars.has(c.net.key)) oldCars.set(c.net.key, []);
        oldCars.get(c.net.key)!.push(c);
      }
      const cars: Car[] = [];
      if (st.settings.traffic) {
        for (const net of nets.values()) {
          if (cars.length >= LIFE.maxCars) break;
          const w = st.worlds.find((x) => x.id === net.world);
          let activity = 1;
          if (w && st.history && w.kind === "main") {
            const max = maxChurnOf(st.history, w.snapshot);
            const churn = st.history.nodes[net.region]?.churn ?? 0;
            activity = max > 0 ? 0.35 + 1.3 * (churn / max) : 1;
          }
          const want = Math.min(LIFE.maxCarsPerRegion, LIFE.maxCars - cars.length, Math.max(1, Math.round((net.g.length / (net.g.width * LIFE.carSpacing)) * activity)));
          const kept = (oldCars.get(net.key) ?? []).slice(0, want);
          cars.push(...kept);
          const rnd = rngFor("cars:" + net.key);
          for (let i = kept.length; i < want; i++) {
            const a = spawnAgent(net.g, rnd, net.g.width * LIFE.carSpeed);
            if (!a) break;
            const p = agentPose(net.g, a, 0);
            cars.push({ net, a, yaw: Math.atan2(p.dx, p.dz), color: new Color(pal.cars[Math.floor(rnd() * pal.cars.length)]) });
          }
        }
      }
      parts.carList = cars;
      cars.forEach((c, i) => parts.cars.setColorAt(i, c.color));
      if (parts.cars.instanceColor) parts.cars.instanceColor.needsUpdate = true;

      // Villagers: one per region whose main author owns ≥ 40% of the recent work.
      const oldVillagers = new Map(parts.villagerList.map((x) => [x.key, x]));
      const villagers: Villager[] = [];
      if (st.settings.villagers && st.history) {
        for (const view of viewState.views) {
          const w = st.worlds.find((x) => x.id === view.world);
          if (!w || w.kind !== "main") continue;
          const [ox, oz] = view.offset;
          for (const rv of view.regions) {
            const r = rv.r;
            if (r.depth === 0 || isDistrictId(r.id) || rv.px <= 70 || villagers.length >= LIFE.maxVillagers) continue;
            const node = regionNode(w.snapshot, r.id);
            const owner = node ? st.history.nodes[node.id]?.topAuthors[0] : undefined;
            if (!node || !owner || owner.share < 0.4) continue;
            const net = rv.open ? regionNet.get(`${view.world}:${r.id}`) : undefined;
            const vkey = `${view.world}:${r.id}:${net ? "road:" + net.key : "wander"}`;
            const old = oldVillagers.get(vkey);
            if (old) {
              villagers.push(old);
              continue;
            }
            const rnd = rngFor("villager:" + r.id);
            const color = new Color().setStyle(authorColor(owner.name));
            if (net) {
              const a = spawnAgent(net.g, rnd, net.g.width * LIFE.walkSpeed);
              if (!a) continue;
              villagers.push({ key: vkey, color, size: net.g.width * LIFE.walkerSize, yaw: 0, road: { net, a, side: rnd() < 0.5 ? 1 : -1 } });
            } else if (!rv.open) {
              const size = Math.max(0.8, Math.min(14, Math.sqrt(r.area) * 0.035));
              const [x, z] = spotIn(r.shape, size, rnd);
              const [tx, tz] = spotIn(r.shape, size, rnd);
              villagers.push({ key: vkey, color, size, yaw: rnd() * Math.PI * 2, wander: { poly: r.shape, ox, oz, y: topHeight(r.depth), x, z, tx, tz, wait: rnd() * LIFE.pauseMax, rnd } });
            }
          }
        }
      }
      parts.villagerList = villagers;
      villagers.forEach((x, i) => parts.villagers.setColorAt(i, x.color));
      if (parts.villagers.instanceColor) parts.villagers.instanceColor.needsUpdate = true;
      parts.nets = nets;
      trafficStats.nets = nets.size;
      trafficStats.streets = [...nets.values()].reduce((s, x) => s + x.g.edges.length, 0);
      trafficStats.walkers = villagers.filter((x) => x.road).length;
    }
  }, -3);

  return <primitive object={group} />;
}
