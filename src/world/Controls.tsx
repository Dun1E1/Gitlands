/**
 * Map input: drag to pan (ground-anchored), wheel/pinch to zoom at the cursor, right-drag to
 * rotate (limited), click to select, double-click / Enter to fly in, Esc / Backspace to fly
 * out, WASD/arrows to pan, +/- to zoom, Q/E to rotate, N/P to step through places.
 */
import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import type { PerspectiveCamera } from "three";
import { CAMERA } from "../config";
import { layoutClient } from "../layout/client";
import { isDistrictId } from "../layout/weights";
import { useApp } from "../store";
import { dirIdOf } from "./colors";
import { isletsOf } from "./islets";
import { interiorView, openRoom, roomHit } from "./Interior";
import { groundAt, pick, topHeight } from "./lod";
import { pointer } from "./pointer";
import { frameRadius, rig } from "./rig";
import type { Room } from "./rooms";
import { routeAt } from "./TradeRoutes";
import { viewState } from "./viewState";

interface Hit {
  world: string;
  id: string;
  kind: "building" | "region" | "islet" | "room";
  path?: string;
  room?: Room;
}

export function hitTest(cam: PerspectiveCamera, ndcX: number, ndcY: number): Hit | null {
  // An open building's rooms come first (its floor sits on its region's ground).
  if (interiorView.foot && interiorView.open > 0.5) {
    const f = groundAt(cam, ndcX, ndcY, interiorView.y);
    const room = f && roomHit(f.x, f.z);
    if (room) return { world: interiorView.world, id: interiorView.id, kind: "room", path: interiorView.path, room };
  }
  const g = groundAt(cam, ndcX, ndcY, topHeight(1));
  if (!g) return null;
  const st = useApp.getState();
  for (const w of st.worlds) {
    for (const islet of isletsOf(w)) {
      if (Math.hypot(g.x - islet.x, g.z - islet.z) < 45) return { world: w.id, id: islet.id, kind: "islet", path: islet.path };
    }
  }
  for (const v of viewState.views) {
    const wl = layoutClient().worlds.get(v.world);
    if (!wl) continue;
    const { region, building } = pick(v, wl, g.x, g.z);
    if (building) return { world: v.world, id: building, kind: "building" };
    // In an archipelago a click on an island's shore picks the island (it may be empty).
    if (region && (region !== wl.tree.rootId || st.archipelago)) return { world: v.world, id: dirIdOf(region), kind: "region" };
  }
  return null;
}

/** Keys meant for a text field or the folder tree, not for moving the map. */
function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable) return true;
  return e.key !== "Escape" && !!t.closest?.('[role="tree"]');
}

/** Fly out one level from the current focus. */
export function flyOut() {
  const chain = viewState.focus;
  const st = useApp.getState();
  st.select(null);
  const wl = layoutClient().worlds.get("main");
  // The nearest ancestor that frames noticeably wider than the current view (the deepest
  // focus region is often the one already in view).
  for (let i = chain.length - 1; i >= 1 && wl; i--) {
    const r = wl.regions.get(chain[i]);
    if (r && rig.distanceFor(frameRadius(r)) > rig.distance * 1.15) {
      void st.flyTo({ world: "main", id: dirIdOf(chain[i]) }, { select: false });
      return;
    }
  }
  // Straight to one island, or from it to all of them.
  st.flyHome();
}

