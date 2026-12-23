/** Corner minimap: the whole world (top levels) + the current viewport; click to jump. */
import { useEffect, useRef } from "react";
import { LAYOUT } from "../config";
import { layoutClient } from "../layout/client";
import { islandsBox } from "../lib/islands";
import { biomeOf } from "../lib/classify";
import { PALETTES } from "../lib/palette";
import { useApp } from "../store";
import { regionNode } from "../world/colors";
import { rig } from "../world/rig";
import { viewState } from "../world/viewState";

const SIZE = 168;

export function Minimap() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let raf = 0;
    let last = "";
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const st = useApp.getState();
      const key = `${viewState.version}|${st.layoutTick}|${st.settings.palette}|${st.worlds.map((w) => w.root).join()}`;
      if (key === last) return;
      last = key;
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext("2d")!;
      const dpr = window.devicePixelRatio || 1;
      if (c.width !== SIZE * dpr) {
        c.width = SIZE * dpr;
        c.height = SIZE * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const pal = PALETTES[st.settings.palette];
      ctx.fillStyle = pal.sea;
      ctx.fillRect(0, 0, SIZE, SIZE);
      const box = islandsBox(st.worlds.length ? st.worlds.map((w) => w.offset) : [[0, 0]], LAYOUT.worldRadius * 1.15);
      const span = Math.max(box.maxX - box.minX, box.maxZ - box.minZ);
      const cx = (box.minX + box.maxX) / 2;
      const cz = (box.minZ + box.maxZ) / 2;
      const scale = SIZE / span;
      const tx = (x: number) => SIZE / 2 + (x - cx) * scale;
      const tz = (z: number) => SIZE / 2 + (z - cz) * scale;
      for (const w of st.worlds) {
        const wl = layoutClient().worlds.get(w.id);
        if (!wl) continue;
        const [ox, oz] = w.offset;
        const regs = [...wl.regions.values()].filter((r) => r.depth <= 2).sort((a, b) => a.depth - b.depth);
        for (const r of regs) {
          ctx.beginPath();
          r.shape.forEach(([x, z], i) => (i ? ctx.lineTo(tx(x + ox), tz(z + oz)) : ctx.moveTo(tx(x + ox), tz(z + oz))));
          ctx.closePath();
          if (r.depth === 0) ctx.fillStyle = pal.beach;
          else {
            const node = regionNode(w.snapshot, r.id);
            ctx.fillStyle = pal.biome[biomeOf(node?.language, node?.ignored)];
          }
          ctx.fill();
          if (r.depth === 1) {
            ctx.strokeStyle = "rgba(80,60,50,0.35)";
            ctx.lineWidth = 0.6;
            ctx.stroke();
          }
        }
      }
      // Viewport footprint.
      const f = viewState.footprint;
      if (f.length) {
        ctx.beginPath();
        f.forEach(([x, z], i) => (i ? ctx.lineTo(tx(x), tz(z)) : ctx.moveTo(tx(x), tz(z))));
        ctx.closePath();
        ctx.fillStyle = "rgba(255,255,255,0.18)";
        ctx.fill();
        ctx.strokeStyle = "#e8484a";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      (c as HTMLCanvasElement & { __map?: { cx: number; cz: number; scale: number } }).__map = { cx, cz, scale };
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const jump = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget as HTMLCanvasElement & { __map?: { cx: number; cz: number; scale: number } };
    if (!c.__map) return;
    const r = c.getBoundingClientRect();
    const x = (e.clientX - r.left - SIZE / 2) / c.__map.scale + c.__map.cx;
    const z = (e.clientY - r.top - SIZE / 2) / c.__map.scale + c.__map.cz;
    rig.flyTo(x, z, rig.distance > LAYOUT.worldRadius ? 300 : Math.max(60, rig.distance * 0.5));
  };

  return (
    <div className="minimap" title="Minimap — click to jump">
      <canvas ref={ref} style={{ width: SIZE, height: SIZE }} onClick={jump} data-testid="minimap" />
    </div>
  );
}
