/**
 * Interiors: a file's classes and functions as rooms on its building's floor plan (pure).
 *
 * Rooms are laid out with an order-keeping squarified treemap inside the unit square
 * (-0.5…0.5 on both axes, the building's footprint before scale and rotation): room area
 * follows line count, and rooms keep source order (top-left first), so a file that grows a
 * little keeps its floor plan. A class's methods are rooms inside the class's room.
 */
import type { CodeSymbol, SymbolKind } from "../lib/types";
import type { DiffRow } from "../lib/diff";

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Room extends Rect {
  /** Stable within a file: the names on the way down, e.g. "Cart/add". */
  key: string;
  name: string;
  kind: SymbolKind;
  startLine: number;
  endLine: number;
  /** 0 = on the floor, 1 = inside a room, … */
  depth: number;
  parent: string | null;
}

/** Room colors by kind (soft, so labels stay readable on top). */
export const ROOM_COLORS: Record<SymbolKind, string> = {
  class: "#f0a46a",
  struct: "#f0a46a",
  impl: "#f2b98a",
  interface: "#8cc0ea",
  enum: "#a6d189",
  type: "#b8a4ea",
  module: "#d9c4a6",
  function: "#f4cd62",
  method: "#f8e3a3",
  constant: "#86d0bf",
};

export const KIND_LABELS: Record<SymbolKind, string> = {
  class: "class",
  struct: "struct",
  impl: "impl",
  interface: "interface",
  enum: "enum",
  type: "type",
  module: "module",
  function: "function",
  method: "method",
  constant: "constant",
};

/** Space between rooms, and around a room's own rooms, as a share of the room's shorter side. */
const GAP = 0.035;
/** A room with rooms inside keeps a strip at the top for its own sign. */
const HEADER = 0.24;
/** Rooms smaller than this (share of the floor's side) get no rooms of their own drawn. */
const MIN_PARENT = 0.12;
const MAX_DEPTH = 3;

function weight(s: CodeSymbol): number {
  return Math.max(2, s.endLine - s.startLine + 1);
}

/** Worst aspect ratio in a row of `areas` laid along a side of length `side`. */
function worst(areas: number[], side: number): number {
  const sum = areas.reduce((a, b) => a + b, 0);
  if (sum <= 0 || side <= 0) return Infinity;
  const thick = sum / side;
  let w = 1;
  for (const a of areas) {
    const len = a / thick;
    w = Math.max(w, len / thick, thick / len);
  }
  return w;
}

/** Split `rect` into one cell per weight, in order (squarified, but never reordered). */
export function treemap(weights: number[], rect: Rect): Rect[] {
  const out: Rect[] = [];
  const total = weights.reduce((a, b) => a + b, 0);
  if (!weights.length || total <= 0) return out;
  let r = { ...rect };
  let i = 0;
  let left = total;
  while (i < weights.length) {
    const w = r.x1 - r.x0;
    const h = r.z1 - r.z0;
    const scale = (w * h) / left;
    const side = Math.min(w, h);
    const row = [weights[i] * scale];
    let j = i + 1;
    while (j < weights.length) {
      const next = [...row, weights[j] * scale];
      if (worst(next, side) > worst(row, side)) break;
      row.push(weights[j] * scale);
      j++;
    }
    const sum = row.reduce((a, b) => a + b, 0);
    const last = j >= weights.length;
    if (w >= h) {
      // A column on the left, cells top to bottom.
      const thick = last ? w : sum / h;
      let z = r.z0;
      row.forEach((a, k) => {
        const len = k === row.length - 1 ? r.z1 - z : a / thick;
        out.push({ x0: r.x0, z0: z, x1: r.x0 + thick, z1: z + len });
        z += len;
      });
      r = { ...r, x0: r.x0 + thick };
    } else {
      // A row along the top, cells left to right.
      const thick = last ? h : sum / w;
      let x = r.x0;
      row.forEach((a, k) => {
        const len = k === row.length - 1 ? r.x1 - x : a / thick;
        out.push({ x0: x, z0: r.z0, x1: x + len, z1: r.z0 + thick });
        x += len;
      });
      r = { ...r, z0: r.z0 + thick };
    }
    left -= row.reduce((a, _b, k) => a + weights[i + k], 0);
    i = j;
  }
  return out;
}

function inset(r: Rect, gap: number): Rect {
  const g = Math.min(gap, (r.x1 - r.x0) / 4, (r.z1 - r.z0) / 4);
  return { x0: r.x0 + g, z0: r.z0 + g, x1: r.x1 - g, z1: r.z1 - g };
}

/** Keys for a list of sibling symbols: overloads share a name, so later ones are numbered. */
function siblingKeys(syms: CodeSymbol[], parent: string | null): string[] {
  const seen = new Map<string, number>();
  return syms.map((s) => {
    const n = seen.get(s.name) ?? 0;
    seen.set(s.name, n + 1);
    const own = n ? `${s.name}#${n + 1}` : s.name;
    return parent ? `${parent}/${own}` : own;
  });
}

