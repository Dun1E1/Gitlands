/**
 * Procedural low-poly models (original art: boxes, cylinders, cones). Each model is one
 * merged geometry with vertex colors, unit footprint centred at the origin, base at y = 0,
 * so it can be drawn with an InstancedMesh and scaled per instance.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  Matrix4,
  OctahedronGeometry,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { BuildingType } from "../lib/classify";

const m = new Matrix4();
const q = new Quaternion();

function part(g: BufferGeometry, color: string, pos: [number, number, number] = [0, 0, 0], rot: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1]): BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  q.setFromEuler(new Euler(...rot));
  m.compose(new Vector3(...pos), q, new Vector3(...scale));
  geo.applyMatrix4(m);
  const c = new Color(color);
  const n = geo.getAttribute("position").count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new BufferAttribute(cols, 3));
  // Only keep the attributes every part has.
  for (const name of Object.keys(geo.attributes)) if (!["position", "normal", "color"].includes(name)) geo.deleteAttribute(name);
  return geo;
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts, false)!;
  g.computeBoundingSphere();
  return g;
}

const WALL = "#ffffff";
const DARK = "#5a4a44";
const WINDOW = "#8ec9e8";
const ROOF = "#e0785a";

function gableRoof(w: number, d: number, h: number, y: number, color: string): BufferGeometry {
  // A triangular prism: a 3-sided cylinder lying along x.
  return part(new CylinderGeometry(0.5, 0.5, 1, 3, 1), color, [0, y + h * 0.25, 0], [0, 0, Math.PI / 2], [h, w, d * 1.15]);
}

export function buildingModel(t: BuildingType): BufferGeometry {
  switch (t) {
    case "house":
      return merge([
        part(new BoxGeometry(1, 0.62, 0.86), WALL, [0, 0.31, 0]),
        gableRoof(1.08, 0.86, 0.62, 0.62, ROOF),
        part(new BoxGeometry(0.18, 0.3, 0.02), DARK, [0, 0.15, 0.44]),
        part(new BoxGeometry(0.16, 0.14, 0.02), WINDOW, [0.28, 0.38, 0.44]),
        part(new BoxGeometry(0.16, 0.14, 0.02), WINDOW, [-0.28, 0.38, 0.44]),
        part(new BoxGeometry(0.1, 0.3, 0.1), "#c8b8a8", [0.3, 0.95, -0.15]),
      ]);
    case "greenhouse":
      return merge([
        part(new BoxGeometry(1, 0.08, 1), "#9a7a5a", [0, 0.04, 0]),
        part(new BoxGeometry(0.9, 0.45, 0.9), "#d8f5e8", [0, 0.3, 0]),
        part(new CylinderGeometry(0.45, 0.45, 0.9, 8, 1, false, 0, Math.PI), "#bfeecf", [0, 0.52, 0], [0, 0, Math.PI / 2], [1, 1, 1]),
        part(new BoxGeometry(0.9, 0.05, 0.05), "#7fbf8f", [0, 0.53, 0]),
        part(new SphereGeometry(0.12, 6, 4), "#5ab06a", [0.3, 0.2, 0.55]),
        part(new SphereGeometry(0.1, 6, 4), "#f08aa0", [-0.3, 0.18, 0.55]),
      ]);
    case "library":
      return merge([
        part(new BoxGeometry(1, 0.1, 0.9), "#d8d0c8", [0, 0.05, 0]),
        part(new BoxGeometry(0.86, 0.66, 0.72), WALL, [0, 0.43, 0]),
        ...[-0.32, -0.11, 0.11, 0.32].map((x) => part(new CylinderGeometry(0.05, 0.05, 0.62, 6), "#f4f0ea", [x, 0.41, 0.42])),
        gableRoof(1, 0.92, 0.4, 0.76, "#a08ad8"),
        part(new BoxGeometry(0.2, 0.3, 0.02), DARK, [0, 0.25, 0.37]),
      ]);
    case "lighthouse":
      return merge([
        part(new CylinderGeometry(0.42, 0.5, 0.18, 10), "#c8c0b8", [0, 0.09, 0]),
        part(new CylinderGeometry(0.26, 0.38, 1.6, 10), WALL, [0, 0.98, 0]),
        part(new CylinderGeometry(0.31, 0.34, 0.25, 10), "#e85a5a", [0, 0.6, 0]),
        part(new CylinderGeometry(0.27, 0.3, 0.25, 10), "#e85a5a", [0, 1.25, 0]),
        part(new CylinderGeometry(0.22, 0.22, 0.28, 10), "#ffe27a", [0, 1.92, 0]),
        part(new ConeGeometry(0.32, 0.36, 10), "#e85a5a", [0, 2.24, 0]),
      ]);
    case "castle": {
      const towers = [
        [-0.4, -0.4],
        [0.4, -0.4],
        [0.4, 0.4],
        [-0.4, 0.4],
      ].flatMap(([x, z]) => [
        part(new CylinderGeometry(0.16, 0.17, 1.05, 8), "#efe2c4", [x, 0.52, z]),
        part(new ConeGeometry(0.21, 0.4, 8), "#6a8ad8", [x, 1.25, z]),
      ]);
      return merge([
        part(new BoxGeometry(0.86, 0.7, 0.86), "#f4e6c8", [0, 0.35, 0]),
        part(new BoxGeometry(0.46, 1.05, 0.46), "#f8ecd4", [0, 0.52, 0]),
        part(new ConeGeometry(0.36, 0.5, 4), "#6a8ad8", [0, 1.3, 0], [0, Math.PI / 4, 0]),
        part(new BoxGeometry(0.2, 0.32, 0.02), DARK, [0, 0.16, 0.44]),
        part(new CylinderGeometry(0.01, 0.01, 0.35, 4), DARK, [0, 1.7, 0]),
        part(new BoxGeometry(0.18, 0.1, 0.01), "#f6c84a", [0.09, 1.8, 0]),
        ...towers,
      ]);
    }
    case "workshop":
      return merge([
        part(new BoxGeometry(0.9, 0.45, 0.8), "#f0d8b8", [0, 0.225, 0]),
        gableRoof(0.96, 0.8, 0.35, 0.45, "#b87850"),
        part(new CylinderGeometry(0.17, 0.24, 1.2, 8), "#e8d0b0", [0.25, 0.6, -0.15]),
        part(new ConeGeometry(0.22, 0.25, 8), "#b87850", [0.25, 1.32, -0.15]),
        part(new BoxGeometry(0.07, 0.95, 0.03), "#fff8ec", [0.25, 1.15, 0.12], [0, 0, Math.PI / 4]),
        part(new BoxGeometry(0.07, 0.95, 0.03), "#fff8ec", [0.25, 1.15, 0.12], [0, 0, -Math.PI / 4]),
      ]);
    case "market":
      return merge([
        part(new BoxGeometry(0.9, 0.32, 0.6), "#c89868", [0, 0.16, 0]),
        ...[-0.4, 0.4].flatMap((x) => [-0.25, 0.25].map((z) => part(new BoxGeometry(0.05, 0.7, 0.05), "#a87848", [x, 0.35, z]))),
        ...[0, 1, 2, 3, 4].map((i) => part(new BoxGeometry(0.2, 0.05, 0.75), i % 2 ? "#ffffff" : "#f07a6a", [-0.4 + i * 0.2, 0.72, 0.02], [0.25, 0, 0])),
        part(new SphereGeometry(0.09, 6, 4), "#f6c84a", [-0.2, 0.38, 0.1]),
        part(new SphereGeometry(0.09, 6, 4), "#8cd07a", [0.15, 0.38, 0.05]),
      ]);
    case "shed":
      return merge([
        part(new BoxGeometry(0.7, 0.42, 0.6), "#c8c4bc", [0, 0.21, 0]),
        part(new BoxGeometry(0.8, 0.06, 0.72), "#8a8680", [0, 0.46, 0], [0.18, 0, 0]),
        part(new BoxGeometry(0.2, 0.26, 0.02), "#6a6660", [0, 0.13, 0.31]),
      ]);
    case "warehouse":
      return merge([
        part(new BoxGeometry(1, 0.55, 0.8), "#b8c4d0", [0, 0.275, 0]),
        part(new CylinderGeometry(0.4, 0.4, 1, 10, 1, false, 0, Math.PI), "#8a9cb0", [0, 0.55, 0], [0, 0, Math.PI / 2], [0.4, 1, 1]),
        part(new BoxGeometry(0.42, 0.36, 0.02), "#6a7a8a", [0, 0.18, 0.41]),
      ]);
    case "signpost":
      return merge([
        part(new CylinderGeometry(0.05, 0.05, 0.9, 6), "#a87848", [0, 0.45, 0]),
        part(new BoxGeometry(0.6, 0.18, 0.05), "#d8b890", [0.12, 0.75, 0], [0, 0, 0.08]),
        part(new BoxGeometry(0.5, 0.16, 0.05), "#d8b890", [-0.08, 0.5, 0], [0, 0, -0.08]),
      ]);
  }
}

// ---------------------------------------------------------------------------------------
// Status markers (§6.2) — shape + icon + color, never color alone.

export type MarkerType = "scaffold" | "flag" | "sparkle" | "forsale" | "balloon" | "renamed" | "added";

export function markerModel(t: MarkerType): BufferGeometry {
  switch (t) {
    case "scaffold": {
      // Poles + planks around the building and a little crane.
      const c = "#f0a020";
      const poles = [
        [-0.58, -0.58],
        [0.58, -0.58],
        [0.58, 0.58],
        [-0.58, 0.58],
      ].map(([x, z]) => part(new BoxGeometry(0.04, 1.2, 0.04), c, [x, 0.6, z]));
      const planks = [0.4, 0.85].flatMap((y) => [
        part(new BoxGeometry(1.2, 0.04, 0.1), "#c88a3a", [0, y, 0.58]),
        part(new BoxGeometry(0.1, 0.04, 1.2), "#c88a3a", [0.58, y, 0]),
      ]);
      return merge([
        ...poles,
        ...planks,
        part(new BoxGeometry(0.06, 1.9, 0.06), c, [-0.75, 0.95, -0.75]),
        part(new BoxGeometry(1.1, 0.06, 0.06), c, [-0.3, 1.88, -0.75]),
        part(new CylinderGeometry(0.008, 0.008, 0.5, 4), DARK, [0.2, 1.62, -0.75]),
        part(new BoxGeometry(0.12, 0.1, 0.12), "#e85a5a", [0.2, 1.35, -0.75]),
      ]);
    }
    case "flag":
      return merge([
        part(new CylinderGeometry(0.02, 0.02, 0.8, 5), "#ffffff", [0, 0.4, 0]),
        part(new ConeGeometry(0.18, 0.4, 3), "#3cb371", [0.2, 0.68, 0], [0, 0, -Math.PI / 2], [1, 1, 0.25]),
        part(new SphereGeometry(0.04, 5, 3), "#f6c84a", [0, 0.82, 0]),
      ]);
    case "sparkle":
      return merge([
        part(new OctahedronGeometry(0.18), "#bfe2ff", [0, 0, 0], [0, 0, 0], [0.6, 1.4, 0.6]),
        part(new OctahedronGeometry(0.18), "#ffffff", [0, 0, 0], [0, 0, Math.PI / 2], [0.6, 1.4, 0.6]),
      ]);
    case "forsale": {
      // Dashed outline ring + "for sale" sign.
      const dashes: BufferGeometry[] = [];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        dashes.push(part(new BoxGeometry(0.22, 0.04, 0.05), "#8a8a8a", [Math.cos(a) * 0.62, 0.03, Math.sin(a) * 0.62], [0, -a + Math.PI / 2, 0]));
      }
      return merge([
        ...dashes,
        part(new BoxGeometry(0.05, 0.6, 0.05), "#a87848", [0.45, 0.3, 0.45]),
        part(new BoxGeometry(0.42, 0.26, 0.04), "#e85a5a", [0.45, 0.58, 0.45]),
        part(new BoxGeometry(0.3, 0.05, 0.045), "#ffffff", [0.45, 0.6, 0.45]),
      ]);
    }
    case "balloon":
      return merge([
        part(new SphereGeometry(0.32, 10, 8), "#e8484a", [0, 0.75, 0], [0, 0, 0], [1, 1.15, 1]),
        part(new ConeGeometry(0.06, 0.1, 6), "#c83838", [0, 0.36, 0], [Math.PI, 0, 0]),
        part(new CylinderGeometry(0.006, 0.006, 0.45, 3), DARK, [0, 0.1, 0]),
        part(new BoxGeometry(0.05, 0.22, 0.05), "#ffffff", [0, 0.8, 0.31]),
        part(new BoxGeometry(0.05, 0.05, 0.05), "#ffffff", [0, 0.62, 0.31]),
      ]);
    case "renamed":
      return merge([
        part(new CylinderGeometry(0.03, 0.03, 0.7, 5), "#a87848", [0, 0.35, 0]),
        part(new BoxGeometry(0.4, 0.16, 0.04), "#b07de0", [0.12, 0.62, 0]),
        part(new ConeGeometry(0.12, 0.16, 3), "#b07de0", [0.38, 0.62, 0], [0, 0, -Math.PI / 2], [1, 1, 0.3]),
      ]);
    case "added":
      return merge([part(new TorusGeometry(0.62, 0.05, 6, 24), "#46c46e", [0, 0.04, 0], [Math.PI / 2, 0, 0])]);
  }
}

// ---------------------------------------------------------------------------------------
// Decorations and villagers.

export type DecoType = "roundTree" | "coneTree" | "rock" | "flowers" | "palm" | "wheat";

export function decoModel(t: DecoType): BufferGeometry {
  switch (t) {
    case "roundTree":
      return merge([
        part(new CylinderGeometry(0.08, 0.1, 0.4, 5), "#9a6a48", [0, 0.2, 0]),
        part(new DodecahedronGeometry(0.38), "#ffffff", [0, 0.62, 0]),
      ]);
    case "coneTree":
      return merge([
        part(new CylinderGeometry(0.07, 0.09, 0.3, 5), "#8a5a38", [0, 0.15, 0]),
        part(new ConeGeometry(0.36, 0.7, 7), "#ffffff", [0, 0.6, 0]),
        part(new ConeGeometry(0.26, 0.5, 7), "#ffffff", [0, 0.92, 0]),
      ]);
    case "rock":
      return merge([part(new DodecahedronGeometry(0.4), "#ffffff", [0, 0.18, 0], [0.3, 0.5, 0], [1, 0.6, 0.85])]);
    case "flowers":
      return merge([
        part(new SphereGeometry(0.1, 5, 3), "#ffffff", [0, 0.08, 0]),
        part(new SphereGeometry(0.09, 5, 3), "#ffe27a", [0.2, 0.07, 0.1]),
        part(new SphereGeometry(0.09, 5, 3), "#ffffff", [-0.15, 0.07, 0.18]),
        part(new SphereGeometry(0.08, 5, 3), "#c8e8ff", [0.05, 0.06, -0.2]),
      ]);
    case "palm":
      return merge([
        part(new CylinderGeometry(0.05, 0.08, 0.9, 5), "#b08858", [0, 0.45, 0], [0, 0, 0.12]),
        ...[0, 1, 2, 3, 4].map((i) =>
          part(new BoxGeometry(0.5, 0.03, 0.14), "#ffffff", [Math.cos((i / 5) * Math.PI * 2) * 0.2 + 0.05, 0.9, Math.sin((i / 5) * Math.PI * 2) * 0.2], [0, -(i / 5) * Math.PI * 2, -0.35]),
        ),
      ]);
    case "wheat":
      return merge([part(new BoxGeometry(0.7, 0.2, 0.5), "#ffffff", [0, 0.1, 0]), part(new BoxGeometry(0.7, 0.04, 0.02), "#c8a848", [0, 0.21, 0.12])]);
  }
}

/** A cute generic villager: round body, head, little hat (tinted per author). */
export function villagerModel(): BufferGeometry {
  return merge([
    part(new CylinderGeometry(0.22, 0.3, 0.5, 8), "#ffffff", [0, 0.25, 0]),
    part(new SphereGeometry(0.22, 10, 8), "#ffe0c8", [0, 0.68, 0]),
    part(new SphereGeometry(0.035, 5, 3), DARK, [0.08, 0.7, 0.2]),
    part(new SphereGeometry(0.035, 5, 3), DARK, [-0.08, 0.7, 0.2]),
    part(new CylinderGeometry(0.14, 0.26, 0.14, 8), "#ffffff", [0, 0.9, 0]),
  ]);
}

