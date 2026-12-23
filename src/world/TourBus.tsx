/**
 * The tour bus: on each new stop it drives from where it is to the stop, the camera riding
 * along behind it, then parks and the guide (TourGuide, in the UI) tells you about the place.
 * Under reduced motion it jumps straight to each stop.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { Mesh, MeshToonMaterial, Vector3 } from "three";
import { layoutClient } from "../layout/client";
import { idOf } from "./routes";
import { useApp } from "../store";
import { prefersReducedMotion } from "../store/settings";
import { busModel } from "./models";
import { frameRadius, rig } from "./rig";
import { curveDrop, patchMaterial, toonGradient } from "./shaders";
import { parkingSpot, planLeg, poseAt, type Ground, type Leg } from "./tourPath";

/** Bus length as a share of the camera distance (it stays the same size on screen). */
const BUS_SCALE = 0.05;

/** Where the guide's bubble goes on screen, and what the bus is doing (read by the UI and tests). */
export const tourView = {
  /** Stop the bus is at or driving to (-1 = no tour). */
  stop: -1,
  driving: false,
  /** Screen position (CSS px, in the canvas) of the point above the bus. */
  x: 0,
  y: 0,
  onScreen: false,
  /** Bus position in the world, for tests. */
  bus: { x: 0, z: 0 },
};

const drive = {
  leg: null as Leg | null,
  t0: 0,
  /** Stop being prepared (layout loading) or driven to. */
  target: -1,
  /** The tour the stops belong to. */
  tour: "",
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  visible: false,
  /** Camera target when the leg began (the view slides from there onto the bus). */
  cam0: [0, 0] as [number, number],
};

/** Finish the current drive now (Next while driving). */
export function skipDrive() {
  if (drive.leg) drive.t0 = -Infinity;
}

/** Where the main island is: the layout (and the legs planned on it) knows nothing of that. */
function islandOffset(): [number, number] {
  return useApp.getState().worlds.find((w) => w.kind === "main")?.offset ?? [0, 0];
}

function ground(): Ground | null {
  const wl = layoutClient().worlds.get("main");
  if (!wl) return null;
  return { rootId: wl.tree.rootId, children: (id) => wl.tree.nodes[id]?.regions ?? [], region: (id) => wl.regions.get(id) };
}

/** Where the stop is, and how far the camera should be to frame it. */
function stopTarget(path: string, fromX: number, fromZ: number): { x: number; z: number; distance: number } | null {
  const wl = layoutClient().worlds.get("main");
  if (!wl) return null;
  const id = path === "" ? wl.tree.rootId : idOf(path);
  const b = wl.buildings.get(id);
  if (b) {
    const distance = rig.distanceFor(Math.max(b.size * 5, 3));
    const [x, z] = parkingSpot(fromX, fromZ, b.x, b.y, b.size, distance * BUS_SCALE);
    return { x, z, distance };
  }
  const r = wl.regions.get(id);
  if (r) return { x: r.centroid[0], z: r.centroid[1], distance: rig.distanceFor(frameRadius(r)) };
  return null;
}

async function prepare(tourId: string, index: number, path: string) {
  // Make sure the stop is laid out (its town may never have been opened).
  if (path) await layoutClient().ensure("main", [idOf(path)]);
  const st = useApp.getState();
  if (st.tour?.tour.id !== tourId || st.tour.index !== index) return;
  const g = ground();
  const [ox, oz] = islandOffset();
  const from = drive.visible ? { x: drive.x - ox, z: drive.z - oz } : { x: rig.x - ox, z: rig.z - oz };
  const to = stopTarget(path, from.x, from.z);
  if (!g || !to) {
    // Nowhere to drive to: just say where we are.
    drive.leg = null;
    arrive(index, path);
    return;
  }
  drive.leg = planLeg(g, from.x, from.z, to.x, to.z, rig.distance, to.distance, prefersReducedMotion(st.settings));
  drive.t0 = performance.now();
  drive.cam0 = [rig.x, rig.z];
  if (!drive.visible) {
    drive.x = from.x + ox;
    drive.z = from.z + oz;
    drive.visible = true;
  }
}

function arrive(index: number, path: string) {
  tourView.driving = false;
  const st = useApp.getState();
  if (st.tour?.index !== index) return;
  // The side panel shows the stop's details and trade routes.
  if (path) st.select({ world: "main", id: idOf(path) });
  else st.select(null);
}

const _v = new Vector3();

export function TourBus() {
  const { camera, size } = useThree();
  const mesh = useMemo(() => {
    const m = new Mesh(busModel(), patchMaterial(new MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() })));
    m.frustumCulled = false;
    m.visible = false;
    return m;
  }, []);

  useEffect(
    () => () => {
      mesh.geometry.dispose();
      (mesh.material as MeshToonMaterial).dispose();
    },
    [mesh],
  );

  // Runs before the frame driver, so the camera follows the bus in the same frame.
  useFrame(() => {
    const tour = useApp.getState().tour;
    if (!tour) {
      drive.leg = null;
      drive.target = -1;
      drive.visible = false;
      mesh.visible = false;
      tourView.stop = -1;
      tourView.driving = false;
      tourView.onScreen = false;
      return;
    }
    if (tour.tour.id !== drive.tour) {
      // A new tour: the bus starts again from the middle of the view.
      drive.tour = tour.tour.id;
      drive.visible = false;
      drive.target = -1;
    }
    if (tour.index !== drive.target) {
      drive.target = tour.index;
      drive.leg = null;
      tourView.stop = tour.index;
      tourView.driving = true;
      void prepare(tour.tour.id, tour.index, tour.tour.stops[tour.index].path);
    }

    const leg = drive.leg;
    if (leg) {
      const t = leg.duration > 0 ? (performance.now() - drive.t0) / leg.duration : 1;
      const [ox, oz] = islandOffset();
      const local = poseAt(leg, t);
      const p = { ...local, x: local.x + ox, z: local.z + oz };
      if (leg.length > 1e-6) drive.yaw = p.yaw;
      drive.x = p.x;
      drive.y = p.y;
      drive.z = p.z;
      // The view slides onto the bus early in the drive, then rides along.
      const k = Math.min(1, Math.max(0, t / 0.25));
      const f = k * k * (3 - 2 * k);
      rig.follow(drive.cam0[0] + (p.x - drive.cam0[0]) * f, drive.cam0[1] + (p.z - drive.cam0[1]) * f, p.distance);
      if (t >= 1) {
        drive.leg = null;
        arrive(tour.index, tour.tour.stops[tour.index].path);
      }
    }

    mesh.visible = drive.visible;
    if (!drive.visible) {
      tourView.onScreen = false;
      return;
    }
    const s = rig.distance * BUS_SCALE;
    mesh.position.set(drive.x, drive.y, drive.z);
    mesh.rotation.set(0, drive.yaw, 0);
    mesh.scale.setScalar(s);
    tourView.bus = { x: drive.x, z: drive.z };

    // The guide's bubble sits just above the bus.
    _v.set(drive.x, drive.y + s * 0.95 - curveDrop(drive.x, drive.z), drive.z).project(camera);
    tourView.x = ((_v.x + 1) / 2) * size.width;
    tourView.y = ((1 - _v.y) / 2) * size.height;
    tourView.onScreen = _v.z < 1 && Math.abs(_v.x) <= 1.05 && Math.abs(_v.y) <= 1.05;
  }, -20);

  return <primitive object={mesh} />;
}
