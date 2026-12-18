/** Pure helpers for the file tree sidebar: which rows are visible, and change counts per folder. */
import type { FileStatus, MapNode, RepoSnapshot } from "../lib/types";

export interface TreeRow {
  id: string;
  depth: number;
  node: MapNode;
  /** Dirs only: whether the row is open. */
  open: boolean;
}

/** Dirs before files, then by name (case-insensitive, natural number order). */
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
export function sortedChildren(snap: RepoSnapshot, id: string): MapNode[] {
  const n = snap.nodes[id];
  if (!n) return [];
  return n.children
    .map((c) => snap.nodes[c])
    .filter((c): c is MapNode => !!c)
    .sort((a, b) => (a.kind === b.kind ? collator.compare(a.name, b.name) : a.kind === "dir" ? -1 : 1));
}

/** Ids of every ancestor of `id` (root excluded), outermost first. */
export function ancestorsOf(snap: RepoSnapshot, id: string): string[] {
  const out: string[] = [];
  let p = snap.nodes[id]?.parent ?? null;
  while (p && p !== snap.rootId) {
    out.unshift(p);
    p = snap.nodes[p]?.parent ?? null;
  }
  return out;
}

/**
 * The rows to draw, depth-first. Without a filter, a dir's children show when it's in `expanded`.
 * With a filter, only matches (by name, case-insensitive) and their ancestors show, all open.
 */
export function visibleRows(snap: RepoSnapshot, expanded: ReadonlySet<string>, filter = ""): TreeRow[] {
  const rows: TreeRow[] = [];
  const q = filter.trim().toLowerCase();
  let keep: Set<string> | null = null;
  if (q) {
    keep = new Set();
    for (const n of Object.values(snap.nodes)) {
      if (n.id === snap.rootId || !n.name.toLowerCase().includes(q)) continue;
      keep.add(n.id);
      for (const a of ancestorsOf(snap, n.id)) keep.add(a);
    }
  }
  const walk = (id: string, depth: number) => {
    for (const c of sortedChildren(snap, id)) {
      if (keep && !keep.has(c.id)) continue;
      const open = c.kind === "dir" && (keep ? true : expanded.has(c.id));
      rows.push({ id: c.id, depth, node: c, open });
      if (open) walk(c.id, depth + 1);
    }
  };
  walk(snap.rootId, 0);
  return rows;
}

/** Number of changed files under each dir (and 1 for each changed file). */
export function changeCounts(snap: RepoSnapshot, statuses: ReadonlyMap<string, FileStatus>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, st] of statuses) {
    if (st === "clean" || !snap.nodes[id]) continue;
    let cur: string | null = id;
    while (cur) {
      out.set(cur, (out.get(cur) ?? 0) + 1);
      cur = snap.nodes[cur]?.parent ?? null;
    }
  }
  return out;
}
