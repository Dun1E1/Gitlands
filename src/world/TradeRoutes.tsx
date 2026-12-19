/**
 * Trade routes: arcs over the map from each importer to what it imports, with dashes flowing
 * toward the imported side. Thickness grows with the number of imports a route carries and
 * follows the zoom (in the shader), so routes read the same at every scale. Shown for the
 * live working tree only: during time travel and compare the import graph wouldn't match.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, Color, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { layoutClient } from "../layout/client";
import { useApp } from "../store";
import { rig } from "./rig";
import { computeRoutes, ROUTE_COLORS, routeStats, type Route, type RouteContext } from "./routes";
import { patchMaterial } from "./shaders";
import { viewOf, viewState } from "./viewState";

/** Overview routes kept (the busiest ones). */
const MAX_ROUTES = 40;
const SEGMENTS = 28;
const SIDES = 6;

const uWidth = { value: 1 };
const uDash = { value: 10 };

function routeMaterial(): MeshBasicMaterial {
  const m = patchMaterial(new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92, depthWrite: false }));
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    base.call(m, shader, renderer);
    shader.uniforms.uRouteWidth = uWidth;
    shader.uniforms.uDash = uDash;
    shader.vertexShader =
      "attribute float aRad;\nattribute float aS;\nuniform float uRouteWidth;\nvarying float vS;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed += normal * aRad * uRouteWidth;\nvS = aS;\n");
    shader.fragmentShader =
      "uniform float uTime;\nuniform float uMotion;\nuniform float uDash;\nvarying float vS;\n" +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        // Bright dashes sliding along the route, from importer to imported.
        "#include <color_fragment>\nfloat gw_ph = fract( ( vS / uDash ) - uTime * uMotion * 0.6 );\ndiffuseColor.rgb *= mix( 0.7, 1.3, smoothstep( 0.45, 0.55, gw_ph ) * ( 1.0 - smoothstep( 0.9, 1.0, gw_ph ) ) );\n",
      );
  };
  m.customProgramCacheKey = () => "routes";
  return m;
}

const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _p = new Vector3();
const _prev = new Vector3();
const _t = new Vector3();
const _n = new Vector3();
const _bn = new Vector3();
const UP = new Vector3(0, 1, 0);

