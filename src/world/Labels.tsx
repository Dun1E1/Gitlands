/**
 * Map labels as a DOM overlay: biggest names first, greedy collision hiding, change badges
 * on directories (e.g. "✎ 4"), name signs on buildings when zoomed in, landmarks always.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Vector3, type PerspectiveCamera } from "three";
import { LOD } from "../config";
import { layoutClient } from "../layout/client";
import { isDistrictId } from "../layout/weights";
import { buildingType, isLandmark } from "../lib/classify";
import { useApp } from "../store";
import { topHeight } from "./lod";
import { rig } from "./rig";
import { curveDrop } from "./shaders";
import { viewState } from "./viewState";

interface Cand {
  key: string;
  text: string;
  badge: string;
  x: number;
  y: number;
  prio: number;
  size: number;
  cls: string;
  path: string;
  world: string;
  id: string;
  /** Fallback anchor points tried in order when the main one collides. */
  alts?: Array<[number, number]>;
}

const _v = new Vector3();

/** Count of changed files under each directory (live statuses + compare marks). */
function changeCounts(): Map<string, number> {
  const st = useApp.getState();
  const out = new Map<string, number>();
  for (const w of st.worlds) {
    const ids: string[] = [];
    if (w.kind === "main" && st.timeIndex === null && !st.compare) ids.push(...st.statuses.keys());
    if (w.kind === "island") for (const n of Object.values(w.snapshot.nodes)) if (n.status && n.status !== "clean" && !w.marks?.has(n.id)) ids.push(n.id);
    if (w.marks) ids.push(...w.marks.keys());
    for (const id of ids) {
      let p = w.snapshot.nodes[id]?.parent ?? null;
      while (p) {
        const k = w.id + ":" + p;
        out.set(k, (out.get(k) ?? 0) + 1);
        p = w.snapshot.nodes[p]?.parent ?? null;
      }
    }
  }
  return out;
}

