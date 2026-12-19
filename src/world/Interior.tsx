/**
 * Interiors: a file's building with the roof off, its classes and functions as rooms.
 *
 * A building opens when you go inside it (double-click, Enter or the side panel's button), or
 * by itself when you zoom in close to it ("peek"). Peeking shows the rooms with signs on the
 * biggest ones; inside, the signs of the rooms within rooms show too. Rooms whose lines have
 * uncommitted edits are tinted, and a click on a room opens its code in the viewer.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { BoxGeometry, Color, DynamicDrawUsage, InstancedMesh, Matrix4, MeshToonMaterial, Quaternion, Vector3, type PerspectiveCamera } from "three";
import { INTERIOR } from "../config";
import { layoutClient } from "../layout/client";
import { PALETTES } from "../lib/palette";
import type { FileSymbols } from "../lib/types";
import { currentRev, symbolsKey, useApp } from "../store";
import { prefersReducedMotion } from "../store/settings";
import { topHeight } from "./lod";
import { rig } from "./rig";
import { KIND_LABELS, ROOM_COLORS, hasInterior, layoutRooms, roomAt, toLocal, toWorld, touchedRooms, type Footprint, type Room } from "./rooms";
import { curveDrop, patchMaterial, toonGradient } from "./shaders";
import { viewOf } from "./viewState";

/** The open building, read by Buildings (to lift its roof off), hit tests, labels and tests. */
export const interiorView = {
  world: "",
  id: "",
  path: "",
  /** 0 = closed (the normal building) … 1 = roof off, rooms showing. */
  open: 0,
  /** Gone inside on purpose (not just peeking). */
  entered: false,
  foot: null as Footprint | null,
  /** The floor's height. */
  y: 0,
  rooms: [] as Room[],
  touched: new Set<string>(),
  /** Room signs showing right now (for tests). */
  labels: [] as string[],
};

/** The room under a world point, if a building is open. */
export function roomHit(x: number, z: number): Room | null {
  const v = interiorView;
  if (!v.foot || v.open < 0.5) return null;
  const [u, w] = toLocal(v.foot, x, z);
  if (Math.abs(u) > 0.5 || Math.abs(w) > 0.5) return null;
  return roomAt(v.rooms, u, w);
}

const MAX_ROOMS = 1500;
const WALL = "#d9c7b0";
const FLOOR = "#e4d5bf";
const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _c = new Color();
const _v = new Vector3();
const _up = new Vector3(0, 1, 0);
const FOCUS = new Color("#ffd75e");
const WHITE = new Color("#ffffff");

interface Target {
  world: string;
  id: string;
  path: string;
  entered: boolean;
}

/** What to open this frame: the building we're in, or the one we're zoomed right up to. */
function pickTarget(): Target | null {
  const st = useApp.getState();
  if (st.interior) return { ...st.interior, entered: true };
  const view = viewOf("main");
  const wl = layoutClient().worlds.get("main");
  const w = st.worlds.find((x) => x.id === "main");
  if (!view || !wl || !w || rig.animating) return null;
  const [ox, oz] = view.offset;
  let best: Target | null = null;
  let bestD = Infinity;
  for (const b of view.buildings) {
    if (rig.distance > b.size * INTERIOR.peekDistance) continue;
    const d = Math.hypot(b.x + ox - rig.x, b.y + oz - rig.z);
    if (d > b.size * INTERIOR.peekReach || d >= bestD) continue;
    const node = w.snapshot.nodes[b.id];
    if (!node || node.kind !== "file" || !hasInterior(node.path)) continue;
    best = { world: "main", id: b.id, path: node.path, entered: false };
    bestD = d;
  }
  return best;
}

