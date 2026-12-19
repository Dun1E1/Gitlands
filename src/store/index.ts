/** App state (zustand). Geometry lives in the layout client; camera pose in the rig. */
import { create } from "zustand";
import { commonDir, PULLS_REFRESH_MS } from "../lib/pulls";
import { inEditorHost, onHostMessage, postToHost, repoRelative } from "../lib/host";
import { isMarkdown } from "../lib/markdown";
import { HISTORY, INTERIOR, LOD, WATCH, WORLD } from "../config";
import { layoutClient } from "../layout/client";
import { buildLayoutTree } from "../layout/weights";
import { getBackend, type Backend } from "../lib/backend";
import { remoteName, sameRepoPath } from "../lib/remote";
export { remoteName, sameRepoPath };
import { parseDiff } from "../lib/diff";
import { nodeId } from "../lib/hash";
import { newNote } from "../lib/notes";
import { autoTour, parseTourFile, type Tour } from "../lib/tours";
import type {
  PullRequests,
  FileSymbols,
  CommitInfo,
  CompareResult,
  DepGraph,
  FileDetails,
  FileStatus,
  HistorySummary,
  MapNode,
  Note,
  RefInfo,
  RemoteRepo,
  RepoEvent,
  RepoSnapshot,
  ScanOptions,
  StatusEntry,
  Worktree,
} from "../lib/types";
import { frameRadius, rig } from "../world/rig";
import { topHeight } from "../world/lod";
import { changedRanges, hasInterior } from "../world/rooms";
import { loadSettings, prefersReducedMotion, saveSettings, type Settings } from "./settings";

export type CompareMark = "added" | "removed" | "modified" | "renamed";

export interface WorldInfo {
  id: string;
  root: string;
  label: string;
  kind: "main" | "worktree";
  branch: string | null;
  /** World-space offset of this island (x, z). */
  offset: [number, number];
  snapshot: RepoSnapshot;
  /** Per-node markers: compare results, or differences from the main worktree. */
  marks?: Map<string, CompareMark>;
}

export interface Sel {
  world: string;
  id: string;
}

export type Panel = "none" | "changes" | "commits" | "settings" | "legend" | "notes" | "pulls";

export interface AppState {
  backend: Backend | null;
  error: string | null;
  loading: string | null;
  root: string | null;
  /** Parent repos when we've entered submodules (for "back"). */
  repoStack: string[];
  live: RepoSnapshot | null;
  worlds: WorldInfo[];
  statuses: Map<string, FileStatus>;
  statusVersion: number;
  /** Changed files with what's staged and what isn't (from the last status refresh). */
  changes: StatusEntry[];
  history: HistorySummary | null;
  timeline: CommitInfo[];
  /** Index into `timeline` while time travelling; null = live working tree. */
  timeIndex: number | null;
  refs: RefInfo[];
  compare: { base: string; head: string; result: CompareResult } | null;
  worktrees: Worktree[];
  archipelago: boolean;
  selection: Sel | null;
  hover: Sel | null;
  pin: Sel | null;
  highlight: { sha: string; summary: string; ids: string[] } | null;
  panel: Panel;
  searchOpen: boolean;
  settings: Settings;
  /** Bumped when any world's layout changes. */
  layoutTick: number;
  fileDetails: Record<string, FileDetails | "loading" | "error">;
  /** Repositories downloaded earlier (most recent first). */
  remotes: RemoteRepo[];
  /** A download in progress: what's being fetched, and git's progress. */
  cloning: { name: string; phase: string | null; percent: number | null } | null;
  remoteOpen: boolean;
  /** The working tree's import graph ("trade routes"), loaded when something shows it. */
  deps: DepGraph | null;
  /** Tours to choose from (hand-written ones first), and problems reading `.gitlands.yml`. */
  tours: Tour[];
  tourWarnings: string[];
  toursOpen: boolean;
  /** The tour being taken and its current stop. */
  tour: { tour: Tour; index: number } | null;
  /** The read-only file viewer: which file, and code or diff. */
  viewer: { path: string; tab: "code" | "diff" | "preview"; staged: boolean; lines?: [number, number] } | null;
  /** Notes pinned to files and folders, and whether they're kept in the repo (shared). */
  notes: Note[];
  /** Open GitHub pull requests (see lib/pulls.ts), refreshed every couple of minutes. */
  pulls: { data: PullRequests | null; loading: boolean; error: string | null; at: number };
  /** The PR shown on the map (its files pinned, the camera on them). */
  pullFocus: number | null;
  /** A GitHub sign-in from VS Code, or pasted in Settings (desktop); null: $GITHUB_TOKEN or `gh`. */
  github: { token: string | null; account: string | null; source: "editor" | "settings" | null };
  notesShared: boolean;
  /** git's user.name, signed on new notes. */
  notesAuthor: string | null;
  /** The building we've gone inside ("interior"), if any. */
  interior: (Sel & { path: string }) | null;
  /** File outlines (rooms), by `symbolsKey`. */
  symbols: Record<string, FileSymbols | "loading" | "error">;
  /** Changed line ranges of working-tree files, for marking rooms with edits. */
  roomChanges: Record<string, [number, number][]>;
  /** A room picked in the outline or hovered on the map: lit up on the floor plan. */
  roomFocus: { path: string; key: string } | null;

