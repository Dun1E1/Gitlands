/**
 * Tours (§6.6): a guided drive through a repo's important places. Hand-written tours come from
 * `.gitlands.yml`; the automatic tour is picked from what the map already knows (README, entry
 * points, the most imported files, recent activity, tests). Notes in the automatic tour are
 * built only from facts: counts, names and dates.
 */
import { parse } from "yaml";
import { isEntryPoint, isReadme, isTestFile } from "./classify";
import type { DepGraph, HistorySummary, MapNode, RepoSnapshot } from "./types";

export interface TourStop {
  /** Repo-relative path ("" = the whole island). */
  path: string;
  title: string;
  note: string;
}

export interface Tour {
  id: string;
  name: string;
  description?: string;
  source: "auto" | "file";
  stops: TourStop[];
  /** Problems found while reading the tour (e.g. stops whose path no longer exists). */
  warnings: string[];
}

type Snap = Pick<RepoSnapshot, "nodes" | "rootId">;

function byPath(snap: Snap): Map<string, MapNode> {
  const m = new Map<string, MapNode>();
  for (const n of Object.values(snap.nodes)) m.set(n.path, n);
  return m;
}

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirName = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const depth = (p: string) => (p ? p.split("/").length : 0);
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** "a, b and c" */
function listOf(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// ---------------------------------------------------------------------------------------
// .gitlands.yml

/**
 * Read hand-written tours:
 *
 *   tours:
 *     - name: Getting started
 *       description: optional
 *       stops:
 *         - path: README.md
 *           title: optional (defaults to the file or folder name)
 *           note: Start here.
 *
 * Stops whose path isn't on the map are dropped with a warning. A file that can't be read at
 * all gives no tours and one warning.
 */
export function parseTourFile(text: string, snap: Snap): { tours: Tour[]; warnings: string[] } {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (e) {
    return { tours: [], warnings: [`.gitlands.yml can't be read: ${(e as Error).message.split("\n")[0]}`] };
  }
  const list = (doc as { tours?: unknown } | null)?.tours;
  if (!Array.isArray(list)) return { tours: [], warnings: doc == null ? [] : ["`.gitlands.yml` has no `tours:` list."] };
  const nodes = byPath(snap);
  const tours: Tour[] = [];
  const warnings: string[] = [];
  list.forEach((t, i) => {
    const raw = (t ?? {}) as { name?: unknown; description?: unknown; stops?: unknown };
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : `Tour ${i + 1}`;
    const tw: string[] = [];
    const stops: TourStop[] = [];
    for (const s of Array.isArray(raw.stops) ? raw.stops : []) {
      const stop = (typeof s === "string" ? { path: s } : (s ?? {})) as { path?: unknown; title?: unknown; note?: unknown };
      if (typeof stop.path !== "string") {
        tw.push(`"${name}": a stop has no path.`);
        continue;
      }
      const path = stop.path.trim().replace(/^\.?\/+/, "").replace(/\/+$/, "");
      const node = nodes.get(path);
      if (!node) {
        tw.push(`"${name}": ${path || "/"} isn't in this repository any more.`);
        continue;
      }
      stops.push({
        path,
        title: typeof stop.title === "string" && stop.title.trim() ? stop.title.trim() : node.name || "The whole island",
        note: typeof stop.note === "string" ? stop.note.trim() : "",
      });
    }
    if (!stops.length) tw.push(`"${name}" has no stops on the map, so it's left out.`);
    warnings.push(...tw);
    if (stops.length) tours.push({ id: `file:${i}`, name, description: typeof raw.description === "string" ? raw.description : undefined, source: "file", stops, warnings: tw });
  });
  return { tours, warnings };
}

// ---------------------------------------------------------------------------------------
// The automatic tour

const ENTRY_RANK = ["main", "__main__", "index", "app", "server", "program", "lib", "mod"];
/** Program languages: `main.tf` or `index.html` aren't where a program starts. */
const CODE_EXT = /\.(ts|tsx|mts|js|jsx|mjs|cjs|go|rs|py|java|kt|rb|c|cc|cpp|cs|swift|php|scala|ex|exs|dart|lua|zig)$/i;

/** How likely a file is the program's starting point (lower is better), or null. */
function entryRank(n: MapNode): number | null {
  if (n.kind !== "file" || !isEntryPoint(n.name) || !CODE_EXT.test(n.name) || isTestFile(n.name, n.path) || n.name === "__init__.py") return null;
  const stem = n.name.slice(0, n.name.indexOf(".")).toLowerCase();
  // `mod.rs` and `lib.rs` are entry points of a crate, but rarely the program's.
  return ENTRY_RANK.indexOf(stem) * 2 + depth(n.path);
}

export interface AutoTourInput {
  snap: Snap;
  deps?: DepGraph | null;
  history?: HistorySummary | null;
  /** Most stops in the tour (the finale included). */
  max?: number;
}

export function autoTour({ snap, deps, history, max = 9 }: AutoTourInput): Tour {
  const nodes = byPath(snap);
  const root = snap.nodes[snap.rootId];
  const stops: TourStop[] = [];
  const used = new Set<string>();
  const add = (path: string, title: string, note: string) => {
    if (used.has(path) || stops.length >= max - 1) return false;
    used.add(path);
    stops.push({ path, title, note });
    return true;
  };
  const files = [...nodes.values()].filter((n) => n.kind === "file" && !n.ignored);
  const topDirs = new Set(files.map((f) => f.path.split("/")[0]).filter((d) => nodes.get(d)?.kind === "dir"));

  // Imports: who uses each file / folder (distinct importers), and what each file uses.
  const usedBy = new Map<string, Set<string>>();
  const usesCount = new Map<string, number>();
  for (const e of deps?.edges ?? []) {
    if (!usedBy.has(e.to)) usedBy.set(e.to, new Set());
    usedBy.get(e.to)!.add(e.from);
    usesCount.set(e.from, (usesCount.get(e.from) ?? 0) + 1);
  }

  // 1. The welcome sign.
  const readme = files.filter((f) => isReadme(f.name)).sort((a, b) => depth(a.path) - depth(b.path))[0];
  if (readme) {
    const where = readme.path.includes("/") ? `the ${dirName(readme.path)} folder's` : "the island's";
    add(readme.path, "Welcome sign", `${readme.name} is ${where} welcome sign: the best place to start reading about ${root?.name || "this project"}.`);
  }

  // 2. Where the programs start: the best entry point in each top-level area (at most two).
  const entries = files
    .map((f) => ({ f, rank: entryRank(f) }))
    .filter((e): e is { f: MapNode; rank: number } => e.rank !== null)
    .sort((a, b) => a.rank - b.rank || (a.f.path < b.f.path ? -1 : 1));
  const entryAreas = new Set<string>();
  for (const { f } of entries) {
    const area = depth(f.path) > 1 ? f.path.split("/")[0] : "";
    if (entryAreas.has(area) || entryAreas.size >= 2) continue;
    const uses = usesCount.get(f.path) ?? 0;
    const area_ = area ? ` of ${area}` : "";
    const note = `${f.name} is a starting point${area_}: the program begins here.` + (uses ? ` It brings in ${plural(uses, "other file")} from this repo.` : "");
    if (add(f.path, `Entry point${area_}`, note)) entryAreas.add(area);
  }

  // 3. The most-used places: what many other files import.
  const core = [...usedBy]
    .filter(([p]) => nodes.has(p) && !isTestFile(baseName(p), p))
    .map(([p, s]) => ({ p, n: s.size, from: [...s] }))
    .filter((c) => c.n >= 2)
    .sort((a, b) => b.n - a.n || (a.p < b.p ? -1 : 1));
  const coreDirs = new Set<string>();
  let coreCount = 0;
  for (const c of core) {
    if (coreCount >= 3) break;
    // Spread out: one per folder.
    if (coreDirs.has(dirName(c.p))) continue;
    const node = nodes.get(c.p)!;
    const sample = c.from
      .map(baseName)
      .sort()
      .slice(0, 3);
    if (c.n > sample.length) sample.push(`${c.n - sample.length} more`);
    const what = node.kind === "dir" ? `The ${node.name} package` : node.name;
    const note = `${what} is used by ${plural(c.n, "file")}, including ${listOf(sample)}. A change here travels far.`;
    if (add(c.p, coreCount === 0 ? "The busiest crossroads" : "A well-used crossroads", note)) {
      coreDirs.add(dirName(c.p));
      coreCount++;
    }
  }

  // 4. Where the work is happening: the folder with the most recent commits.
  if (history) {
    const hot = [...nodes.values()]
      .filter((n) => n.kind === "dir" && n.path && depth(n.path) <= 3)
      .map((n) => ({ n, h: history.nodes[n.id] }))
      .filter((x) => x.h && x.h.churn > 0)
      // Prefer the most specific busy folder: churn, then depth.
      .sort((a, b) => b.h!.churn - a.h!.churn || depth(b.n.path) - depth(a.n.path))[0];
    if (hot) {
      const h = hot.h!;
      const who = h.topAuthors[0] ? ` ${h.topAuthors[0].name} did the most work here (${Math.round(h.topAuthors[0].share * 100)}%).` : "";
      const last = h.lastCommit ? ` Latest: “${h.lastCommit.summary}”.` : "";
      add(hot.n.path, "Under construction", `${hot.n.name} is the busiest part of the island: ${plural(h.churn, "commit")} in the last ${history.sinceDays} days.${who}${last}`);
    }
  }

  // 5. The greenhouses: where most of the tests live.
  const testDirs = new Map<string, number>();
  for (const f of files) if (isTestFile(f.name, f.path)) testDirs.set(dirName(f.path), (testDirs.get(dirName(f.path)) ?? 0) + 1);
  const tests = [...testDirs].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  if (tests) {
    const total = [...testDirs.values()].reduce((a, b) => a + b, 0);
    const node = nodes.get(tests[0]);
    const elsewhere = total > tests[1] ? `, out of ${plural(total, "test file")} in the repo` : "";
    add(tests[0], "The greenhouses", `Tests grow here: ${node?.name || "the root"} holds ${plural(tests[1], "test file")}${elsewhere}. Greenhouses on the map are tests.`);
  }

  // Finale: the whole island.
  const regions = topDirs.size;
  stops.push({
    path: "",
    title: "That's the tour!",
    note: `${root?.name || "This repo"}: ${plural(files.length, "file")}${regions ? ` in ${plural(regions, "region")}` : ""}. Explore on your own, or press 🧭 to take another tour.`,
  });
  return { id: "auto", name: "Grand tour (automatic)", description: "The main sights, picked from this repo's files, imports and history.", source: "auto", stops, warnings: [] };
}
