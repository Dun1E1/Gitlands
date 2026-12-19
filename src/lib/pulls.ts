/** Pull requests on the map: which PRs touch a place, and the pins to draw (pure). */
import type { PullChecks, PullRequest, PullReview } from "./types";

/** How often the list is refreshed while the window is in view. */
export const PULLS_REFRESH_MS = 120_000;

/** The PRs that change `path` (a file), or anything inside it (a folder; "" = the whole repo). */
export function pullsTouching(pulls: PullRequest[], path: string, isDir: boolean): PullRequest[] {
  const inside = (p: string) => (isDir ? path === "" || p.startsWith(path + "/") : p === path);
  return pulls.filter((pr) => pr.files?.some((f) => inside(f.path)));
}

export interface PullPin {
  path: string;
  /** The PRs changing this file, newest first. */
  numbers: number[];
}

/** One pin per changed file: of the focused PR only, or of every open PR (drafts included). */
export function pullPins(pulls: PullRequest[], focus: number | null): PullPin[] {
  const byPath = new Map<string, number[]>();
  for (const pr of pulls) {
    if (focus !== null && pr.number !== focus) continue;
    for (const f of pr.files ?? []) {
      if (f.change === "removed" || f.change === "deleted") continue; // nothing on the map to pin
      const list = byPath.get(f.path);
      if (list) list.push(pr.number);
      else byPath.set(f.path, [pr.number]);
    }
  }
  return [...byPath].map(([path, numbers]) => ({ path, numbers }));
}

export function reviewText(r: PullReview | null): { icon: string; text: string } | null {
  switch (r) {
    case "approved":
      return { icon: "✅", text: "Approved" };
    case "changesRequested":
      return { icon: "✋", text: "Changes requested" };
    case "reviewRequired":
      return { icon: "👀", text: "Review required" };
    default:
      return null;
  }
}

export function checksText(c: PullChecks | null): { icon: string; text: string } | null {
  switch (c) {
    case "success":
      return { icon: "🟢", text: "Checks passed" };
    case "failure":
      return { icon: "🔴", text: "Checks failed" };
    case "pending":
      return { icon: "🟡", text: "Checks running" };
    default:
      return null;
  }
}

/** The deepest folder containing every path ("" = the repo's top). */
export function commonDir(paths: string[]): string {
  const split = paths.map((p) => p.split("/").slice(0, -1));
  const first = split[0] ?? [];
  let n = 0;
  while (n < first.length && split.every((s) => s[n] === first[n])) n++;
  return first.slice(0, n).join("/");
}