/** A file's symbols as a flat outline (parents first), keyed like the rooms. */
export function flatOutline(symbols: CodeSymbol[], maxDepth = MAX_DEPTH): Array<{ key: string; symbol: CodeSymbol; depth: number }> {
  const out: Array<{ key: string; symbol: CodeSymbol; depth: number }> = [];
  const walk = (syms: CodeSymbol[], depth: number, parent: string | null) => {
    const keys = siblingKeys(syms, parent);
    syms.forEach((s, i) => {
      out.push({ key: keys[i], symbol: s, depth });
      if (depth + 1 < maxDepth) walk(s.children, depth + 1, keys[i]);
    });
  };
  walk(symbols, 0, null);
  return out;
}

/** Every room of a file, parents before their children. `floor`: the area to fill. */
export function layoutRooms(symbols: CodeSymbol[], floor: Rect = { x0: -0.5, z0: -0.5, x1: 0.5, z1: 0.5 }): Room[] {
  const out: Room[] = [];
  const side = Math.min(floor.x1 - floor.x0, floor.z1 - floor.z0);
  const place = (syms: CodeSymbol[], area: Rect, depth: number, parent: string | null) => {
    const cells = treemap(syms.map(weight), area);
    const keys = siblingKeys(syms, parent);
    syms.forEach((s, i) => {
      const cell = inset(cells[i], GAP * side * Math.pow(0.6, depth));
      const key = keys[i];
      out.push({ ...cell, key, name: s.name, kind: s.kind, startLine: s.startLine, endLine: s.endLine, depth, parent });
      const w = cell.x1 - cell.x0;
      const h = cell.z1 - cell.z0;
      if (!s.children.length || depth + 1 >= MAX_DEPTH || Math.min(w, h) < MIN_PARENT * side) return;
      const pad = Math.min(w, h) * GAP * 1.5;
      const inner = { x0: cell.x0 + pad, z0: cell.z0 + h * HEADER, x1: cell.x1 - pad, z1: cell.z1 - pad };
      if (inner.x1 > inner.x0 && inner.z1 > inner.z0) place(s.children, inner, depth + 1, key);
    });
  };
  place(symbols, floor, 0, null);
  return out;
}

/** Line ranges (in the new file) that a diff adds or changes; a deletion marks where it was. */
export function changedRanges(rows: DiffRow[]): [number, number][] {
  const lines: number[] = [];
  let lastNew = 0;
  for (const r of rows) {
    if (r.new !== undefined) lastNew = r.new;
    if (r.kind === "add" && r.new !== undefined) lines.push(r.new);
    else if (r.kind === "del") lines.push(Math.max(1, lastNew + 1));
    else if (r.kind === "hunk") {
      const m = /\+(\d+)/.exec(r.text);
      if (m) lastNew = Number(m[1]) - 1;
    }
  }
  lines.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const l of lines) {
    const last = out[out.length - 1];
    if (last && l <= last[1] + 1) last[1] = Math.max(last[1], l);
    else out.push([l, l]);
  }
  return out;
}

/** Keys of the rooms whose lines were changed (a room counts if any of its own rooms did). */
export function touchedRooms(rooms: Room[], ranges: [number, number][]): Set<string> {
  const out = new Set<string>();
  for (const r of rooms) {
    if (ranges.some(([a, b]) => a <= r.endLine && b >= r.startLine)) out.add(r.key);
  }
  return out;
}

/** The deepest room at a floor-plan point (unit-square coordinates). */
export function roomAt(rooms: Room[], x: number, z: number): Room | null {
  let best: Room | null = null;
  for (const r of rooms) {
    if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1 && (!best || r.depth > best.depth)) best = r;
  }
  return best;
}

/** Files that can have an interior (the languages the backend parses). */
export function hasInterior(path: string): boolean {
  return /\.(rs|ts|mts|cts|tsx|js|mjs|cjs|jsx|py|pyi|pyw|go|java|c|h|cc|cpp|cxx|c\+\+|hh|hpp|hxx|h\+\+|ipp|inl|cs|rb|rake|gemspec)$/i.test(path);
}

/** A building's footprint transform: unit-square point → world (x, z), and back. */
export interface Footprint {
  x: number;
  z: number;
  size: number;
  rot: number;
}

export function toWorld(f: Footprint, u: number, v: number): [number, number] {
  const c = Math.cos(f.rot);
  const s = Math.sin(f.rot);
  return [f.x + (u * c + v * s) * f.size, f.z + (-u * s + v * c) * f.size];
}

export function toLocal(f: Footprint, x: number, z: number): [number, number] {
  const c = Math.cos(f.rot);
  const s = Math.sin(f.rot);
  const dx = (x - f.x) / f.size;
  const dz = (z - f.z) / f.size;
  return [dx * c - dz * s, dx * s + dz * c];
}