export function Interior({ container }: { container: HTMLElement | null }) {
  const { camera, size, gl } = useThree();
  const mesh = useMemo(() => {
    const geo = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const mat = patchMaterial(new MeshToonMaterial({ gradientMap: toonGradient() }));
    const m = new InstancedMesh(geo, mat, MAX_ROOMS + 5);
    m.instanceMatrix.setUsage(DynamicDrawUsage);
    m.count = 0;
    m.frustumCulled = false;
    m.setColorAt(0, _c.set(FLOOR));
    return m;
  }, []);
  const host = useMemo(() => document.createElement("div"), []);
  const signs = useRef(new Map<string, HTMLDivElement>());
  const state = useRef({ last: 0, symbols: null as FileSymbols | null, roomsFor: null as unknown, ranges: null as unknown, drawKey: "" });

  useEffect(() => () => {
    mesh.geometry.dispose();
    (mesh.material as MeshToonMaterial).dispose();
    mesh.dispose();
  }, [mesh]);

  useEffect(() => {
    host.className = "room-signs";
    container?.appendChild(host);
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(".room-sign");
      const room = el && interiorView.rooms.find((r) => r.key === el.dataset.key);
      if (room) openRoom(room);
    };
    const onOver = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(".room-sign");
      useApp.getState().setRoomFocus(el?.dataset.key ? { path: interiorView.path, key: el.dataset.key } : null);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      gl.domElement.dispatchEvent(new WheelEvent("wheel", e));
    };
    host.addEventListener("click", onClick);
    host.addEventListener("pointerover", onOver);
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      host.removeEventListener("click", onClick);
      host.removeEventListener("pointerover", onOver);
      host.removeEventListener("wheel", onWheel);
      host.remove();
    };
  }, [container, host, gl]);

  useFrame(() => {
    const st = useApp.getState();
    const now = performance.now();
    const s = state.current;
    const dt = s.last ? Math.min(100, now - s.last) : 16;
    s.last = now;
    const v = interiorView;

    // Which building, and is it ready to open (its rooms read)?
    const target = pickTarget();
    let ready = false;
    let symbols: FileSymbols | null = null;
    if (target) {
      const key = symbolsKey(currentRev(st), target.path);
      const got = st.symbols[key];
      if (got === undefined) void st.loadSymbols(target.path);
      symbols = typeof got === "object" ? got : null;
      ready = target.entered ? got !== "loading" && got !== undefined : !!symbols?.symbols.length;
    }

    // Close the old building before opening another.
    const same = !!target && target.id === v.id && target.world === v.world;
    const step = prefersReducedMotion(st.settings) ? 1 : dt / INTERIOR.openMs;
    if (v.id && !same) {
      v.open = Math.max(0, v.open - step);
      if (v.open === 0) v.id = "";
    }
    if (!v.id && target && ready) {
      Object.assign(v, { world: target.world, id: target.id, path: target.path, open: 0 });
      s.symbols = null;
    }
    if (v.id && same) {
      v.entered = target.entered;
      v.open = ready ? Math.min(1, v.open + step) : Math.max(0, v.open - step);
      if (symbols) s.symbols = symbols;
    }

    // Where it stands.
    const w = st.worlds.find((x) => x.id === v.world);
    const wl = layoutClient().worlds.get(v.world);
    const b = v.id ? wl?.buildings.get(v.id) : undefined;
    if (!v.id || !b || !w) {
      v.foot = null;
      v.rooms = [];
      if (mesh.count) mesh.count = 0;
      clearSigns(signs.current);
      v.labels = [];
      return;
    }
    const region = wl!.regions.get(b.region);
    v.foot = { x: b.x + w.offset[0], z: b.y + w.offset[1], size: b.size, rot: b.rot };
    v.y = topHeight(region?.depth ?? 1);

    if (s.roomsFor !== s.symbols) {
      s.roomsFor = s.symbols;
      v.rooms = s.symbols ? layoutRooms(s.symbols.symbols).slice(0, MAX_ROOMS) : [];
      s.ranges = null;
    }
    const ranges = st.roomChanges[v.path];
    if (s.ranges !== ranges) {
      s.ranges = ranges;
      v.touched = ranges && !currentRev(st) ? touchedRooms(v.rooms, ranges) : new Set();
    }

    // Draw: floor, four low walls, then the rooms (stacked a little higher per level).
    const focus = st.roomFocus?.path === v.path ? st.roomFocus.key : null;
    const drawKey = [v.id, v.open.toFixed(3), v.rooms.length, focus, v.touched.size, st.settings.palette, rig.version].join("|");
    if (drawKey !== s.drawKey) {
      s.drawKey = drawKey;
      const f = v.foot;
      const k = f.size;
      const o = v.open;
      const pal = PALETTES[st.settings.palette];
      let i = 0;
      _q.setFromAxisAngle(_up, f.rot);
      const put = (u: number, w2: number, y: number, sx: number, sy: number, sz: number, color: Color) => {
        const [x, z] = toWorld(f, u, w2);
        _p.set(x, y, z);
        _s.set(sx * k, Math.max(0.0005, sy * k), sz * k);
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(i, _m);
        mesh.setColorAt(i, color);
        i++;
      };
      const t = INTERIOR.wallThickness;
      put(0, 0, v.y, 1, INTERIOR.floorHeight * o, 1, _c.set(FLOOR));
      const wallH = INTERIOR.wallHeight * o;
      put(0, -0.5 + t / 2, v.y, 1, wallH, t, _c.set(WALL));
      put(0, 0.5 - t / 2, v.y, 1, wallH, t, _c.set(WALL));
      put(-0.5 + t / 2, 0, v.y, t, wallH, 1 - 2 * t, _c.set(WALL));
      put(0.5 - t / 2, 0, v.y, t, wallH, 1 - 2 * t, _c.set(WALL));
      const floorTop = v.y + INTERIOR.floorHeight * k * o;
      const shrink = 1 - 2 * t;
      for (const r of v.rooms) {
        _c.set(ROOM_COLORS[r.kind]);
        if (v.touched.has(r.key)) _c.lerp(_c2.set(pal.status.modified), 0.55);
        if (focus === r.key) _c.lerp(FOCUS, 0.7);
        else if (focus && focus.startsWith(r.key + "/")) _c.lerp(WHITE, 0.25);
        const cx = ((r.x0 + r.x1) / 2) * shrink;
        const cz = ((r.z0 + r.z1) / 2) * shrink;
        put(cx, cz, floorTop + r.depth * INTERIOR.roomHeight * k * o, (r.x1 - r.x0) * shrink, INTERIOR.roomHeight * o, (r.z1 - r.z0) * shrink, _c);
      }
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

    // Signs: the biggest rooms first; rooms within rooms only once inside.
    const shown: string[] = [];
    if (v.open > 0.85 && container) {
      const cam = camera as PerspectiveCamera;
      const f = v.foot;
      const shrink = 1 - 2 * INTERIOR.wallThickness;
      const pxPerUnit = size.height / (2 * rig.distance * Math.tan(((cam.fov * Math.PI) / 180) / 2)) * f.size;
      let n = 0;
      for (const r of v.rooms) {
        const maxDepth = v.entered ? 2 : 0;
        const wPx = (r.x1 - r.x0) * shrink * pxPerUnit;
        const hPx = (r.z1 - r.z0) * shrink * pxPerUnit;
        const el = signs.current.get(r.key);
        if (r.depth > maxDepth || wPx < 46 || hPx < 18) {
          if (el) el.style.display = "none";
          continue;
        }
        // Rooms with rooms inside put their sign in their top strip; others in the middle.
        const hasKids = v.rooms.some((c) => c.parent === r.key);
        const u = ((r.x0 + r.x1) / 2) * shrink;
        const w2 = (hasKids ? r.z0 + (r.z1 - r.z0) * 0.12 : (r.z0 + r.z1) / 2) * shrink;
        const [x, z] = toWorld(f, u, w2);
        const y = v.y + (INTERIOR.floorHeight + (r.depth + 1) * INTERIOR.roomHeight) * f.size;
        _v.set(x, y - curveDrop(x, z), z).project(cam);
        if (_v.z > 1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) {
          if (el) el.style.display = "none";
          continue;
        }
        const sign = el ?? makeSign(host, signs.current, r);
        sign.style.display = "";
        sign.style.maxWidth = `${Math.max(40, wPx - 6).toFixed(0)}px`;
        sign.classList.toggle("touched", v.touched.has(r.key));
        sign.classList.toggle("on", focus === r.key);
        sign.classList.toggle("inner", r.depth > 0);
        sign.style.transform = `translate(${(((_v.x + 1) / 2) * size.width).toFixed(1)}px, ${(((1 - _v.y) / 2) * size.height).toFixed(1)}px) translate(-50%, -50%)`;
        shown.push(r.key);
        if (++n > 400) break;
      }
    }
    const keep = new Set(shown);
    for (const [key, el] of signs.current) {
      if (!v.rooms.some((r) => r.key === key)) {
        el.remove();
        signs.current.delete(key);
      } else if (!keep.has(key)) el.style.display = "none";
    }
    v.labels = shown;
  }, -5);

  return <primitive object={mesh} />;
}

const _c2 = new Color();

function makeSign(host: HTMLElement, signs: Map<string, HTMLDivElement>, r: Room): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "room-sign";
  el.dataset.key = r.key;
  el.dataset.kind = r.kind;
  el.textContent = r.name;
  el.title = `${KIND_LABELS[r.kind]} ${r.name} · lines ${r.startLine}–${r.endLine}\nClick to read it`;
  host.appendChild(el);
  signs.set(r.key, el);
  return el;
}

function clearSigns(signs: Map<string, HTMLDivElement>) {
  for (const el of signs.values()) el.remove();
  signs.clear();
}

/** Open a room's code in the viewer, its lines picked out. */
export function openRoom(room: Room) {
  const st = useApp.getState();
  if (!interiorView.path) return;
  st.setRoomFocus({ path: interiorView.path, key: room.key });
  st.openViewer(interiorView.path, { lines: [room.startLine, room.endLine] });
}
