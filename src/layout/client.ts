/** Main-thread side of the layout worker: per-world geometry caches + morph bookkeeping. */
import { makeRootRegion } from "./engine";
import type { BuildingGeom, LayoutAlgo, LevelResult, LTree, RegionGeom } from "./types";
import type { WorkerIn, WorkerOut } from "./worker";

export interface WorldLayout {
  world: string;
  gen: number;
  algo: LayoutAlgo;
  tree: LTree;
  regions: Map<string, RegionGeom>;
  buildings: Map<string, BuildingGeom>;
  laidOut: Set<string>;
  pending: Set<string>;
  /** Geometry before the last reset, for morph animations. */
  prevRegions: Map<string, RegionGeom>;
  prevBuildings: Map<string, BuildingGeom>;
  /** performance.now() of the last reset (0 = never). */
  resetAt: number;
  /** Bumped on every change. */
  version: number;
}

type Listener = (world: string) => void;

export class LayoutClient {
  private worker: Worker;
  readonly worlds = new Map<string, WorldLayout>();
  private listeners = new Set<Listener>();
  private reqId = 0;
  private waiters = new Map<number, (v: unknown) => void>();
  private genCounter = 0;
  private renames = 0;

  constructor() {
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (ev: MessageEvent<WorkerOut>) => this.onMessage(ev.data);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit(world: string) {
    for (const l of this.listeners) l(world);
  }

  private send(m: WorkerIn) {
    this.worker.postMessage(m);
  }

  init(world: string, tree: LTree, algo: LayoutAlgo, seedsJson: string | null, eagerDepth: number) {
    const gen = ++this.genCounter;
    const prev = this.worlds.get(world);
    this.worlds.set(world, {
      world,
      gen,
      algo,
      tree,
      regions: new Map([[tree.rootId, makeRootRegion(tree.rootId, algo)]]),
      buildings: new Map(),
      laidOut: new Set(),
      pending: new Set(),
      prevRegions: prev?.regions ?? new Map(),
      prevBuildings: prev?.buildings ?? new Map(),
      resetAt: 0,
      version: (prev?.version ?? 0) + 1,
    });
    this.send({ type: "init", world, gen, tree, algo, seedsJson, eagerDepth });
  }

  /** New tree for an existing world: warm-started relayout + morph. */
  setTree(world: string, tree: LTree) {
    const w = this.worlds.get(world);
    if (!w) return;
    w.gen = ++this.genCounter;
    w.tree = tree;
    w.pending.clear();
    this.send({ type: "setTree", world, gen: w.gen, tree });
  }

  /** Request children layouts for regions (no-op for ones done or in flight). */
  expand(world: string, ids: string[]) {
    const w = this.worlds.get(world);
    if (!w) return;
    const todo = ids.filter((id) => !w.laidOut.has(id) && !w.pending.has(id) && w.tree.nodes[id]);
    if (!todo.length) return;
    todo.forEach((id) => w.pending.add(id));
    this.send({ type: "expand", world, gen: w.gen, ids: todo });
  }

  /** Lay out the ancestor chains of these nodes (for fly-to / highlights). */
  ensure(world: string, ids: string[]): Promise<void> {
    const w = this.worlds.get(world);
    if (!w) return Promise.resolve();
    const reqId = ++this.reqId;
    return new Promise((resolve) => {
      this.waiters.set(reqId, () => resolve());
      this.send({ type: "ensure", world, gen: w.gen, ids, reqId });
    });
  }

  seeds(world: string): Promise<string | null> {
    const reqId = ++this.reqId;
    return new Promise((resolve) => {
      this.waiters.set(reqId, (v) => resolve(v as string | null));
      this.send({ type: "seeds", world, reqId });
    });
  }

  drop(world: string) {
    this.worlds.delete(world);
    this.send({ type: "drop", world });
  }

  /** Give a world another id, keeping its layout (an island becoming the main one). */
  rename(from: string, to: string) {
    const w = this.worlds.get(from);
    if (!w || from === to) return;
    this.worlds.delete(from);
    // Versions tell renderers what changed: never let this one match the id's last owner.
    this.worlds.set(to, Object.assign(w, { world: to, version: w.version + 1000 * ++this.renames }));
    this.send({ type: "rename", world: from, to });
    this.emit(to);
  }

  private apply(w: WorldLayout, levels: LevelResult[]) {
    for (const l of levels) {
      w.laidOut.add(l.parentId);
      w.pending.delete(l.parentId);
      for (const r of l.regions) w.regions.set(r.id, r);
      for (const b of l.buildings) w.buildings.set(b.id, b);
    }
  }

  private onMessage(m: WorkerOut) {
    if (m.type === "error") {
      console.error(`layout worker (${m.world}):`, m.message);
      return;
    }
    if (m.type === "seeds") {
      this.waiters.get(m.reqId)?.(m.json);
      this.waiters.delete(m.reqId);
      return;
    }
    // By generation (unique), not by id: the world may have been renamed since it asked.
    const w = [...this.worlds.values()].find((x) => x.gen === m.gen);
    if (w) {
      if (m.reset) {
        w.prevRegions = w.regions;
        w.prevBuildings = w.buildings;
        w.regions = new Map([[w.tree.rootId, makeRootRegion(w.tree.rootId, w.algo)]]);
        w.buildings = new Map();
        w.laidOut = new Set();
        w.resetAt = performance.now();
      }
      this.apply(w, m.levels);
      w.version++;
      this.emit(w.world);
    }
    if (m.reqId != null) {
      this.waiters.get(m.reqId)?.(null);
      this.waiters.delete(m.reqId);
    }
  }
}

let client: LayoutClient | null = null;
export function layoutClient(): LayoutClient {
  if (!client) client = new LayoutClient();
  return client;
}

/** The root region of a world (if laid out). */
export function rootRegion(w: WorldLayout): RegionGeom | undefined {
  return w.regions.get(w.tree.rootId) ?? undefined;
}
