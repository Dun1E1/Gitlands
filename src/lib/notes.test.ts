import { describe, expect, it } from "vitest";
import { idOf, type RouteContext } from "../world/routes";
import { newNote, noteTitle, notesAt, orphans, pinGroups } from "./notes";
import type { Note } from "./types";

const note = (path: string, text = "hi"): Note => ({ id: path + text, path, text, created: "2024-12-01T00:00:00Z" });

// (root) ─ web ─ src ─ {App.tsx, api/client.ts}
const dirs = ["", "web", "web/src", "web/src/api"];
const files = ["web/src/App.tsx", "web/src/api/client.ts"];
const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
function ctx(drawn: Record<string, boolean>, towns: string[]): RouteContext {
  const nodes: RouteContext["nodes"] = {};
  for (const p of [...dirs, ...files]) nodes[idOf(p)] = { parent: p === "" ? null : idOf(parentOf(p)) };
  return {
    nodes,
    regions: new Map(dirs.map((p, i) => [idOf(p), { centroid: [i, i], depth: i }])),
    buildings: new Map(files.map((p, i) => [idOf(p), { x: 10 + i, y: 0, height: 1, region: idOf(parentOf(p)) }])),
    drawn: new Map(Object.entries(drawn).map(([p, open]) => [idOf(p), { open }])),
    buildingRegions: new Set(towns.map(idOf)),
  };
}

describe("notes", () => {
  it("makes notes with an id, trimmed text, author and time", () => {
    const n = newNote("a.ts", "  Remember this  \n", "Ana", new Date("2024-12-01T10:00:00Z"));
    expect(n).toMatchObject({ path: "a.ts", text: "Remember this", author: "Ana", created: "2024-12-01T10:00:00.000Z" });
    expect(n.id).toBeTruthy();
    expect(newNote("a.ts", "x", null).author).toBeUndefined();
  });

  it("titles a note by its first line", () => {
    expect(noteTitle(note("a", "\n  \nFirst line\nsecond"))).toBe("First line");
    expect(noteTitle(note("a", "x".repeat(100)))).toHaveLength(80);
  });

  it("finds notes here, inside a folder, and on missing paths", () => {
    const all = [note("web"), note("web/src/App.tsx"), note("web/src/api/client.ts"), note("gone.ts"), note("")];
    expect(notesAt(all, "web", true).here.map((n) => n.path)).toEqual(["web"]);
    expect(notesAt(all, "web", true).inside.map((n) => n.path)).toEqual(["web/src/App.tsx", "web/src/api/client.ts"]);
    expect(notesAt(all, "web/src/App.tsx", false).inside).toEqual([]);
    expect(notesAt(all, "", true).inside).toHaveLength(4);
    expect(orphans(all, (p) => [...dirs, ...files].includes(p)).map((n) => n.path)).toEqual(["gone.ts"]);
  });

  it("pins notes on what's visible, merging the ones hidden inside a region", () => {
    const all = [note("web/src/App.tsx"), note("web/src/api/client.ts", "a"), note("web/src/api/client.ts", "b"), note("web/src/api")];
    // Zoomed out: everything collapses into the closed "web" region.
    const far = pinGroups(all, ctx({ "": true, web: false }, []));
    expect(far.map((g) => [g.end.id, g.notes.length, g.exact])).toEqual([[idOf("web"), 4, false]]);
    // Closer: App.tsx has its own building pin; api/ is a closed region with three notes.
    const near = pinGroups(all, ctx({ "": true, web: true, "web/src": true, "web/src/api": false }, ["web/src"]));
    expect(near.map((g) => [g.end.id, g.notes.length, g.exact])).toEqual([
      [idOf("web/src/App.tsx"), 1, true],
      [idOf("web/src/api"), 3, false],
    ]);
  });
});
