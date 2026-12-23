/**
 * Trade routes: arcs over the map from each importer to what it imports, with arrowheads (one at
 * the end, one on the way) and dashes flowing toward the imported side. Thickness grows with the number of imports a route carries and
 * follows the zoom (in the shader), so routes read the same at every scale. Shown for the
 * live working tree only: during time travel and compare the import graph wouldn't match.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, Color, Mesh, MeshBasicMaterial, Vector3, type PerspectiveCamera } from "three";
import { layoutClient } from "../layout/client";
import { useApp } from "../store";
import { rig } from "./rig";
import { computeRoutes, ROUTE_COLORS, routeStats, type Route, type RouteContext } from "./routes";
import { curveDrop, patchMaterial } from "./shaders";
import { viewOf, viewState } from "./viewState";

/** Overview routes kept (the busiest ones). */
const MAX_ROUTES = 40;
const SEGMENTS = 28;
const SIDES = 6;
/** Arrowheads, in tube radii: how wide and long, and where along the route (1 = its end). */
const ARROWS = [
  { at: 1, radius: 4.2, length: 10 },
  { at: 0.55, radius: 3.6, length: 8 },
];
const ARROW_SIDES = 10;
/** A tip, a base ring, and the base's middle + ring again (darker, facing back). */
const ARROW_VERTS = 2 * (ARROW_SIDES + 1);
/** On short routes, a head is at most this much of the route. */
const HEAD_SHARE = 0.35;
/** How near the pointer (px) picks a route. */
const HOVER_PX = 7;

const uWidth = { value: 1 };
const uDash = { value: 10 };
/** The hovered route (its place in the list), or -1: the others fade. */
const uHover = { value: -1 };

function routeMaterial(): MeshBasicMaterial {
  const m = patchMaterial(new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92, depthWrite: false }));
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    base.call(m, shader, renderer);
    shader.uniforms.uRouteWidth = uWidth;
    shader.uniforms.uDash = uDash;
    shader.uniforms.uHover = uHover;
    shader.vertexShader =
      // aEnd: the route's length, its last arrowhead's length (in widths), and the arrows' widest scale.
      "attribute float aRad;\nattribute float aS;\nattribute float aRoute;\nvarying float vRoute;\nattribute vec3 aEnd;\nuniform float uRouteWidth;\nvarying float vS;\nvarying float vLeft;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nfloat gw_aw = min( uRouteWidth, aEnd.z );\ntransformed += normal * aRad * ( aS < 0.0 ? gw_aw : uRouteWidth );\nvS = aS;\nvRoute = aRoute;\nvLeft = aEnd.x - aS - aEnd.y * gw_aw * 0.9;\n");
    shader.fragmentShader =
      "uniform float uHover;\nvarying float vRoute;\nuniform float uTime;\nuniform float uMotion;\nuniform float uDash;\nvarying float vS;\nvarying float vLeft;\n" +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        // Bright dashes sliding along the route, from importer to imported. The tube stops inside the last arrowhead.
        "#include <color_fragment>\nif ( uHover >= 0.0 && abs( vRoute - uHover ) > 0.5 ) diffuseColor.a *= 0.18;\nif ( vS >= 0.0 ) {\nif ( vLeft < 0.0 ) discard;\nfloat gw_ph = fract( ( vS / uDash ) - uTime * uMotion * 0.6 );\ndiffuseColor.rgb *= mix( 0.7, 1.3, smoothstep( 0.45, 0.55, gw_ph ) * ( 1.0 - smoothstep( 0.9, 1.0, gw_ph ) ) );\n}\n",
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
const _off = new Vector3();
const UP = new Vector3(0, 1, 0);

/** What's drawn, with points along each arc, for hovering. */
const drawn: { route: Route; line: Vector3[] }[] = [];

/** The route under a point of the view (px), if any. */
export function routeAt(cam: PerspectiveCamera, px: number, py: number, width: number, height: number): Route | null {
  let best: Route | null = null;
  let bestD = HOVER_PX;
  for (const { route, line } of drawn) {
    let ax = 0;
    let ay = 0;
    let ok = false;
    for (const p of line) {
      _p.set(p.x, p.y - curveDrop(p.x, p.z), p.z).project(cam);
      const x = ((_p.x + 1) / 2) * width;
      const y = ((1 - _p.y) / 2) * height;
      const front = _p.z < 1;
      if (ok && front) {
        const dx = x - ax;
        const dy = y - ay;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(ax + dx * t - px, ay + dy * t - py);
        if (d < bestD) {
          bestD = d;
          best = route;
        }
      }
      ax = x;
      ay = y;
      ok = front;
    }
  }
  return best;
}

