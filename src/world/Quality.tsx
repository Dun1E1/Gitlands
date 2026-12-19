/**
 * Keeps the map smooth on modest GPUs (integrated laptop graphics, Linux WebKitGTK).
 *
 * - Idle throttling: the canvas draws only when this loop says so. While you move the map (or
 *   anything moves on its own: a fly-to, the tour bus, a morph), every display frame is drawn;
 *   once things have been still for a moment, only the ambient life (waves, cars) is drawn, at
 *   30 fps.
 * - Adaptive resolution: the map is drawn pixel-bound, so when frames come too slowly the render
 *   resolution steps down, and steps back up when there's room again.
 * - Before going far down in resolution, anti-aliasing (the costliest part on weak GPUs) is
 *   switched off instead, once, and remembered for later launches.
 *
 * Settings → Graphics: "auto" (all of the above), "smooth" (lower resolution, no anti-aliasing,
 * 20 fps when idle) or "sharp" (full resolution always; idle throttling only).
 */
import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { create } from "zustand";
import { useApp } from "../store";
import type { Settings } from "../store/settings";
import { limits, nextDpr, WINDOW, RETRY_MS } from "./resolution";
import { rig } from "./rig";

type Graphics = Settings["graphics"];

/** What the renderer is doing (window.__gitlands.quality, and the Settings panel). */
export const quality = { dpr: 1, maxDpr: 1, fps: 0, idle: false, mode: "auto" as Graphics };

const NO_AA_KEY = "gitlands.gpu.noAntialias";

/** Whether the canvas is made with anti-aliasing (Scene remakes it when this changes). */
export const useAntialias = create<{ on: boolean }>(() => ({ on: readAntialias() }));

function readAntialias(): boolean {
  try {
    return localStorage.getItem(NO_AA_KEY) !== "1";
  } catch {
    return true;
  }
}

/** Auto mode found this GPU slow: drop anti-aliasing for good. */
function dropAntialias() {
  try {
    localStorage.setItem(NO_AA_KEY, "1");
  } catch {
    // Only for this session, then.
  }
  useAntialias.setState({ on: false });
}

/** Moving for this long after the last input or camera change. */
const ACTIVE_MS = 1200;
let lastActivity = performance.now();
/** Something changed that should be drawn at full rate for a moment. */
export function markActive() {
  lastActivity = performance.now();
}

export function Quality() {
  const advance = useThree((s) => s.advance);
  const setDpr = useThree((s) => s.setDpr);

  useEffect(() => {
    const opts = { capture: true, passive: true } as const;
    const events = ["pointermove", "pointerdown", "wheel", "keydown"] as const;
    for (const e of events) window.addEventListener(e, markActive, opts);
    const offRig = rig.onChange(markActive);
    const offStore = useApp.subscribe(markActive);

    let raf = 0;
    const t0 = performance.now();
    let lastFrame = 0;
    let samples: number[] = [];
    let riseAfter = 0;
    let mode: Graphics | null = null;

    const apply = (dpr: number) => {
      quality.dpr = dpr;
      setDpr(dpr);
      samples = [];
    };

    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const g = useApp.getState().settings.graphics;
      const lim = limits(g, window.devicePixelRatio);
      if (g !== mode) {
        // A new setting: start from the top of its range.
        mode = g;
        quality.mode = g;
        quality.maxDpr = lim.max;
        riseAfter = 0;
        apply(lim.max);
      }
      const active = t - lastActivity < ACTIVE_MS || rig.animating;
      quality.idle = !active;
      if (!active && t - lastFrame < 1000 / lim.idleFps - 2) return;

      // Frame times only count while drawing flat out (idle frames are spaced on purpose).
      if (active && lastFrame && t - lastFrame < 250) samples.push(t - lastFrame);
      lastFrame = t;
      // The canvas never draws by itself (frameloop "never"): this is the frame. Its clock is
      // the time we pass, in seconds since the scene started.
      advance((t - t0) / 1000, true);

      if (samples.length >= WINDOW) {
        const sorted = [...samples].sort((a, b) => a - b);
        const median = sorted[sorted.length >> 1];
        quality.fps = Math.round(1000 / median);
        const next = nextDpr(quality.dpr, median, lim, t > riseAfter);
        // Rather than a blurry picture, first try without anti-aliasing (the canvas is remade).
        if (g === "auto" && next < lim.max * 0.8 && useAntialias.getState().on) {
          dropAntialias();
          return;
        }
        if (next < quality.dpr) riseAfter = t + RETRY_MS;
        if (next !== quality.dpr) apply(next);
        else samples = [];
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      for (const e of events) window.removeEventListener(e, markActive, opts);
      offRig();
      offStore();
    };
  }, [advance, setDpr]);

  return null;
}
