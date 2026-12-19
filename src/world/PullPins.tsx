/**
 * 🔀 pins over the files open pull requests change (a DOM overlay, like the note pins). With a PR
 * picked in the 🔀 panel, only its files get pins (labelled #N); otherwise every open PR's files
 * do, merged into the region that holds them when too small to see. A click selects the place.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Vector3, type PerspectiveCamera } from "three";
import { layoutClient } from "../layout/client";
import { pinGroups } from "../lib/notes";
import { pullPins } from "../lib/pulls";
import { useApp } from "../store";
import { dirIdOf } from "./colors";
import { rig } from "./rig";
import type { RouteContext } from "./routes";
import { curveDrop } from "./shaders";
import { viewOf, viewState } from "./viewState";

const MAX_PINS = 200;
const _v = new Vector3();

/** Pins drawn right now, for tests and debugging (window.__gitlands.pullPins). */
export const pullPinStats = { pins: [] as Array<{ id: string; numbers: number[]; label: string }> };

export function PullPins({ container }: { container: HTMLElement | null }) {
  const { camera, size, gl } = useThree();
  const host = useMemo(() => document.createElement("div"), []);
  const pool = useRef<HTMLDivElement[]>([]);
  const last = useRef({ version: -1, pulls: null as unknown, focus: null as number | null, on: true, sel: "" });

  useEffect(() => {
    host.className = "pr-pins";
    container?.appendChild(host);
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(".pr-pin");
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
    const pulls = st.pulls.data?.pulls ?? null;
    const sel = st.selection?.id ?? "";
    const on = st.settings.pulls;
    if (l.version === viewState.version && l.pulls === pulls && l.focus === st.pullFocus && l.on === on && l.sel === sel && !rig.animating) return;
    Object.assign(l, { version: viewState.version, pulls, focus: st.pullFocus, on, sel });

    const wl = layoutClient().worlds.get("main");
    const view = viewOf("main");
    let n = 0;
    const stats: typeof pullPinStats.pins = [];
    const pins = on && pulls ? pullPins(pulls, st.pullFocus) : [];
    if (wl && view && pins.length) {
      const ctx: RouteContext = {
        nodes: wl.tree.nodes,
        regions: wl.regions,
        buildings: wl.buildings,
        drawn: new Map(view.regions.map((rv) => [rv.r.id, rv])),
        buildingRegions: new Set(view.buildingRegions),
      };
      const titles = new Map(pulls!.map((p) => [p.number, p.title]));
      const cam = camera as PerspectiveCamera;
      const [ox, oz] = view.offset;
      for (const g of pinGroups(pins, ctx)) {
        if (n >= MAX_PINS) break;
        const x = g.end.x + ox;
        const z = g.end.z + oz;
        _v.set(x, g.end.y - curveDrop(x, z), z).project(cam);
        if (_v.z > 1 || Math.abs(_v.x) > 1.05 || Math.abs(_v.y) > 1.05) continue;
        const el = (pool.current[n] ??= Object.assign(document.createElement("div"), { className: "pr-pin" }));
        if (!el.parentElement) host.appendChild(el);
        const id = dirIdOf(g.end.id);
        const numbers = [...new Set(g.notes.flatMap((p) => p.numbers))].sort((a, b) => b - a);
        const label = st.pullFocus !== null ? `#${st.pullFocus}` : numbers.length === 1 ? `🔀#${numbers[0]}` : `🔀${numbers.length}`;
        if (el.textContent !== label) el.textContent = label;
        el.dataset.id = id;
        const files = g.exact ? "" : `\n${g.notes.length} changed file${g.notes.length === 1 ? "" : "s"} inside`;
        el.title = numbers.map((k) => `#${k} ${titles.get(k) ?? ""}`).join("\n") + files;
        el.classList.toggle("focus", st.pullFocus !== null);
        el.classList.toggle("on", id === sel);
        el.style.display = "";
        // Float above where a 📌 note pin would stand, so both stay readable on one place.
        el.style.transform = `translate(${(((_v.x + 1) / 2) * size.width).toFixed(1)}px, ${(((1 - _v.y) / 2) * size.height).toFixed(1)}px) translate(-50%, calc(-100% - 22px))`;
        stats.push({ id, numbers, label });
        n++;
      }
    }
    for (let i = n; i < pool.current.length; i++) pool.current[i].style.display = "none";
    pullPinStats.pins = stats;
  });

  return null;
}