/** One merged mesh for all routes: centerline positions + how far out each vertex goes (scaled in the shader). */
export function routeGeometry(routes: Route[], offset: [number, number]): BufferGeometry {
  drawn.length = 0;
  const ringVerts = (SEGMENTS + 1) * SIDES;
  const total = routes.length * (ringVerts + ARROWS.length * ARROW_VERTS);
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const rad = new Float32Array(total);
  const arc = new Float32Array(total);
  const end = new Float32Array(total * 3);
  const which = new Float32Array(total);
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
    const line: Vector3[] = [];
    // Point, tangent (_t) and the two directions across it (_n, _bn), at t along the Bézier arc.
    const frame = (t: number) => {
      const u = 1 - t;
      _p.set(0, 0, 0).addScaledVector(_a, u * u).addScaledVector(_c, 2 * u * t).addScaledVector(_b, t * t);
      _t.set(0, 0, 0).addScaledVector(_a, -2 * u).addScaledVector(_c, 2 * (u - t)).addScaledVector(_b, 2 * t).normalize();
      // The tangent never points straight up: the arc always moves sideways.
      _n.crossVectors(_t, UP);
      if (_n.lengthSq() < 1e-8) _n.set(1, 0, 0);
      _n.normalize();
      _bn.crossVectors(_n, _t).normalize();
    };
    for (let i = 0; i <= SEGMENTS; i++) {
      const t = i / SEGMENTS;
      frame(t);
      line.push(_p.clone());
      if (i > 0) len += _p.distanceTo(_prev);
      _prev.copy(_p);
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
    drawn.push({ route: r, line });

    // Arrowheads: cones pointing along the arc. Busier routes have somewhat bigger ones.
    const size = 0.8 + 0.2 * weight;
    const headLen = ARROWS[0].length * size;
    const cap = (HEAD_SHARE * len) / headLen;
    for (let v = ri * ringVerts; v < (ri + 1) * ringVerts; v++) {
      end.set([len, headLen, cap], v * 3);
      which[v] = ri;
    }
    ARROWS.forEach((arrow, ai) => {
      frame(arrow.at);
      const v0 = routes.length * ringVerts + (ri * ARROWS.length + ai) * ARROW_VERTS;
      const L = arrow.length * size;
      const R = arrow.radius * size;
      // A head on the way sits around its point; the last one touches the end.
      const front = arrow.at === 1 ? 0 : L / 2;
      const put = (v: number, across: number, ang: number, along: number, shade: number) => {
        _off.set(0, 0, 0).addScaledVector(_n, Math.cos(ang) * across).addScaledVector(_bn, Math.sin(ang) * across).addScaledVector(_t, along);
        pos.set([_p.x, _p.y, _p.z], v * 3);
        nor.set([_off.x, _off.y, _off.z], v * 3);
        col.set([color.r * shade, color.g * shade, color.b * shade], v * 3);
        end.set([len, headLen, cap], v * 3);
        which[v] = ri;
        rad[v] = 1;
        arc[v] = -1;
      };
      const ring = v0 + 1;
      const back = v0 + 1 + ARROW_SIDES;
      put(v0, 0, 0, front, 0.62);
      put(back, 0, 0, front - L, 0.35);
      for (let k = 0; k < ARROW_SIDES; k++) {
        const ang = (k / ARROW_SIDES) * Math.PI * 2;
        const k1 = (k + 1) % ARROW_SIDES;
        put(ring + k, R, ang, front - L, 0.62);
        put(back + 1 + k, R, ang, front - L, 0.35);
        idx.push(ring + k, v0, ring + k1, back, back + 1 + k, back + 1 + k1);
      }
    });
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setAttribute("normal", new BufferAttribute(nor, 3));
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.setAttribute("aRad", new BufferAttribute(rad, 1));
  g.setAttribute("aS", new BufferAttribute(arc, 1));
  g.setAttribute("aEnd", new BufferAttribute(end, 3));
  g.setAttribute("aRoute", new BufferAttribute(which, 1));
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
    uHover.value = st.hoverRoute ? drawn.findIndex((d) => d.route === st.hoverRoute) : -1;
    uDash.value = Math.max(1, rig.distance * 0.03);
    if (!show) {
      routeStats.routes = 0;
      routeStats.arrows = 0;
      drawn.length = 0;
      if (st.hoverRoute) st.setHoverRoute(null);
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
    if (st.hoverRoute) st.setHoverRoute(null);
    routeStats.routes = routes.length;
    routeStats.arrows = routes.length * ARROWS.length;
    routeStats.edges = st.deps!.edges.length;
    routeStats.roles = [...new Set(routes.map((r) => r.role))].sort().join(",");
  });

  return <primitive object={mesh} />;
}
