/** Adaptive resolution rules (pure; used by Quality.tsx). */
import type { Settings } from "../store/settings";

type Graphics = Settings["graphics"];

/** Frame-time samples per decision. */
export const WINDOW = 30;
/** Slower than this (ms per frame, ~42 fps): step the resolution down. */
const SLOW_MS = 24;
/** Faster than this (~55 fps): room to step back up. */
const FAST_MS = 18;
/** After stepping down, wait this long before trying the higher resolution again. */
export const RETRY_MS = 20_000;

export function limits(mode: Graphics, device: number): { max: number; min: number; idleFps: number } {
  const dev = Math.max(1, Math.min(device || 1, 2));
  switch (mode) {
    case "sharp":
      return { max: dev, min: dev, idleFps: 30 };
    case "smooth":
      return { max: Math.min(dev, 1), min: 0.5, idleFps: 20 };
    default:
      return { max: dev, min: 0.6, idleFps: 30 };
  }
}

/** Next resolution from the median frame time (pure, for tests). */
export function nextDpr(dpr: number, medianMs: number, lim: { max: number; min: number }, canRise: boolean): number {
  if (medianMs > SLOW_MS && dpr > lim.min) return Math.max(lim.min, Math.round(dpr * 0.8 * 100) / 100);
  if (medianMs < FAST_MS && dpr < lim.max && canRise) return Math.min(lim.max, Math.round(dpr * 1.2 * 100) / 100);
  return dpr;
}