export function Controls() {
  const { gl, camera } = useThree();

  useEffect(() => {
    const el = gl.domElement;
    const cam = camera as PerspectiveCamera;
    const pointers = new Map<number, { x: number; y: number }>();
    let drag: { mode: "pan" | "rotate"; sx: number; sy: number; moved: boolean; ground?: { x: number; z: number }; az: number } | null = null;
    let pinchDist = 0;

    const ndc = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1, px: e.clientX - r.left, py: e.clientY - r.top };
    };

    const onDown = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        drag = null;
        return;
      }
      const n = ndc(e);
      const g = groundAt(cam, n.x, n.y);
      rig.stop();
      drag = { mode: e.button === 2 || e.shiftKey ? "rotate" : "pan", sx: e.clientX, sy: e.clientY, moved: false, ground: g ? { x: g.x, z: g.z } : undefined, az: rig.azimuth };
    };

    const onMove = (e: PointerEvent) => {
      const n = ndc(e);
      pointer.set(n.px, n.py, true);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist > 0 && d > 0) rig.zoom(pinchDist / d);
        pinchDist = d;
        return;
      }
      if (drag) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 4) drag.moved = true;
        if (!drag.moved) return;
        if (drag.mode === "rotate") {
          if (!rig.flat) rig.rotate(-(e.movementX || 0) * 0.006);
        } else if (drag.ground) {
          rig.apply(cam);
          cam.updateMatrixWorld();
          const g = groundAt(cam, n.x, n.y);
          if (g) rig.panBy(drag.ground.x - g.x, drag.ground.z - g.z);
        }
        return;
      }
      const hit = hitTest(cam, n.x, n.y);
      const st = useApp.getState();
      st.setHoverRoute(st.settings.routes ? routeAt(cam, n.px, n.py, el.clientWidth, el.clientHeight) : null);
      st.setHover(hit && hit.kind !== "islet" && hit.kind !== "room" ? { world: hit.world, id: hit.id } : null);
      st.setRoomFocus(hit?.room && hit.path ? { path: hit.path, key: hit.room.key } : null);
      el.style.cursor = hit ? "pointer" : "grab";
    };

    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchDist = 0;
      const d = drag;
      drag = null;
      if (!d || d.moved || e.button !== 0) return;
      const n = ndc(e);
      const hit = hitTest(cam, n.x, n.y);
      const st = useApp.getState();
      if (!hit) st.select(null);
      else if (hit.room) openRoom(hit.room);
      else if (hit.kind !== "islet") st.select({ world: hit.world, id: hit.id });
    };

    const onDbl = (e: MouseEvent) => {
      const n = ndc(e);
      const hit = hitTest(cam, n.x, n.y);
      const st = useApp.getState();
      if (!hit) return;
      if (hit.kind === "islet") {
        const w = st.worlds.find((x) => x.id === hit.world);
        if (w && hit.path) void st.openRepo(`${w.root}/${hit.path}`, { push: true });
        return;
      }
      if (hit.room) return;
      if (hit.kind === "building") void st.enterInterior({ world: hit.world, id: hit.id });
      else void st.flyTo({ world: hit.world, id: hit.id });
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const n = ndc(e);
      const g = groundAt(cam, n.x, n.y);
      const factor = Math.exp(e.deltaY * CAMERA.wheelZoomFactor * (e.deltaMode === 1 ? 30 : 1));
      rig.zoom(factor, g ? { x: g.x, z: g.z } : undefined);
    };

    const onLeave = () => {
      pointer.set(pointer.x, pointer.y, false);
      useApp.getState().setHover(null);
      useApp.getState().setHoverRoute(null);
    };

    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const st = useApp.getState();
      const step = 60 * CAMERA.keyPanSpeed;
      switch (e.key) {
        case "w":
        case "W":
        case "ArrowUp":
          rig.panPixels(0, -step);
          break;
        case "s":
        case "S":
        case "ArrowDown":
          rig.panPixels(0, step);
          break;
        case "a":
        case "A":
        case "ArrowLeft":
          rig.panPixels(-step, 0);
          break;
        case "d":
        case "D":
        case "ArrowRight":
          rig.panPixels(step, 0);
          break;
        case "+":
        case "=":
          rig.zoom(0.8);
          break;
        case "-":
        case "_":
          rig.zoom(1.25);
          break;
        case "q":
        case "Q":
          if (!rig.flat) rig.rotate(0.12);
          break;
        case "e":
        case "E":
          if (!rig.flat) rig.rotate(-0.12);
          break;
        case "Enter": {
          const target = st.selection ?? st.hover;
          if (!target) break;
          // A file: go inside it; a folder: fly to it.
          if (st.worlds.find((w) => w.id === target.world)?.snapshot.nodes[target.id]?.kind === "file") void st.enterInterior(target);
          else void st.flyTo(target);
          break;
        }
        case "Escape":
        case "Backspace":
          if (st.interior) st.exitInterior();
          else flyOut();
          break;
        case "n":
        case "N":
        case "p":
        case "P": {
          // Step through the children of the current focus region.
          const wl = layoutClient().worlds.get("main");
          const focus = viewState.focus[viewState.focus.length - 1];
          if (!wl || !focus) break;
          const kids = (wl.tree.nodes[focus]?.regions ?? []).filter((k) => !isDistrictId(k));
          const files = wl.tree.nodes[focus]?.files ?? [];
          const all = [...kids, ...files];
          if (!all.length) break;
          const cur = st.selection ? all.indexOf(st.selection.id) : -1;
          const next = all[(cur + (e.key.toLowerCase() === "n" ? 1 : all.length - 1)) % all.length];
          st.select({ world: "main", id: next });
          break;
        }
        default:
          return;
      }
      e.preventDefault();
    };

    const onContext = (e: Event) => e.preventDefault();
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("dblclick", onDbl);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("contextmenu", onContext);
    window.addEventListener("keydown", onKey);
    el.style.cursor = "grab";
    el.style.touchAction = "none";
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("dblclick", onDbl);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("contextmenu", onContext);
      window.removeEventListener("keydown", onKey);
    };
  }, [gl, camera]);

  return null;
}