export function Labels({ container }: { container: HTMLElement | null }) {
  const { camera, size, gl } = useThree();
  const pool = useRef<HTMLDivElement[]>([]);
  const host = useMemo(() => document.createElement("div"), []);
  const state = useRef({ version: -1, counts: new Map<string, number>(), countsKey: "", hover: "" });

  useEffect(() => {
    host.className = "labels";
    container?.appendChild(host);
    // Region names are clickable: click selects, double-click flies there; the wheel still zooms.
    const target = (e: Event) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(".label.region, .label.island");
      return el?.dataset.id && el.dataset.world ? { world: el.dataset.world, id: el.dataset.id } : null;
    };
    const onClick = (e: MouseEvent) => {
      const t = target(e);
      if (t) useApp.getState().select(t);
    };
    const onDbl = (e: MouseEvent) => {
      const t = target(e);
      if (t) void useApp.getState().flyTo(t);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      gl.domElement.dispatchEvent(new WheelEvent("wheel", e));
    };
    host.addEventListener("click", onClick);
    host.addEventListener("dblclick", onDbl);
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      host.removeEventListener("click", onClick);
      host.removeEventListener("dblclick", onDbl);
      host.removeEventListener("wheel", onWheel);
      host.remove();
    };
  }, [container, host, gl]);

  useFrame(() => {
    const st = useApp.getState();
    const s = state.current;
    const ck = `${st.statusVersion}|${st.worlds.map((w) => `${w.root}:${w.marks?.size ?? 0}`).join()}|${st.timeIndex}|${st.compare?.head ?? ""}`;
    if (ck !== s.countsKey) {
      s.countsKey = ck;
      s.counts = changeCounts();
      s.version = -1;
    }
    const hoverKey = `${st.hover?.id}|${st.selection?.id}|${st.pin?.id}`;
    if (s.version === viewState.version && rig.animating === false && hoverKey === s.hover) return;
    s.version = viewState.version;
    s.hover = hoverKey;

    const cam = camera as PerspectiveCamera;
    const W = size.width;
    const H = size.height;
    const cands: Cand[] = [];
    const project = (x: number, y: number, z: number): [number, number] | null => {
      _v.set(x, y - curveDrop(x, z), z).project(cam);
      if (_v.z > 1 || _v.z < -1) return null;
      const sx = ((_v.x + 1) / 2) * W;
      const sy = ((1 - _v.y) / 2) * H;
      if (sx < -50 || sx > W + 50 || sy < -20 || sy > H + 20) return null;
      return [sx, sy];
    };

    for (const v of viewState.views) {
      const w = st.worlds.find((x) => x.id === v.world);
      const wl = layoutClient().worlds.get(v.world);
      if (!w || !wl) continue;
      const [ox, oz] = v.offset;
      for (const rv of v.regions) {
        const r = rv.r;
        if (isDistrictId(r.id)) continue;
        const node = w.snapshot.nodes[r.id];
        if (!node) continue;
        if (r.depth === 0) {
          // Island title, only when zoomed out.
          if (st.archipelago ? rv.px > 40 && rv.coverage < 0.9 : rv.px > 200 && rv.coverage < 0.6) {
            const p = project(r.centroid[0] + ox, topHeight(0), r.bbox.minY + oz - 15);
            // Worktrees of the main island also say which branch they are.
            const label = w.marks && w.kind === "island" && w.branch ? `${node.name} ⎇ ${w.branch}` : node.name;
            if (p) cands.push({ key: v.world + ":title", text: label, badge: "", x: p[0], y: p[1], prio: 1e9, size: st.archipelago ? Math.max(13, Math.min(22, rv.px / 9)) : 22, cls: st.archipelago ? "label title island" : "label title", path: "", world: v.world, id: r.id });
          }
          continue;
        }
        if (rv.px < LOD.minRegionLabelPx && !(st.selection?.id === r.id)) continue;
        const n = s.counts.get(v.world + ":" + r.id) ?? 0;
        const badge = n > 0 ? `✎ ${n}` : "";
        if (rv.open) {
          // Open regions: their name sits along the top edge, like a country title.
          // Nested open regions often share that edge, so also try a little further in.
          const span = r.bbox.maxY - r.bbox.minY;
          const pts = [0.06, 0.14, 0.24, 0.36]
            .map((f) => project(r.centroid[0] + ox, topHeight(r.depth), r.bbox.minY + oz + span * f))
            .filter((q): q is [number, number] => q !== null);
          const [p, ...alts] = pts;
          if (p) cands.push({ key: v.world + ":" + r.id, text: node.name, badge, x: p[0], y: p[1], alts, prio: rv.px * 0.6 - r.depth, size: Math.min(20, 11 + rv.px / 90), cls: "label region open", path: node.path, world: v.world, id: r.id });
        } else {
          const p = project(r.centroid[0] + ox, topHeight(r.depth) + 0.5, r.centroid[1] + oz);
          if (p) cands.push({ key: v.world + ":" + r.id, text: node.name, badge, x: p[0], y: p[1], prio: rv.px * 1.0 - r.depth, size: Math.min(22, 11 + rv.px / 40), cls: "label region", path: node.path, world: v.world, id: r.id });
        }
      }
      for (const b of v.buildings) {
        const node = w.snapshot.nodes[b.id];
        if (!node) continue;
        const region = wl.regions.get(b.region);
        const y = topHeight(region?.depth ?? 1) + b.height * 1.25 + b.size * 0.3;
        const bx = b.x + ox;
        const bz = b.y + oz;
        const p = project(bx, y, bz);
        if (!p) continue;
        // Pixel size of the footprint, from the distance to the camera.
        const dist = cam.position.distanceTo(_v.set(bx, y, bz));
        const px = (b.size / (2 * dist * Math.tan((cam.fov * Math.PI) / 360))) * H;
        const landmark = isLandmark(buildingType(node));
        const marked = st.selection?.id === b.id || st.pin?.id === b.id || st.hover?.id === b.id;
        if (px < LOD.buildingLabelPx && !(landmark && px > 6) && !marked) continue;
        cands.push({ key: v.world + ":" + b.id, text: node.name, badge: "", x: p[0], y: p[1], prio: (landmark ? 400 : 0) + px + (marked ? 1e6 : 0), size: 12, cls: landmark ? "label sign landmark" : "label sign", path: node.path, world: v.world, id: b.id });
      }
    }

    cands.sort((a, b) => b.prio - a.prio);
    const placed: Array<[number, number, number, number]> = [];
    const shown: Cand[] = [];
    for (const c of cands) {
      if (shown.length >= LOD.maxLabels) break;
      // Open-region names are uppercase with wide letter-spacing (see styles.css).
      const perChar = c.cls.includes("open") ? 0.86 : 0.6;
      const w = c.text.length * c.size * perChar + (c.badge ? (c.badge.length + 2) * 12 * 0.6 + 10 : 0) + 14;
      const h = c.size * 1.5 + 4;
      const free = (x: number, y: number) => {
        const box: [number, number, number, number] = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
        return placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1]) ? null : box;
      };
      let box = free(c.x, c.y);
      for (const [ax, ay] of c.alts ?? []) {
        if (box) break;
        box = free(ax, ay);
        if (box) {
          c.x = ax;
          c.y = ay;
        }
      }
      if (!box) continue;
      placed.push(box);
      shown.push(c);
    }

    // Write to the DOM pool.
    while (pool.current.length < shown.length) {
      const el = document.createElement("div");
      host.appendChild(el);
      pool.current.push(el);
    }
    for (let i = 0; i < pool.current.length; i++) {
      const el = pool.current[i];
      const c = shown[i];
      if (!c) {
        if (el.style.display !== "none") el.style.display = "none";
        continue;
      }
      el.style.display = "";
      const sel = st.selection?.id === c.id && st.selection.world === c.world ? " selected" : "";
      const cls = c.cls + sel;
      if (el.className !== cls) el.className = cls;
      const html = c.badge ? `${escapeHtml(c.text)}<span class="badge">${c.badge}</span>` : escapeHtml(c.text);
      if (el.dataset.k !== c.key + html) {
        el.innerHTML = html;
        el.dataset.k = c.key + html;
        el.dataset.label = c.text;
        el.dataset.path = c.path;
        el.dataset.world = c.world;
        el.dataset.id = c.id;
      }
      el.style.fontSize = `${c.size}px`;
      el.style.transform = `translate(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }, -1);

  return null;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