/** One merged tube mesh for all routes: centerline positions + ring normals (widened in the shader). */
export function routeGeometry(routes: Route[], offset: [number, number]): BufferGeometry {
  const ringVerts = (SEGMENTS + 1) * SIDES;
  const pos = new Float32Array(routes.length * ringVerts * 3);
  const nor = new Float32Array(routes.length * ringVerts * 3);
  const col = new Float32Array(routes.length * ringVerts * 3);
  const rad = new Float32Array(routes.length * ringVerts);
  const arc = new Float32Array(routes.length * ringVerts);
  const idx: number[] = [];
  const color = new Color();
  const [ox, oz] = offset;
  const pairs = new Set(routes.map((r) => r.key));
  routes.forEach((r, ri) => {
    _a.set(r.from.x + ox, r.from.y, r.from.z + oz);
    _b.set(r.to.x + ox, r.to.y, r.to.z + oz);
    const dist = Math.hypot(_b.x - _a.x, _b.z - _a.z);
    // Arc up over the land; a route with a reverse twin bows to its own side so both show.
    _c.addVectors(_a, _b).multiplyScalar(0.5);
    _c.y = Math.max(_a.y, _b.y) + Math.max(2, dist * 0.32);
    if (pairs.has(`${r.to.id}>${r.from.id}`) && dist > 0) {
      const side = dist * 0.12;
      _c.x += (-(_b.z - _a.z) / dist) * side;
      _c.z += ((_b.x - _a.x) / dist) * side;
    }
    color.set(ROUTE_COLORS[r.role]);
    const weight = 1 + 0.45 * Math.log2(r.count);
    let len = 0;
    for (let i = 0; i <= SEGMENTS; i++) {
      const t = i / SEGMENTS;
      const u = 1 - t;
      // Quadratic Bézier point and tangent.
      _p.set(0, 0, 0).addScaledVector(_a, u * u).addScaledVector(_c, 2 * u * t).addScaledVector(_b, t * t);
      _t.set(0, 0, 0).addScaledVector(_a, -2 * u).addScaledVector(_c, 2 * (u - t)).addScaledVector(_b, 2 * t).normalize();
      if (i > 0) len += _p.distanceTo(_prev);
      _prev.copy(_p);
      // Frame around the tangent (it never points straight up: the arc always moves sideways).
      _n.crossVectors(_t, UP);
      if (_n.lengthSq() < 1e-8) _n.set(1, 0, 0);
      _n.normalize();
      _bn.crossVectors(_n, _t).normalize();
      // Slimmer at the ends, so routes land softly.
      const taper = 0.45 + 0.55 * Math.sin(Math.PI * t);
      for (let k = 0; k < SIDES; k++) {
        const ang = (k / SIDES) * Math.PI * 2;
        const v = ri * ringVerts + i * SIDES + k;
        const nx = _n.x * Math.cos(ang) + _bn.x * Math.sin(ang);
        const ny = _n.y * Math.cos(ang) + _bn.y * Math.sin(ang);
        const nz = _n.z * Math.cos(ang) + _bn.z * Math.sin(ang);
        pos.set([_p.x, _p.y, _p.z], v * 3);
        nor.set([nx, ny, nz], v * 3);
        col.set([color.r, color.g, color.b], v * 3);
        rad[v] = weight * taper;
        arc[v] = len;
      }
    }
    for (let i = 0; i < SEGMENTS; i++) {
      for (let k = 0; k < SIDES; k++) {
        const a = ri * ringVerts + i * SIDES + k;
        const b = ri * ringVerts + i * SIDES + ((k + 1) % SIDES);
        idx.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
      }
    }
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setAttribute("normal", new BufferAttribute(nor, 3));
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.setAttribute("aRad", new BufferAttribute(rad, 1));
  g.setAttribute("aS", new BufferAttribute(arc, 1));
  g.setIndex(idx);
  return g;
}

export function Routes() {
  const mesh = useMemo(() => {
    const m = new Mesh(new BufferGeometry(), routeMaterial());
    m.frustumCulled = false;
    m.renderOrder = 2;
    return m;
  }, []);
  const state = useMemo(() => ({ key: "", deps: null as unknown }), []);

  useEffect(
    () => () => {
      mesh.geometry.dispose();
      (mesh.material as MeshBasicMaterial).dispose();
    },
    [mesh],
  );

  useFrame(() => {
    const st = useApp.getState();
    const live = st.timeIndex === null && !st.compare;
    const show = st.settings.routes && live && !!st.deps;
    mesh.visible = show;
    // Thickness and dash spacing follow the zoom.
    uWidth.value = Math.max(0.05, rig.distance * 0.0022);
    uDash.value = Math.max(1, rig.distance * 0.03);
    if (!show) {
      routeStats.routes = 0;
      state.key = "";
      return;
    }
    const wl = layoutClient().worlds.get("main");
    const sel = st.selection?.world === "main" ? st.selection : null;
    const key = [viewState.structure, wl?.version ?? 0, sel?.id ?? ""].join("/");
    if (key === state.key && st.deps === state.deps) return;
    state.key = key;
    state.deps = st.deps;
    const view = viewOf("main");
    const main = st.worlds.find((w) => w.kind === "main");
    if (!wl || !view || !main) return;
    const ctx: RouteContext = {
      nodes: wl.tree.nodes,
      regions: wl.regions,
      buildings: wl.buildings,
      drawn: new Map(view.regions.map((rv) => [rv.r.id, rv])),
      buildingRegions: new Set(view.buildingRegions),
    };
    const node = sel ? main.snapshot.nodes[sel.id] : undefined;
    const routes = computeRoutes(st.deps!, ctx, node ? { path: node.path, isDir: node.kind === "dir" } : null, MAX_ROUTES);
    mesh.geometry.dispose();
    mesh.geometry = routeGeometry(routes, view.offset);
    routeStats.routes = routes.length;
    routeStats.edges = st.deps!.edges.length;
    routeStats.roles = [...new Set(routes.map((r) => r.role))].sort().join(",");
  });

  return <primitive object={mesh} />;
}