/** Map pin for search results. */
export function pinModel(): BufferGeometry {
  return merge([
    part(new SphereGeometry(0.3, 12, 8), "#e8484a", [0, 1.1, 0]),
    part(new ConeGeometry(0.22, 0.7, 10), "#e8484a", [0, 0.55, 0], [Math.PI, 0, 0]),
    part(new SphereGeometry(0.11, 8, 6), "#ffffff", [0, 1.15, 0.22]),
  ]);
}

/**
 * Toy car facing +z, unit length (z), base at y = 0. The body is white so the instance color
 * paints it; windows and wheels stay dark.
 */
export function carModel(): BufferGeometry {
  const wheel = (x: number, z: number) => part(new CylinderGeometry(0.11, 0.11, 0.07, 10), "#3a3330", [x, 0.11, z], [0, 0, Math.PI / 2]);
  return merge([
    part(new BoxGeometry(0.46, 0.2, 1), "#ffffff", [0, 0.2, 0]),
    part(new BoxGeometry(0.4, 0.16, 0.52), "#ffffff", [0, 0.37, -0.06]),
    part(new BoxGeometry(0.41, 0.1, 0.42), "#5b6b78", [0, 0.38, -0.06]),
    part(new BoxGeometry(0.34, 0.1, 0.02), "#5b6b78", [0, 0.37, 0.21]),
    part(new BoxGeometry(0.1, 0.06, 0.02), "#fff4c8", [0.14, 0.22, 0.5]),
    part(new BoxGeometry(0.1, 0.06, 0.02), "#fff4c8", [-0.14, 0.22, 0.5]),
    wheel(0.24, 0.3),
    wheel(-0.24, 0.3),
    wheel(0.24, -0.32),
    wheel(-0.24, -0.32),
  ]);
}

