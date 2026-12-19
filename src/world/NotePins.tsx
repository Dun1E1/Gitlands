/**
 * 📌 pins over noted buildings and regions (a DOM overlay, like the labels). Notes on things
 * too small to see merge into the region that holds them, with a count. Hover shows the notes;
 * a click selects the place, so the side panel opens on its notes.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Vector3, type PerspectiveCamera } from "three";
import { layoutClient } from "../layout/client";
import { noteTitle, pinGroups } from "../lib/notes";
import { useApp } from "../store";
import { dirIdOf } from "./colors";
import { rig } from "./rig";
import type { RouteContext } from "./routes";
import { curveDrop } from "./shaders";
import { viewOf, viewState } from "./viewState";

const MAX_PINS = 200;
const _v = new Vector3();

/** Pins drawn right now, for tests and debugging (window.__gitlands.pins). */
export const pinStats = { pins: [] as Array<{ id: string; count: number; exact: boolean }> };

export function NotePins({ container }: { container: HTMLElement | null }) {
  const { camera, size, gl } = useThree();
  const host = useMemo(() => document.createElement("div"), []);
  const pool = useRef<HTMLDivElement[]>([]);
  const last = useRef({ version: -1, notes: null as unknown, sel: "" });

  useEffect(() => {
    host.className = "note-pins";
    container?.appendChild(host);
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(".note-pin");
      if (el?.dataset.id) useApp.getState().select({ world: "main", id: el.dataset.id });
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      gl.domElement.dispatchEvent(new WheelEvent("wheel", e));
    };
    host.addEventListener("click", onClick);
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      host.removeEventListener("click", onClick);
      host.removeEventListener("wheel", onWheel);
      host.remove();
    };
  }, [container, host, gl]);

  useFrame(() => {
    const st = useApp.getState();
    const l = last.current;
    const sel = st.selection?.id ?? "";
    if (l.version === viewState.version && l.notes === st.notes && l.sel === sel && !rig.animating) return;
    l.version = viewState.version;
    l.notes = st.notes;
    l.sel = sel;

    const wl = layoutClient().worlds.get("main");
    const view = viewOf("main");
    let n = 0;
    const stats: typeof pinStats.pins = [];
    if (wl && view && st.notes.length) {
      const ctx: RouteContext = {
        nodes: wl.tree.nodes,
        regions: wl.regions,
        buildings: wl.buildings,
        drawn: new Map(view.regions.map((rv) => [rv.r.id, rv])),
        buildingRegions: new Set(view.buildingRegions),
      };
      const cam = camera as PerspectiveCamera;
      const [ox, oz] = view.offset;
      for (const g of pinGroups(st.notes, ctx)) {
        if (n >= MAX_PINS) break;
        const x = g.end.x + ox;
        const z = g.end.z + oz;
        _v.set(x, g.end.y - curveDrop(x, z), z).project(cam);
        if (_v.z > 1 || Math.abs(_v.x) > 1.05 || Math.abs(_v.y) > 1.05) continue;
        const el = (pool.current[n] ??= Object.assign(document.createElement("div"), { className: "note-pin" }));
        if (!el.parentElement) host.appendChild(el);
        const id = dirIdOf(g.end.id);
        const count = g.notes.length;
        const label = count > 1 || !g.exact ? `📌${count}` : "📌";
        if (el.textContent !== label) el.textContent = label;
        el.dataset.id = id;
        el.title = g.notes.map((x) => `• ${noteTitle(x)}${x.author ? ` — ${x.author}` : ""}${g.exact ? "" : `  (${x.path})`}`).join("\n");
        el.classList.toggle("on", id === sel);
        el.style.display = "";
        el.style.transform = `translate(${(((_v.x + 1) / 2) * size.width).toFixed(1)}px, ${(((1 - _v.y) / 2) * size.height).toFixed(1)}px) translate(-50%, -100%)`;
        stats.push({ id, count, exact: g.exact });
        n++;
      }
    }
    for (let i = n; i < pool.current.length; i++) pool.current[i].style.display = "none";
    pinStats.pins = stats;
  });

  return null;
}
