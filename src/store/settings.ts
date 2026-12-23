import { inSidebar } from "../lib/host";
import type { LayoutAlgo } from "../layout/types";
import type { PaletteName } from "../lib/palette";

export interface Settings {
  palette: PaletteName;
  algo: LayoutAlgo;
  /** Flat 2D mode: top-down, no tilt, no decoration. */
  flat: boolean;
  curvature: boolean;
  reducedMotion: "auto" | "on" | "off";
  sound: boolean;
  showFog: boolean;
  excludedDirs: string[];
  /** e.g. `code -g {file}:{line}`; empty = $VISUAL / $EDITOR / VS Code. */
  editorCommand: string;
  heatDays: number;
  heat: boolean;
  ownership: boolean;
  villagers: boolean;
  /** Cars driving on the roads. */
  traffic: boolean;
  decorations: boolean;
  /** Trade routes: imports drawn as arcs between the places that use each other. */
  routes: boolean;
  onboarded: boolean;
  /** Rendering: adapt to the GPU, favor speed, or favor sharpness (see world/Quality.tsx). */
  graphics: "auto" | "smooth" | "sharp";
  /** Look for a newer release on launch (desktop app). */
  checkUpdates: boolean;
  /** Open GitHub pull requests: pins on the files they change (and the 🔀 panel). */
  pulls: boolean;
  /** The folder tree sidebar on the left. */
  tree: boolean;
  treeWidth: number;
}

export const DEFAULT_EXCLUDED = [".git", "node_modules", "vendor", "dist", "target", "build", ".next", ".venv", "venv", "__pycache__", ".gradle", ".idea", ".cache"];

export const DEFAULT_SETTINGS: Settings = {
  palette: "cozy",
  algo: "voronoi",
  flat: false,
  curvature: true,
  reducedMotion: "auto",
  sound: false,
  showFog: false,
  excludedDirs: DEFAULT_EXCLUDED,
  editorCommand: "",
  heatDays: 30,
  heat: false,
  ownership: false,
  villagers: true,
  traffic: true,
  decorations: true,
  routes: false,
  onboarded: false,
  checkUpdates: true,
  pulls: true,
  graphics: "auto",
  tree: true,
  treeWidth: 280,
};

const KEY = "gitlands.settings.v1";

export function loadSettings(): Settings {
  // The Side Bar is narrow: there the folder tree opens over the map, when asked for.
  const defaults = { ...DEFAULT_SETTINGS, tree: !inSidebar() };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch {
    /* storage unavailable */
  }
  return defaults;
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

export function prefersReducedMotion(s: Settings): boolean {
  if (s.reducedMotion === "on") return true;
  if (s.reducedMotion === "off") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}
