/// <reference lib="webworker" />
/** Layout Web Worker: one LayoutEngine per world, computed lazily on request (§7.4). */
import { LayoutEngine } from "./engine";
import { parseSeeds, serializeSeeds } from "./stability";
import type { LayoutAlgo, LevelResult, LTree } from "./types";

export type WorkerIn =
  | { type: "init"; world: string; gen: number; tree: LTree; algo: LayoutAlgo; seedsJson: string | null; eagerDepth: number }
  | { type: "expand"; world: string; gen: number; ids: string[] }
  | { type: "ensure"; world: string; gen: number; ids: string[]; reqId: number }
  | { type: "setTree"; world: string; gen: number; tree: LTree }
  | { type: "seeds"; world: string; reqId: number }
  | { type: "rename"; world: string; to: string }
  | { type: "drop"; world: string };

export type WorkerOut =
  | { type: "levels"; world: string; gen: number; levels: LevelResult[]; reset: boolean; reqId?: number }
  | { type: "seeds"; world: string; reqId: number; json: string | null }
  | { type: "error"; world: string; message: string };

const engines = new Map<string, { engine: LayoutEngine; gen: number }>();

function post(msg: WorkerOut) {
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);
}

self.onmessage = (ev: MessageEvent<WorkerIn>) => {
  const m = ev.data;
  try {
    switch (m.type) {
      case "init": {
        const engine = new LayoutEngine(m.tree, { algo: m.algo, seeds: parseSeeds(m.seedsJson, m.algo) });
        engines.set(m.world, { engine, gen: m.gen });
        post({ type: "levels", world: m.world, gen: m.gen, levels: engine.layoutEager(m.eagerDepth), reset: true });
        break;
      }
      case "expand": {
        const e = engines.get(m.world);
        if (!e || e.gen !== m.gen) return;
        const out: LevelResult[] = [];
        for (const id of m.ids) {
          out.push(...e.engine.ensurePath(id));
          const was = e.engine.isLaidOut(id);
          const r = e.engine.layoutChildren(id);
          if (r && !was) out.push(r);
        }
        if (out.length) post({ type: "levels", world: m.world, gen: m.gen, levels: out, reset: false });
        break;
      }
      case "ensure": {
        const e = engines.get(m.world);
        if (!e) return;
        const out: LevelResult[] = [];
        for (const id of m.ids) out.push(...e.engine.ensurePath(id));
        // Also lay out the node's own children so flying "into" it shows something.
        for (const id of m.ids) {
          const was = e.engine.isLaidOut(id);
          const r = e.engine.tree.nodes[id] ? e.engine.layoutChildren(id) : null;
          if (r && !was) out.push(r);
        }
        post({ type: "levels", world: m.world, gen: e.gen, levels: out, reset: false, reqId: m.reqId });
        break;
      }
      case "setTree": {
        const e = engines.get(m.world);
        if (!e) return;
        e.gen = m.gen;
        post({ type: "levels", world: m.world, gen: m.gen, levels: e.engine.setTree(m.tree), reset: true });
        break;
      }
      case "seeds": {
        const e = engines.get(m.world);
        post({ type: "seeds", world: m.world, reqId: m.reqId, json: e ? serializeSeeds(e.engine.algo, e.engine.seeds) : null });
        break;
      }
      case "rename": {
        const e = engines.get(m.world);
        if (!e) return;
        engines.delete(m.world);
        engines.set(m.to, e);
        break;
      }
      case "drop":
        engines.delete(m.world);
        break;
    }
  } catch (err) {
    post({ type: "error", world: m.world, message: String((err as Error)?.stack ?? err) });
  }
};
