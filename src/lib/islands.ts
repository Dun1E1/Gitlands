/** The archipelago (§6.5): which folders become islands, and where each island goes. */
import type { Folder, RepoSnapshot } from "./types";
import { sameRepoPath } from "./remote";

export interface IslandGroup {
  /** The folder the islands are in, when that folder is what was opened (null: worked out from a repo). */
  path: string | null;
  name: string;
  folders: Folder[];
}

/** A folder that isn't a Git repository: a map of its files, without Git features. */
export function isPlain(snap: Pick<RepoSnapshot, "head">): boolean {
  return !snap.head.sha && !snap.head.branch;
}

/**
 * At most `max` islands, in the folders' own order: the one being shown always makes it, and
 * repositories go before plain folders.
 */
export function pickIslands(folders: Folder[], root: string, max: number): Folder[] {
  if (folders.length <= max) return folders;
  const rank = (f: Folder) => (sameRepoPath(f.path, root) ? 0 : f.isRepo ? 1 : 2);
  const keep = new Set([...folders].sort((a, b) => rank(a) - rank(b)).slice(0, max));
  return folders.filter((f) => keep.has(f));
}

/** Positions of `n` islands on a roughly square grid, moved so island `anchor` lands on `at`. */
export function islandOffsets(n: number, spacing: number, anchor = 0, at: [number, number] = [0, 0]): [number, number][] {
  const cols = Math.ceil(Math.sqrt(n));
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols);
    // A last row that isn't full sits in the middle.
    const inRow = Math.min(cols, n - row * cols);
    out.push([((i % cols) + (cols - inRow) / 2) * spacing, row * spacing]);
  }
  const [ax, az] = out[anchor] ?? [0, 0];
  return out.map(([x, z]) => [x - ax + at[0], z - az + at[1]]);
}

export interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** The box around islands at `offsets`, with `margin` around each island's middle. */
export function islandsBox(offsets: [number, number][], margin: number): Box {
  const xs = offsets.map((o) => o[0]);
  const zs = offsets.map((o) => o[1]);
  return { minX: Math.min(...xs) - margin, maxX: Math.max(...xs) + margin, minZ: Math.min(...zs) - margin, maxZ: Math.max(...zs) + margin };
}
