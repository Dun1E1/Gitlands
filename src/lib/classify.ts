/** Visual language (§8): which building a file becomes, which biome a region is. */
import type { MapNode } from "./types";

export type BuildingType =
  | "house"
  | "greenhouse"
  | "library"
  | "lighthouse"
  | "castle"
  | "workshop"
  | "market"
  | "shed"
  | "warehouse"
  | "signpost";

export const BUILDING_TYPES: BuildingType[] = [
  "house",
  "greenhouse",
  "library",
  "lighthouse",
  "castle",
  "workshop",
  "market",
  "shed",
  "warehouse",
  "signpost",
];

export const BUILDING_LABEL: Record<BuildingType, string> = {
  house: "House — source file (taller = more lines)",
  greenhouse: "Greenhouse — test file",
  library: "Library — docs",
  lighthouse: "Lighthouse — README (landmark)",
  castle: "Castle — entry point: main / index / app (landmark)",
  workshop: "Windmill workshop — config & build files",
  market: "Market stall — assets (images, fonts)",
  shed: "Shed — generated & lock files",
  warehouse: "Warehouse — binary or very large files",
  signpost: "Signpost — symlink",
};

const TEST_RE = /(^|[._-])(test|tests|spec)([._-]|$)|^test_|_test\.[a-z]+$/i;
const ENTRY_RE = /^(main|index|app|mod|lib|__main__|__init__|program|server)\.[a-z0-9]+$/i;
const CONFIG_NAMES = new Set([
  "package.json",
  "cargo.toml",
  "pyproject.toml",
  "setup.py",
  "setup.cfg",
  "go.mod",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "settings.gradle",
  "makefile",
  "cmakelists.txt",
  "dockerfile",
  "tsconfig.json",
  "vite.config.ts",
  "webpack.config.js",
  ".gitignore",
  ".gitattributes",
  ".editorconfig",
  ".eslintrc",
  ".prettierrc",
  "tauri.conf.json",
]);
const GENERATED_RE = /(\.lock$|-lock\.(json|yaml)$|\.min\.(js|css)$|\.map$|\.generated\.|\.g\.[a-z]+$|\.pb\.go$|_pb2\.py$)/i;
const ASSET_LANGS = new Set(["Image", "Font", "Media"]);
const CONFIG_LANGS = new Set(["JSON", "YAML", "TOML", "Config"]);
const LARGE_BYTES = 1_000_000;

export function isTestFile(name: string, path: string): boolean {
  return TEST_RE.test(name) || /(^|\/)(tests?|__tests__|spec)\//i.test(path);
}

export function isReadme(name: string): boolean {
  return /^readme(\.[a-z]+)?$/i.test(name);
}

export function isEntryPoint(name: string): boolean {
  return ENTRY_RE.test(name);
}

export function buildingType(n: MapNode): BuildingType {
  if (n.kind === "symlink") return "signpost";
  const name = n.name;
  const lower = name.toLowerCase();
  if (isReadme(name)) return "lighthouse";
  if (n.language === "Lockfile" || GENERATED_RE.test(lower)) return "shed";
  if (n.binary || n.bytes > LARGE_BYTES) return ASSET_LANGS.has(n.language ?? "") ? "market" : "warehouse";
  if (ASSET_LANGS.has(n.language ?? "")) return "market";
  if (isTestFile(name, n.path)) return "greenhouse";
  if (CONFIG_NAMES.has(lower) || /^\.github\//.test(n.path) || /\.(ya?ml)$/.test(lower) && n.path.includes(".github")) return "workshop";
  if (isEntryPoint(name)) return "castle";
  if (n.language === "Markdown") return "library";
  if (CONFIG_LANGS.has(n.language ?? "")) return "workshop";
  return "house";
}

export function isLandmark(t: BuildingType): boolean {
  return t === "lighthouse" || t === "castle";
}

/** Group key so related files (x.ts, x.test.ts, test_x.py, x_test.go) sit next to each other. */
export function groupKey(name: string): string {
  let base = name.toLowerCase();
  base = base.replace(/^test_/, "");
  base = base.replace(/(\.|_|-)(test|spec|tests)(?=\.|$)/, "");
  const dot = base.indexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

// ---------------------------------------------------------------------------------------
// Biomes = dominant language of a region.

export type Biome =
  | "meadow"
  | "autumn"
  | "jungle"
  | "beach"
  | "farmland"
  | "highlands"
  | "flowers"
  | "plaza"
  | "grassland"
  | "fog";

export function biomeOf(language: string | undefined, ignored?: boolean): Biome {
  if (ignored) return "fog";
  switch (language) {
    case "TypeScript":
    case "JavaScript":
    case "Vue":
    case "Svelte":
    case "HTML":
    case "CSS":
      return "meadow";
    case "Rust":
      return "autumn";
    case "Python":
      return "jungle";
    case "Go":
      return "beach";
    case "Java":
    case "Kotlin":
    case "Scala":
    case "C#":
      return "farmland";
    case "C":
    case "C++":
    case "Shell":
      return "highlands";
    case "Markdown":
      return "flowers";
    case "JSON":
    case "YAML":
    case "TOML":
    case "Config":
      return "plaza";
    default:
      return "grassland";
  }
}

export const BIOME_LABEL: Record<Biome, string> = {
  meadow: "Green meadow — TypeScript / JavaScript",
  autumn: "Autumn forest — Rust",
  jungle: "Lush jungle — Python",
  beach: "Sandy beach — Go",
  farmland: "Cozy farmland — Java / Kotlin",
  highlands: "Rocky highlands — C / C++",
  flowers: "Flower fields — docs",
  plaza: "Stone plazas — config",
  grassland: "Grassland — mixed / other",
  fog: "Fog — excluded vendor/build dirs",
};