  init(): Promise<void>;
  openRepo(path: string, opts?: { push?: boolean }): Promise<void>;
  pickAndOpen(): Promise<void>;
  /** Open a repository by its address (https, ssh or owner/repo), downloading it first. */
  openRemote(url: string): Promise<void>;
  cancelClone(): void;
  loadRemotes(): Promise<void>;
  removeRemote(path: string): Promise<void>;
  setRemoteOpen(open: boolean): void;
  /** Load (or refresh, after file changes) the import graph if routes or the side panel need it. */
  ensureDeps(force?: boolean): Promise<void>;
  /** Show the tour menu (reading `.gitlands.yml` and picking the automatic tour afresh). */
  setToursOpen(open: boolean): Promise<void>;
  startTour(id: string): void;
  /** Go to stop `index` of the current tour (the bus drives there). */
  tourGo(index: number): void;
  endTour(): void;
  /** Stage files or folders (`git add -A`), then refresh the map. */
  stagePaths(paths: string[]): Promise<void>;
  /** Unstage files or folders, keeping the edits. */
  unstagePaths(paths: string[]): Promise<void>;
  openViewer(path: string, opts?: { tab?: "code" | "diff" | "preview"; staged?: boolean; lines?: [number, number] }): void;
  closeViewer(): void;
  loadNotes(): Promise<void>;
  loadPulls(opts?: { force?: boolean }): Promise<void>;
  /** Show a PR on the map (null: stop). Loads its files if needed and flies to them. */
  focusPull(n: number | null): Promise<void>;
  /** Use a pasted GitHub token (desktop; null forgets it). */
  setGithubToken(token: string | null): void;
  /** Sign in through the editor (VS Code). */
  githubSignIn(): void;
  addNote(path: string, text: string): Promise<void>;
  updateNote(id: string, text: string): Promise<void>;
  deleteNote(id: string): Promise<void>;
  /** Keep notes in the repo (`.gitlands/notes.json`, to commit) or only on this computer. */
  setNotesShared(shared: boolean): Promise<void>;
  /** Read a file's rooms (at the commit on screen), and which of them have edits. */
  loadSymbols(path: string): Promise<void>;
  /** Go inside a file's building: the roof comes off and the camera moves in close. */
  enterInterior(s: Sel): Promise<void>;
  exitInterior(): void;
  setRoomFocus(f: { path: string; key: string } | null): void;
  back(): Promise<void>;
  rescan(): Promise<void>;
  refreshStatus(): Promise<void>;
  loadHistory(): Promise<void>;
  setTimeIndex(i: number | null): Promise<void>;
  startCompare(base: string, head: string): Promise<void>;
  stopCompare(): void;
  setArchipelago(on: boolean): Promise<void>;
  select(s: Sel | null): void;
  setHover(s: Sel | null): void;
  flyTo(s: Sel, opts?: { pin?: boolean; select?: boolean }): Promise<void>;
  flyHome(): void;
  highlightCommit(c: CommitInfo | null): Promise<void>;
  loadFileDetails(path: string): Promise<void>;
  setPanel(p: Panel): void;
  setSearchOpen(open: boolean): void;
  updateSettings(patch: Partial<Settings>): void;
  openInEditor(path: string, line?: number): Promise<void>;
  reveal(path: string): Promise<void>;
  /** Fly to the file being edited in the host editor (an absolute path; ignored if outside). */
  followFile(file: string): Promise<void>;
}

const snapshotCache = new Map<string, RepoSnapshot>();
let unlistenHost: (() => void) | null = null;
let pullsSeq = 0;
let pullsTimer: ReturnType<typeof setInterval> | null = null;

const GITHUB_TOKEN_KEY = "gitlands.github.token";
function loadGithubToken(): string | null {
  try {
    return (typeof localStorage !== "undefined" && localStorage.getItem(GITHUB_TOKEN_KEY)) || null;
  } catch {
    return null;
  }
}
function saveGithubToken(t: string | null) {
  try {
    if (t) localStorage.setItem(GITHUB_TOKEN_KEY, t);
    else localStorage.removeItem(GITHUB_TOKEN_KEY);
  } catch {
    /* private mode */
  }
}

let statusTimer: ReturnType<typeof setTimeout> | null = null;
let rescanTimer: ReturnType<typeof setTimeout> | null = null;
let seedsTimer: ReturnType<typeof setTimeout> | null = null;
let unlisten: (() => void) | null = null;
let depsTimer: ReturnType<typeof setTimeout> | null = null;
/** The graph is out of date (files changed since it was read). */
let depsStale = false;
let depsLoading: string | null = null;
/** A notes save is in flight: don't let a reload overwrite it with the older file. */
let notesSaving = false;

function scanOptions(s: Settings): ScanOptions {
  return { excludedDirs: s.excludedDirs, showExcludedAsFog: s.showFog };
}

/** Add ghost nodes (compare "removed") into a snapshot copy. */
function withGhosts(snap: RepoSnapshot, paths: string[]): RepoSnapshot {
  const nodes = { ...snap.nodes };
  const touch = (id: string) => (nodes[id] = { ...nodes[id], children: [...nodes[id].children] });
  for (const path of paths) {
    const parts = path.split("/");
    let parentId = snap.rootId;
    for (let i = 1; i <= parts.length; i++) {
      const p = parts.slice(0, i).join("/");
      const id = nodeId(p);
      const isFile = i === parts.length;
      if (!nodes[id]) {
        const n: MapNode = {
          id,
          path: p,
          name: parts[i - 1],
          kind: isFile ? "file" : "dir",
          parent: parentId,
          children: [],
          bytes: 0,
          lines: isFile ? 1 : undefined,
          fileCount: isFile ? 1 : 0,
          status: isFile ? "deleted" : undefined,
        };
        nodes[id] = n;
        touch(parentId);
        nodes[parentId].children.push(id);
        nodes[parentId].children.sort((a, b) => (nodes[a].name < nodes[b].name ? -1 : 1));
      }
      parentId = id;
    }
  }
  return { ...snap, nodes };
}

