/** Pastel palettes. "colorblind" swaps hues to stay distinguishable (Okabe–Ito based). */
import type { Biome, BuildingType } from "./classify";
import type { FileStatus } from "./types";
import { hueOf } from "./hash";

export type PaletteName = "cozy" | "colorblind";

export interface Palette {
  biome: Record<Biome, string>;
  building: Record<BuildingType, string>;
  roof: string;
  status: Record<Exclude<FileStatus, "clean">, string>;
  sea: string;
  seaDeep: string;
  river: string;
  road: string;
  roadLine: string;
  cars: string[];
  beach: string;
  sky: string;
  outline: string;
  heatHot: string;
  heatCold: string;
  added: string;
  removed: string;
}

const cozy: Palette = {
  biome: {
    meadow: "#a8d98a",
    autumn: "#f0b070",
    jungle: "#72c08a",
    beach: "#ecd9a0",
    farmland: "#d6d68a",
    highlands: "#b8b4a8",
    flowers: "#f2c4d8",
    plaza: "#d4d0c8",
    grassland: "#bcdca0",
    fog: "#d8dde3",
  },
  building: {
    house: "#fff3e0",
    greenhouse: "#d8f5e0",
    library: "#e8dcf8",
    lighthouse: "#ffffff",
    castle: "#f4e6c8",
    workshop: "#f0d8b8",
    market: "#ffe0b0",
    shed: "#c8c4bc",
    warehouse: "#b8c4d0",
    signpost: "#d8b890",
  },
  roof: "#e0785a",
  status: {
    modified: "#f0a020",
    staged: "#3cb371",
    untracked: "#6fa8e8",
    conflicted: "#e8484a",
    deleted: "#9a9a9a",
    renamed: "#b07de0",
  },
  sea: "#7ec8e3",
  seaDeep: "#4a9fc8",
  river: "#8fd0ea",
  road: "#cbbfab",
  roadLine: "#f6eedc",
  cars: ["#e8584a", "#f0a83a", "#4a9ad8", "#6cc070", "#f4f0e8", "#a878d8", "#38b8b0", "#f08cae"],
  beach: "#f3e3b5",
  sky: "#dff1fb",
  outline: "#4a3b35",
  heatHot: "#ffb347",
  heatCold: "#7a9a6a",
  added: "#46c46e",
  removed: "#b0b0b8",
};

const colorblind: Palette = {
  ...cozy,
  biome: {
    meadow: "#9fd4c0",
    autumn: "#f2c26b",
    jungle: "#66b0a0",
    beach: "#f0e4a8",
    farmland: "#d9c8a0",
    highlands: "#b4b4b4",
    flowers: "#e8b8d0",
    plaza: "#d8d8d8",
    grassland: "#c4dcc8",
    fog: "#dcdcdc",
  },
  status: {
    modified: "#e69f00",
    staged: "#009e73",
    untracked: "#56b4e9",
    conflicted: "#d55e00",
    deleted: "#999999",
    renamed: "#cc79a7",
  },
  added: "#009e73",
  removed: "#bbbbbb",
};

export const PALETTES: Record<PaletteName, Palette> = { cozy, colorblind };

/** Author color: pastel hue from a hash of the name. */
export function authorColor(name: string): string {
  return `hsl(${hueOf(name)}, 62%, 66%)`;
}