/**
 * The tour bus: an open-top double-decker with a pennant, facing +z. About 1 unit long, so
 * it can be scaled to the zoom like the cars.
 */
export function busModel(): BufferGeometry {
  const BODY = "#e8735a";
  const TRIM = "#fff4e0";
  const wheel = (x: number, z: number) => part(new CylinderGeometry(0.1, 0.1, 0.08, 12), "#3a3330", [x, 0.1, z], [0, 0, Math.PI / 2]);
  const seat = (x: number, z: number) => part(new BoxGeometry(0.12, 0.06, 0.08), "#5aa0d8", [x, 0.6, z]);
  const post = (x: number, z: number) => part(new BoxGeometry(0.025, 0.12, 0.025), TRIM, [x, 0.63, z]);
  return merge([
    // Lower deck, a cream stripe and a window band all round.
    part(new BoxGeometry(0.42, 0.32, 1), BODY, [0, 0.3, 0]),
    part(new BoxGeometry(0.43, 0.05, 1.01), TRIM, [0, 0.2, 0]),
    part(new BoxGeometry(0.43, 0.1, 0.86), WINDOW, [0, 0.36, -0.04]),
    part(new BoxGeometry(0.36, 0.12, 0.02), WINDOW, [0, 0.36, 0.5]),
    // Upper deck: floor, a low wall, rails and benches.
    part(new BoxGeometry(0.42, 0.08, 1), BODY, [0, 0.5, 0]),
    part(new BoxGeometry(0.42, 0.02, 1), TRIM, [0, 0.545, 0]),
    part(new BoxGeometry(0.03, 0.03, 0.98), TRIM, [0.2, 0.69, 0]),
    part(new BoxGeometry(0.03, 0.03, 0.98), TRIM, [-0.2, 0.69, 0]),
    part(new BoxGeometry(0.42, 0.03, 0.03), TRIM, [0, 0.69, 0.48]),
    part(new BoxGeometry(0.42, 0.03, 0.03), TRIM, [0, 0.69, -0.48]),
    ...[-0.3, 0, 0.3].flatMap((z) => [post(0.2, z), post(-0.2, z)]),
    ...[-0.3, -0.1, 0.1, 0.3].flatMap((z) => [seat(0.09, z), seat(-0.09, z)]),
    // Headlights, a destination sign and a pennant on a pole at the back.
    part(new BoxGeometry(0.08, 0.05, 0.02), "#fff4c8", [0.13, 0.22, 0.505]),
    part(new BoxGeometry(0.08, 0.05, 0.02), "#fff4c8", [-0.13, 0.22, 0.505]),
    part(new BoxGeometry(0.26, 0.06, 0.02), "#3a3330", [0, 0.44, 0.505]),
    part(new CylinderGeometry(0.012, 0.012, 0.36, 6), DARK, [0.15, 0.72, -0.42]),
    part(new ConeGeometry(0.06, 0.2, 3), "#f3c84b", [0.15, 0.84, -0.32], [Math.PI / 2, 0, 0]),
    wheel(0.21, 0.32),
    wheel(-0.21, 0.32),
    wheel(0.21, -0.3),
    wheel(-0.21, -0.3),
  ]);
}