export const useApp = create<AppState>((set, get) => {
  const mainWorld = () => get().worlds.find((w) => w.kind === "main");

  const scheduleSeedSave = () => {
    if (seedsTimer) clearTimeout(seedsTimer);
    seedsTimer = setTimeout(async () => {
      const { root, backend, timeIndex, compare } = get();
      if (!root || !backend || timeIndex !== null || compare) return;
      const json = await layoutClient().seeds("main");
      if (json) backend.saveLayoutCache(root, json).catch(() => {});
    }, 3000);
  };

  layoutClient().subscribe(() => {
    set((s) => ({ layoutTick: s.layoutTick + 1 }));
    scheduleSeedSave();
  });

  /** Replace the main world's displayed snapshot (live / commit / compare) with a morph. */
  const showSnapshot = (snap: RepoSnapshot, marks?: Map<string, CompareMark>) => {
    set((s) => ({
      worlds: s.worlds.map((w) => (w.kind === "main" ? { ...w, snapshot: snap, marks, branch: snap.head.branch } : w)),
    }));
    layoutClient().setTree("main", buildLayoutTree(snap));
  };

  const handleEvent = (e: RepoEvent) => {
    if (e.type === "cloneProgress") {
      const c = get().cloning;
      if (c) set({ cloning: { ...c, phase: e.phase, percent: e.percent } });
      return;
    }
    const { root } = get();
    if (!root || e.root.toLowerCase() !== root.toLowerCase()) return;
    if (e.type === "fsChanged" || e.type === "statusChanged") {
      if (statusTimer) clearTimeout(statusTimer);
      statusTimer = setTimeout(() => void get().refreshStatus(), WATCH.refreshDebounceMs);
      if (e.type === "fsChanged") {
        // Sizes / line counts: refresh the geometry once things settle.
        if (rescanTimer) clearTimeout(rescanTimer);
        rescanTimer = setTimeout(() => void get().rescan(), 1500);
      }
    } else if (e.type === "headChanged") {
      void get().rescan();
      void get().loadHistory();
      const b = get().backend;
      if (b) b.getTimeline(root, HISTORY.timelineMax).then((timeline) => set({ timeline })).catch(() => {});
    }
  };

  /** Show the change right away, then write it; on failure, say so and re-read what's saved. */
  const saveNotes = async (notes: Note[], shared: boolean) => {
    const { backend, root } = get();
    if (!backend || !root) return;
    set({ notes, notesShared: shared });
    notesSaving = true;
    try {
      await backend.saveNotes(root, notes, shared);
    } catch (e) {
      set({ error: `Couldn't save the notes: ${String(e).replace(/^Error: /, "")}` });
      notesSaving = false;
      await get().loadNotes();
    } finally {
      notesSaving = false;
    }
  };

  return {
    backend: null,
    error: null,
    loading: null,
    root: null,
    repoStack: [],
    live: null,
    worlds: [],
    statuses: new Map(),
    statusVersion: 0,
    changes: [],
    history: null,
    timeline: [],
    timeIndex: null,
    refs: [],
    compare: null,
    worktrees: [],
    archipelago: false,
    selection: null,
    hover: null,
    pin: null,
    highlight: null,
    panel: "none",
    searchOpen: false,
    settings: loadSettings(),
    layoutTick: 0,
    fileDetails: {},
    remotes: [],
    cloning: null,
    remoteOpen: false,
    deps: null,
    tours: [],
    tourWarnings: [],
    toursOpen: false,
    tour: null,
    viewer: null,
    notes: [],
    pulls: { data: null, loading: false, error: null, at: 0 },
    pullFocus: null,
    github: { token: loadGithubToken(), account: null, source: loadGithubToken() ? "settings" : null },
    notesShared: false,
    notesAuthor: null,
    interior: null,
    symbols: {},
    roomChanges: {},
    roomFocus: null,

    async init() {
      const backend = await getBackend();
      set({ backend });
      rig.reducedMotion = prefersReducedMotion(get().settings);
      rig.setFlat(get().settings.flat);
      unlisten?.();
      unlisten = backend.onEvent(handleEvent);
      // Pull requests: refreshed while the window is in view, and when it comes back into view.
      if (pullsTimer) clearInterval(pullsTimer);
      pullsTimer = setInterval(() => document.visibilityState === "visible" && void get().loadPulls(), PULLS_REFRESH_MS);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && Date.now() - get().pulls.at > PULLS_REFRESH_MS) void get().loadPulls();
      });
      if (inEditorHost()) {
        unlistenHost?.();
        unlistenHost = onHostMessage((m) => {
          if (m.type === "focus") void get().followFile(m.file);
          else if (m.type === "github") {
            const was = get().github.token;
            set({ github: { token: m.token, account: m.account, source: m.token ? "editor" : null } });
            if (m.token !== was) void get().loadPulls({ force: true });
          }
        });
      }
      void get().loadRemotes();
      try {
        const launch = await backend.getLaunchArgs();
        if (launch.path) await get().openRepo(launch.path);
      } catch (e) {
        set({ error: String(e) });
      }
      // The host replies with the active file. followFile needs the repository snapshot.
      if (inEditorHost()) postToHost({ type: "ready" });
    },

    async openRepo(path, opts = {}) {
      const { backend, settings, root: prevRoot } = get();
      if (!backend) return;
      set({ loading: `Mapping ${get().remotes.find((r) => sameRepoPath(r.path, path))?.name ?? path}…`, error: null });
      try {
        const snap = await backend.openRepo(path, scanOptions(settings));
        if (prevRoot && prevRoot !== snap.root) backend.unwatchRepo(prevRoot).catch(() => {});
        const statuses = new Map<string, FileStatus>();
        for (const n of Object.values(snap.nodes)) if (n.status && n.status !== "clean") statuses.set(n.id, n.status);
        snapshotCache.clear();
        set((s) => ({
          root: snap.root,
          repoStack: opts.push && prevRoot ? [...s.repoStack, prevRoot] : s.repoStack,
          live: snap,
          worlds: [{ id: "main", root: snap.root, label: snap.nodes[snap.rootId].name, kind: "main", branch: snap.head.branch, offset: [0, 0], snapshot: snap }],
          statuses,
          statusVersion: s.statusVersion + 1,
          history: null,
          timeline: [],
          timeIndex: null,
          compare: null,
          archipelago: false,
          worktrees: [],
          selection: null,
          pin: null,
          highlight: null,
          fileDetails: {},
          deps: null,
          tours: [],
          tourWarnings: [],
          toursOpen: false,
          tour: null,
          viewer: null,
          changes: [],
          notes: [],
          notesShared: false,
          interior: null,
          symbols: {},
          roomChanges: {},
          roomFocus: null,
          loading: null,
        }));
        depsStale = false;
        void get().ensureDeps();
        // What's staged vs not (the snapshot only carries one status per file).
        void get().refreshStatus();
        void get().loadNotes();
        set({ pulls: { data: null, loading: false, error: null, at: 0 }, pullFocus: null });
        void get().loadPulls();
        for (const w of [...layoutClient().worlds.keys()]) if (w !== "main") layoutClient().drop(w);
        const seeds = await backend.loadLayoutCache(snap.root).catch(() => null);
        layoutClient().init("main", buildLayoutTree(snap), settings.algo, seeds, LOD.eagerDepth);
        rig.bounds = { minX: -WORLD.islandSpacing * 0.6, maxX: WORLD.islandSpacing * 0.6, minZ: -WORLD.islandSpacing * 0.6, maxZ: WORLD.islandSpacing * 0.6 };
        rig.flyTo(0, 0, 560, { instant: true });
        backend.watchRepo(snap.root).catch((e) => console.warn("watch failed", e));
        void get().loadHistory();
        backend.getTimeline(snap.root, HISTORY.timelineMax).then((timeline) => set({ timeline })).catch(() => {});
        backend.listRefs(snap.root).then((refs) => set({ refs })).catch(() => {});
        backend.listWorktrees(snap.root).then((worktrees) => set({ worktrees })).catch(() => {});
        document.title = `${snap.nodes[snap.rootId].name} — Gitlands`;
      } catch (e) {
        set({ loading: null, error: String(e) });
      }
    },

    async pickAndOpen() {
      const b = get().backend;
      const p = await b?.pickFolder();
      if (p) await get().openRepo(p);
    },

    async openRemote(url) {
      const { backend, cloning } = get();
      if (!backend || cloning || !url.trim()) return;
      const name = remoteName(url);
      set({ cloning: { name, phase: null, percent: null }, error: null, remoteOpen: false });
      let path: string;
      try {
        path = await backend.cloneRemote(url.trim());
      } catch (e) {
        const msg = String(e).replace(/^Error: /, "");
        set({ cloning: null, error: msg === "Cancelled." ? null : msg });
        return;
      }
      set({ cloning: null });
      void get().loadRemotes();
      await get().openRepo(path);
    },

    cancelClone() {
      void get().backend?.cancelClone();
    },

    async loadRemotes() {
      const b = get().backend;
      if (!b) return;
      try {
        set({ remotes: await b.listRemotes() });
      } catch {
        /* older backend or no cache dir: nothing to list */
      }
    },

    async removeRemote(path) {
      const { backend, root } = get();
      if (!backend) return;
      if (root && sameRepoPath(root, path)) {
        set({ error: "Close this repository (open another one) before deleting its download." });
        return;
      }
      try {
        await backend.removeRemote(path);
      } catch (e) {
        set({ error: String(e) });
      }
      void get().loadRemotes();
    },

    setRemoteOpen(open) {
      set({ remoteOpen: open });
      if (open) void get().loadRemotes();
    },

    async ensureDeps(force = false) {
      const { backend, root, settings, selection, deps } = get();
      if (!backend || !root || (!force && !settings.routes && !selection)) return;
      if ((deps && !depsStale) || depsLoading === root) return;
      depsLoading = root;
      depsStale = false;
      try {
        const graph = await backend.getDependencies(root, scanOptions(settings));
        if (get().root === root) set({ deps: graph });
      } catch (e) {
        console.warn("dependencies failed", e);
      } finally {
        if (depsLoading === root) depsLoading = null;
      }
    },

    async setToursOpen(open) {
      set({ toursOpen: open });
      const { backend, root } = get();
      if (!open || !backend || !root) return;
      // The automatic tour uses the import graph; the history may still be loading (it's optional).
      const read = backend.readTourFile(root).then(
        (text) => ({ text, error: null }),
        (e) => ({ text: null, error: String(e) }),
      );
      const [file] = await Promise.all([read, get().ensureDeps(true)]);
      const live = get().live;
      if (get().root !== root || !live) return;
      let fileTours: Tour[] = [];
      let warnings: string[] = [];
      if (file.error) warnings = [`Couldn't read .gitlands.yml: ${file.error}`];
      else if (file.text) ({ tours: fileTours, warnings } = parseTourFile(file.text, live));
      const auto = autoTour({ snap: live, deps: get().deps, history: get().history });
      set({ tours: [...fileTours, auto], tourWarnings: warnings });
    },

    startTour(id) {
      const tour = get().tours.find((t) => t.id === id);
      if (!tour) return;
      // Tours visit the live working tree.
      if (get().timeIndex !== null) void get().setTimeIndex(null);
      if (get().compare) get().stopCompare();
      set({ tour: { tour, index: 0 }, toursOpen: false, selection: null });
    },

    tourGo(index) {
      const t = get().tour;
      if (!t || index < 0 || index >= t.tour.stops.length) return;
      set({ tour: { ...t, index } });
    },

    endTour() {
      set({ tour: null });
    },

    async stagePaths(paths) {
      const { backend, root } = get();
      if (!backend || !root || !paths.length) return;
      try {
        await backend.stagePaths(root, paths);
      } catch (e) {
        set({ error: `Couldn't stage: ${String(e).replace(/^Error: /, "")}` });
      }
      await get().refreshStatus();
    },

    async unstagePaths(paths) {
      const { backend, root } = get();
      if (!backend || !root || !paths.length) return;
      try {
        await backend.unstagePaths(root, paths);
      } catch (e) {
        set({ error: `Couldn't unstage: ${String(e).replace(/^Error: /, "")}` });
      }
      await get().refreshStatus();
    },

    openViewer(path, opts = {}) {
      const entry = get().changes.find((c) => c.path === path);
      // A diff of a file with only staged changes shows the staged ones.
      const staged = opts.staged ?? (!!entry && entry.staged && !entry.unstaged);
      // Markdown opens rendered, unless asked for its code (or lines of it).
      const tab = opts.tab ?? (isMarkdown(path) && !opts.lines ? "preview" : "code");
      // In VS Code, changes open in its own diff editor (unless the map shows a past commit).
      const root = get().root;
      if (tab === "diff" && entry && root && inEditorHost() && currentRev(get()) === undefined) {
        postToHost({ type: "diff", root, path, staged, status: entry.status });
        if (get().viewer) set({ viewer: null });
        return;
      }
      set({ viewer: { path, tab, staged, lines: opts.lines } });
    },

    closeViewer() {
      set({ viewer: null });
    },

    async loadNotes() {
      const { backend, root } = get();
      if (!backend || !root || notesSaving) return;
      try {
        const f = await backend.loadNotes(root);
        if (get().root === root && !notesSaving) set({ notes: f.notes, notesShared: f.shared, notesAuthor: f.author });
      } catch (e) {
        set({ error: `Couldn't read the notes: ${String(e).replace(/^Error: /, "")}` });
      }
    },

    async addNote(path, text) {
      if (!text.trim()) return;
      await saveNotes([...get().notes, newNote(path, text, get().notesAuthor)], get().notesShared);
    },

    async updateNote(id, text) {
      if (!text.trim()) return get().deleteNote(id);
      const now = new Date().toISOString();
      await saveNotes(
        get().notes.map((n) => (n.id === id ? { ...n, text: text.trim(), updated: now } : n)),
        get().notesShared,
      );
    },

    async deleteNote(id) {
      await saveNotes(
        get().notes.filter((n) => n.id !== id),
        get().notesShared,
      );
    },

    async setNotesShared(shared) {
      await saveNotes(get().notes, shared);
    },

    async back() {
      const stack = get().repoStack;
      if (!stack.length) return;
      const prev = stack[stack.length - 1];
      set({ repoStack: stack.slice(0, -1) });
      await get().openRepo(prev, { push: false });
    },

    async rescan() {
      const { backend, root, settings, timeIndex, compare } = get();
      if (!backend || !root) return;
      try {
        const snap = await backend.openRepo(root, scanOptions(settings));
        const statuses = new Map<string, FileStatus>();
        for (const n of Object.values(snap.nodes)) if (n.status && n.status !== "clean") statuses.set(n.id, n.status);
        set((s) => ({ live: snap, statuses, statusVersion: s.statusVersion + 1, symbols: dropLive(s.symbols), roomChanges: {} }));
        if (timeIndex === null && !compare) showSnapshot(snap);
        // Shared notes may have come in with a pull.
        void get().loadNotes();
        // Imports may have changed too; re-read them once edits settle.
        depsStale = true;
        if (depsTimer) clearTimeout(depsTimer);
        depsTimer = setTimeout(() => void get().ensureDeps(), 2500);
      } catch (e) {
        console.warn("rescan failed", e);
      }
    },

    async refreshStatus() {
      const { backend, root, live } = get();
      if (!backend || !root || !live) return;
      try {
        const report = await backend.getStatus(root);
        const statuses = new Map<string, FileStatus>();
        let structural = false;
        for (const e of report.entries) {
          statuses.set(e.id, e.status);
          if (!live.nodes[e.id]) structural = true;
        }
        // A file that was untracked/deleted and now is gone/back also changes the tree.
        for (const [id, st] of get().statuses) if ((st === "untracked" || st === "deleted") && !statuses.has(id)) structural = true;
        set((s) => ({ statuses, statusVersion: s.statusVersion + 1, changes: report.entries, symbols: dropLive(s.symbols), roomChanges: {} }));
        if (structural) {
          if (rescanTimer) clearTimeout(rescanTimer);
          await get().rescan();
        }
      } catch (e) {
        console.warn("status failed", e);
      }
    },

    async loadHistory() {
      const { backend, root, settings } = get();
      if (!backend || !root) return;
      try {
        const history = await backend.getHistory(root, { sinceDays: settings.heatDays, maxCommits: HISTORY.maxCommits });
        if (get().root === root) set({ history });
      } catch {
        set({ history: null });
      }
    },

    async setTimeIndex(i) {
      const { backend, root, timeline, live } = get();
      if (!backend || !root || !live) return;
      if (i === null) {
        set({ timeIndex: null });
        showSnapshot(live);
        return;
      }
      set({ timeIndex: i, compare: null, tour: null });
      const sha = timeline[i]?.sha;
      if (!sha) return;
      let snap = snapshotCache.get(sha);
      if (!snap) {
        try {
          snap = await backend.snapshotAt(root, sha, scanOptions(get().settings));
          snapshotCache.set(sha, snap);
        } catch (e) {
          set({ error: String(e) });
          return;
        }
      }
      if (get().timeIndex === i) showSnapshot(snap);
    },

    async startCompare(base, head) {
      const { backend, root } = get();
      if (!backend || !root) return;
      set({ loading: `Comparing ${base}…${head}`, timeIndex: null });
      try {
        const [result, headSnap] = await Promise.all([backend.compareRefs(root, base, head), backend.snapshotAt(root, head, scanOptions(get().settings))]);
        const snap = withGhosts(headSnap, result.removed);
        const marks = new Map<string, CompareMark>();
        for (const p of result.added) marks.set(nodeId(p), "added");
        for (const p of result.removed) marks.set(nodeId(p), "removed");
        for (const p of result.modified) marks.set(nodeId(p), "modified");
        for (const r of result.renamed) marks.set(nodeId(r.to), "renamed");
        set({ compare: { base, head, result }, loading: null, tour: null });
        showSnapshot(snap, marks);
      } catch (e) {
        set({ loading: null, error: String(e) });
      }
    },

    stopCompare() {
      const live = get().live;
      set({ compare: null });
      if (live) showSnapshot(live);
    },

    async setArchipelago(on) {
      const { backend, root, worktrees, settings } = get();
      if (!backend || !root) return;
      for (const w of get().worlds) if (w.kind === "worktree") layoutClient().drop(w.id);
      if (!on) {
        set((s) => ({ archipelago: false, worlds: s.worlds.filter((w) => w.kind === "main") }));
        rig.bounds = { minX: -WORLD.islandSpacing * 0.6, maxX: WORLD.islandSpacing * 0.6, minZ: -WORLD.islandSpacing * 0.6, maxZ: WORLD.islandSpacing * 0.6 };
        return;
      }
      const main = mainWorld();
      const others = worktrees.filter((w) => !w.isMain && w.path.toLowerCase() !== root.toLowerCase());
      if (!main || !others.length) return;
      set({ loading: "Charting the archipelago…" });
      // The same seeds as the main island → identical base geography.
      const seeds = await layoutClient().seeds("main");
      const islands: WorldInfo[] = [];
      for (const [i, wt] of others.entries()) {
        try {
          const snap = await backend.openRepo(wt.path, scanOptions(settings));
          const diff = await backend.compareRefs(root, main.snapshot.head.sha || "HEAD", wt.head).catch(() => null);
          const marks = new Map<string, CompareMark>();
          for (const p of diff?.added ?? []) marks.set(nodeId(p), "added");
          for (const p of diff?.modified ?? []) marks.set(nodeId(p), "modified");
          for (const r of diff?.renamed ?? []) marks.set(nodeId(r.to), "renamed");
          for (const n of Object.values(snap.nodes)) if (n.status && n.status !== "clean" && !marks.has(n.id)) marks.set(n.id, "modified");
          const id = "wt:" + wt.path;
          islands.push({ id, root: snap.root, label: wt.branch ?? wt.head.slice(0, 7), kind: "worktree", branch: wt.branch, offset: [(i + 1) * WORLD.islandSpacing, 0], snapshot: snap, marks });
          layoutClient().init(id, buildLayoutTree(snap), settings.algo, seeds, LOD.eagerDepth);
        } catch (e) {
          console.warn("worktree failed", wt.path, e);
        }
      }
      const maxX = islands.length * WORLD.islandSpacing + WORLD.islandSpacing * 0.6;
      rig.bounds = { minX: -WORLD.islandSpacing * 0.6, maxX, minZ: -WORLD.islandSpacing * 0.6, maxZ: WORLD.islandSpacing * 0.6 };
      set((s) => ({ archipelago: true, loading: null, worlds: [...s.worlds.filter((w) => w.kind === "main"), ...islands] }));
      rig.flyTo((islands.length * WORLD.islandSpacing) / 2, 0, (islands.length + 1) * WORLD.islandSpacing * 0.5);
    },

    select(s) {
      const inside = get().interior;
      if (inside && (s?.id !== inside.id || s.world !== inside.world)) set({ interior: null, roomFocus: null });
      set({ selection: s });
      if (s) {
        const w = get().worlds.find((x) => x.id === s.world);
        const n = w?.snapshot.nodes[s.id];
        if (n && n.kind === "file") void get().loadFileDetails(n.path);
        void get().ensureDeps();
      }
    },

    setHover(s) {
      const h = get().hover;
      if (h?.id === s?.id && h?.world === s?.world) return;
      set({ hover: s });
    },

    async flyTo(s, opts = {}) {
      const w = get().worlds.find((x) => x.id === s.world);
      if (!w) return;
      await layoutClient().ensure(s.world, [s.id]);
      const wl = layoutClient().worlds.get(s.world);
      if (!wl) return;
      const [ox, oz] = w.offset;
      const region = wl.regions.get(s.id);
      const b = wl.buildings.get(s.id);
      if (region) {
        rig.flyTo(ox + region.centroid[0], oz + region.centroid[1], frameRadius(region));
      } else if (b) {
        rig.flyTo(ox + b.x, oz + b.y, Math.max(b.size * 5, 3));
      }
      if (opts.pin) set({ pin: s });
      if (opts.select !== false) get().select(s);
    },

    async loadSymbols(path) {
      const s = get();
      const { backend, root } = s;
      const rev = currentRev(s);
      const key = symbolsKey(rev, path);
      if (!backend || !root || s.symbols[key]) return;
      set((x) => ({ symbols: { ...x.symbols, [key]: "loading" } }));
      try {
        const f = await backend.getSymbols(root, path, rev);
        if (get().root === root) set((x) => ({ symbols: { ...x.symbols, [key]: f } }));
      } catch {
        if (get().root === root) set((x) => ({ symbols: { ...x.symbols, [key]: "error" } }));
      }
      const entry = rev ? undefined : get().changes.find((c) => c.path === path);
      if (!entry) return;
      try {
        const diffs = await Promise.all([entry.staged ? backend.getDiff(root, path, true) : null, entry.unstaged ? backend.getDiff(root, path, false) : null]);
        const ranges = diffs.flatMap((d) => (d?.text ? changedRanges(parseDiff(d.text).rows) : []));
        if (get().root === root) set((x) => ({ roomChanges: { ...x.roomChanges, [path]: ranges } }));
      } catch {
        // No marks; the rooms still show.
      }
    },

    async enterInterior(s) {
      const w = get().worlds.find((x) => x.id === s.world);
      const node = w?.snapshot.nodes[s.id];
      // Only files in a language we can read have rooms.
      if (!w || !node || node.kind !== "file" || !hasInterior(node.path)) return get().flyTo(s);
      get().select(s);
      set({ interior: { ...s, path: node.path }, roomFocus: null });
      void get().loadSymbols(node.path);
      await layoutClient().ensure(s.world, [s.id]);
      const wl = layoutClient().worlds.get(s.world);
      const b = wl?.buildings.get(s.id);
      const floor = topHeight(wl?.regions.get(b?.region ?? "")?.depth ?? 1);
      // Center the floor in the part of the map the side panel doesn't cover.
      const canvas = document.querySelector(".scene canvas")?.getBoundingClientRect();
      const panel = document.querySelector('[data-testid="side-panel"]')?.getBoundingClientRect();
      const shiftPx = canvas && panel ? Math.max(0, canvas.right - panel.left) / 2 : 0;
      if (b && get().interior?.id === s.id) rig.flyTo(w.offset[0] + b.x, w.offset[1] + b.y, b.size * INTERIOR.frame, { height: floor, shiftPx });
    },

    exitInterior() {
      const inside = get().interior;
      if (!inside) return;
      set({ interior: null, roomFocus: null });
      void get().flyTo(inside);
    },

    setRoomFocus(f) {
      const cur = get().roomFocus;
      if (cur?.key === f?.key && cur?.path === f?.path) return;
      set({ roomFocus: f });
    },

    flyHome() {
      rig.flyTo(0, 0, 560);
    },

    async highlightCommit(c) {
      if (!c) {
        set({ highlight: null });
        return;
      }
      const ids = c.files.map((p) => nodeId(p)).filter((id) => mainWorld()?.snapshot.nodes[id]);
      await layoutClient().ensure("main", ids);
      set({ highlight: { sha: c.sha, summary: c.summary, ids } });
    },

    async loadFileDetails(path) {
      const { backend, root, fileDetails } = get();
      if (!backend || !root || fileDetails[path] && fileDetails[path] !== "error") return;
      set((s) => ({ fileDetails: { ...s.fileDetails, [path]: "loading" } }));
      try {
        const d = await backend.getFileDetails(root, path);
        set((s) => ({ fileDetails: { ...s.fileDetails, [path]: d } }));
      } catch {
        set((s) => ({ fileDetails: { ...s.fileDetails, [path]: "error" } }));
      }
    },

    setPanel(p) {
      set((s) => ({ panel: s.panel === p ? "none" : p }));
      if (get().panel === "pulls") void get().loadPulls();
    },

    setSearchOpen(open) {
      set({ searchOpen: open });
    },

    updateSettings(patch) {
      const prev = get().settings;
      const settings = { ...prev, ...patch };
      saveSettings(settings);
      set({ settings });
      rig.reducedMotion = prefersReducedMotion(settings);
      if (patch.flat !== undefined) rig.setFlat(settings.flat);
      const relayout =
        prev.algo !== settings.algo || prev.showFog !== settings.showFog || prev.excludedDirs.join() !== settings.excludedDirs.join();
      if (relayout && get().root) void get().openRepo(get().root!, { push: false });
      if (prev.heatDays !== settings.heatDays) void get().loadHistory();
      if (settings.routes && !prev.routes) void get().ensureDeps();
      if (settings.pulls && !prev.pulls) void get().loadPulls({ force: true });
      if (!settings.pulls && prev.pulls) set({ pullFocus: null });
    },

    async openInEditor(path, line) {
      const { backend, root, settings } = get();
      if (!backend || !root) return;
      if (inEditorHost()) return postToHost({ type: "open", root, path, line });
      try {
        await backend.openInEditor(root, path, line, settings.editorCommand || undefined);
      } catch (e) {
        set({ error: `Couldn't open the editor: ${e}` });
      }
    },

    async followFile(file) {
      const { root, worlds, viewer, interior, timeIndex, compare } = get();
      // Leave the view alone while the user is busy with it.
      if (!root || viewer || interior || timeIndex !== null || compare) return;
      const path = repoRelative(root, file);
      const main = worlds.find((w) => w.kind === "main");
      const node = path && main ? Object.values(main.snapshot.nodes).find((n) => n.path === path) : undefined;
      if (node && get().selection?.id !== node.id) await get().flyTo({ world: "main", id: node.id });
    },

    async loadPulls(opts = {}) {
      const { backend, root, settings, panel, github } = get();
      if (!backend || !root) return;
      if (!settings.pulls && panel !== "pulls") return;
      if (!opts.force && Date.now() - get().pulls.at < 15_000) return;
      const seq = ++pullsSeq;
      set((s) => ({ pulls: { ...s.pulls, loading: true } }));
      try {
        const data = await backend.getPullRequests(root, github.token ?? undefined);
        if (seq !== pullsSeq || get().root !== root) return;
        // Keep files already fetched one PR at a time (signed out, the list comes without them).
        const old = new Map((get().pulls.data?.pulls ?? []).map((p) => [p.number, p]));
        for (const p of data.pulls) if (!p.files) p.files = old.get(p.number)?.files ?? null;
        set({ pulls: { data, loading: false, error: null, at: Date.now() } });
        const focus = get().pullFocus;
        if (focus !== null && !data.pulls.some((p) => p.number === focus)) set({ pullFocus: null });
      } catch (e) {
        if (seq !== pullsSeq) return;
        set((s) => ({ pulls: { ...s.pulls, loading: false, error: String(e).replace(/^Error: /, ""), at: Date.now() } }));
      }
    },

    async focusPull(n) {
      if (n === null || get().pullFocus === n) {
        set({ pullFocus: null });
        return;
      }
      set({ pullFocus: n });
      const { backend, root, github } = get();
      let pr = get().pulls.data?.pulls.find((p) => p.number === n);
      if (!pr || !backend || !root) return;
      if (!pr.files) {
        try {
          const files = await backend.getPullFiles(root, n, github.token ?? undefined);
          set((s) => ({
            pulls: { ...s.pulls, data: s.pulls.data && { ...s.pulls.data, pulls: s.pulls.data.pulls.map((p) => (p.number === n ? { ...p, files } : p)) } },
          }));
          pr = { ...pr, files };
        } catch (e) {
          set({ error: `Couldn't load the files of #${n}: ${String(e).replace(/^Error: /, "")}` });
          return;
        }
      }
      if (get().pullFocus !== n) return;
      // Frame the folder holding all its files that are on the map.
      const main = mainWorld();
      const present = (pr.files ?? []).map((f) => f.path).filter((p) => main?.snapshot.nodes[nodeId(p)]);
      if (!present.length) return;
      const dir = present.length === 1 ? present[0] : commonDir(present);
      if (dir === "") get().flyHome();
      else void get().flyTo({ world: "main", id: nodeId(dir) }, { select: false });
    },

    setGithubToken(token) {
      const t = token?.trim() || null;
      saveGithubToken(t);
      set({ github: { token: t, account: null, source: t ? "settings" : null } });
      void get().loadPulls({ force: true });
    },

    githubSignIn() {
      if (inEditorHost()) postToHost({ type: "githubSignIn" });
    },

    async reveal(path) {
      const { backend, root } = get();
      if (!backend || !root) return;
      if (inEditorHost()) return postToHost({ type: "reveal", root, path });
      await backend.revealInFileManager(root, path).catch((e) => set({ error: String(e) }));
    },
  };
});

/** The commit the map shows (time travel or compare), or undefined for the working tree. */
export function currentRev(s: Pick<AppState, "timeIndex" | "timeline" | "compare">): string | undefined {
  return s.timeIndex !== null ? s.timeline[s.timeIndex]?.sha : (s.compare?.head ?? undefined);
}

export function symbolsKey(rev: string | undefined, path: string): string {
  return `${rev ?? ""}|${path}`;
}

/** Forget working-tree outlines (files changed); outlines at commits never change. */
function dropLive(symbols: AppState["symbols"]): AppState["symbols"] {
  return Object.fromEntries(Object.entries(symbols).filter(([k]) => !k.startsWith("|")));
}

/** The downloaded repo the app is showing, if it is one. */
export function currentRemote(s: Pick<AppState, "root" | "remotes">): RemoteRepo | undefined {
  return s.root ? s.remotes.find((r) => sameRepoPath(r.path, s.root!)) : undefined;
}

/** Status of a node in the main world (live mode only). */
export function statusOf(id: string): FileStatus | undefined {
  const s = useApp.getState();
  if (s.timeIndex !== null || s.compare) return undefined;
  return s.statuses.get(id);
}
