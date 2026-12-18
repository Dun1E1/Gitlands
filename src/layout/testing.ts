/** Test helpers: build a RepoSnapshot-shaped tree from a list of files (mirrors build_snapshot). */
import { nodeId } from "../lib/hash";
import { mulberry32 } from "../lib/prng";
import type { MapNode, RepoSnapshot } from "../lib/types";

export function snapshotFromFiles(files: Array<[path: string, lines: number]>, rootName = "repo"): RepoSnapshot {
  const nodes: Record<string, MapNode> = {};
  const mk = (path: string, kind: MapNode["kind"], lines?: number): MapNode => {
    const slash = path.lastIndexOf("/");
    const parentPath = path === "" ? null : slash < 0 ? "" : path.slice(0, slash);
    return {
      id: nodeId(path),
      path,
      name: path === "" ? rootName : path.slice(slash + 1),
      kind,
      parent: parentPath === null ? null : nodeId(parentPath),
      children: [],
      bytes: (lines ?? 0) * 40,
      lines,
      fileCount: kind === "file" ? 1 : 0,
    };
  };
  nodes[nodeId("")] = mk("", "dir");
  const ensure = (dir: string) => {
    const parts = dir.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const p = parts.slice(0, i).join("/");
      if (!nodes[nodeId(p)]) nodes[nodeId(p)] = mk(p, "dir");
    }
  };
  for (const [p, l] of files) {
    const slash = p.lastIndexOf("/");
    if (slash > 0) ensure(p.slice(0, slash));
    nodes[nodeId(p)] = mk(p, "file", l);
  }
  const kids = new Map<string, Array<[string, string]>>();
  for (const n of Object.values(nodes)) if (n.parent) (kids.get(n.parent) ?? kids.set(n.parent, []).get(n.parent)!).push([n.name, n.id]);
  for (const [pid, list] of kids) nodes[pid].children = list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map((x) => x[1]);
  return {
    root: "/" + rootName,
    head: { branch: "main", sha: "0".repeat(40) },
    nodes,
    rootId: nodeId(""),
    scannedAt: "2024-01-01T00:00:00Z",
  };
}

/** ~2k files over 6 language "countries", shaped like the `medium` fixture. */
export function syntheticMedium(): Array<[string, number]> {
  const rnd = mulberry32(20240101);
  const ri = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const words = "auth api core util models views storage net cache render parser cli config events metrics search queue jobs users billing".split(" ");
  const out: Array<[string, number]> = [];
  const langs: Array<[string, string, number]> = [
    ["web/src", "ts", 9],
    ["engine", "rs", 7],
    ["ml", "py", 7],
    ["gateway", "go", 6],
    ["android/src/main/java/dev/world", "java", 6],
    ["firmware", "c", 5],
  ];
  for (const [top, ext, mods] of langs) {
    for (let m = 0; m < mods; m++) {
      const mod = words[ri(0, words.length - 1)] + m;
      const subs = ri(0, 3);
      for (let s = 0; s <= subs; s++) {
        const dir = s === 0 ? `${top}/${mod}` : `${top}/${mod}/${words[ri(0, words.length - 1)]}${s}`;
        const n = ri(5, 30);
        for (let f = 0; f < n; f++) out.push([`${dir}/file${f}.${ext}`, ri(4, 30) * ri(1, 12)]);
      }
    }
    out.push([`${top.split("/")[0]}/README.md`, ri(10, 60)]);
  }
  out.push(["README.md", 40], ["docs/architecture.md", 120], ["package.json", 20]);
  return out;
}
