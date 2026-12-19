/** Notes pinned to files and folders: creating them, and grouping them into pins on the map. */
import type { Note } from "./types";
import { endpointFor, idOf, type RouteContext, type RouteEnd } from "../world/routes";

export function newNote(path: string, text: string, author: string | null, now = new Date()): Note {
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return { id, path, text: text.trim(), author: author ?? undefined, created: now.toISOString() };
}

/** The note's first line, for lists and pin tooltips. */
export function noteTitle(n: Note): string {
  const line = n.text.split("\n").find((l) => l.trim()) ?? "";
  return line.length > 80 ? line.slice(0, 79) + "…" : line;
}

/** Notes whose file or folder is no longer in the repo (deleted or renamed). */
export function orphans(notes: Note[], hasPath: (p: string) => boolean): Note[] {
  return notes.filter((n) => n.path !== "" && !hasPath(n.path));
}

/** Notes on exactly this path, and on things inside it (for folders). */
export function notesAt(notes: Note[], path: string, isDir: boolean): { here: Note[]; inside: Note[] } {
  const here = notes.filter((n) => n.path === path);
  const inside = isDir ? notes.filter((n) => n.path !== path && (path === "" || n.path.startsWith(path + "/"))) : [];
  return { here, inside };
}

export interface PinGroup<T extends { path: string } = Note> {
  /** Where the pin stands: the noted building/region, or the closed region that holds it. */
  end: RouteEnd;
  notes: T[];
  /** Every note is on the pinned place itself (not on something hidden inside it). */
  exact: boolean;
}

/**
 * One pin per visible place, collecting the notes on it and on anything not shown inside it.
 * Works for anything with a path (pull request pins too).
 */
export function pinGroups<T extends { path: string }>(notes: T[], ctx: RouteContext): PinGroup<T>[] {
  const groups = new Map<string, PinGroup<T>>();
  for (const n of notes) {
    const id = idOf(n.path);
    const end = endpointFor(ctx, id);
    if (!end) continue;
    const g = groups.get(end.id);
    if (g) {
      g.notes.push(n);
      g.exact &&= end.id === id;
    } else groups.set(end.id, { end, notes: [n], exact: end.id === id });
  }
  return [...groups.values()];
}
