/**
 * The UI talks to the Rust core through this interface. Two transports:
 *  - Tauri `invoke` + events (desktop app)
 *  - HTTP to `gitlands --serve` (plain browser: E2E tests, future editor webviews)
 */
import { apiToken } from "./host";
import type {
  PullFile,
  PullRequests,
  CommitInfo,
  CompareResult,
  DepGraph,
  FileContent,
  FolderListing,
  FileSymbols,
  FileDetails,
  FileDiff,
  HistoryOpts,
  HistorySummary,
  LaunchArgs,
  Note,
  NotesFile,
  RefInfo,
  RemoteRepo,
  RepoEvent,
  RepoSnapshot,
  ScanOptions,
  StatusReport,
  Worktree,
} from "./types";

export interface Backend {
  kind: "tauri" | "http";
  openRepo(path: string, options?: ScanOptions): Promise<RepoSnapshot>;
  /** The folders directly inside `path`, and the repository it is in (if any). */
  listFolders(path: string): Promise<FolderListing>;
  /** Map a folder that may not be a Git repository. */
  openFolder(path: string, options?: ScanOptions): Promise<RepoSnapshot>;
  resolveRoot(path: string): Promise<string>;
  getStatus(root: string): Promise<StatusReport>;
  getHistory(root: string, opts: HistoryOpts): Promise<HistorySummary>;
  getTimeline(root: string, maxCommits: number): Promise<CommitInfo[]>;
  getFileDetails(root: string, path: string): Promise<FileDetails>;
  listWorktrees(root: string): Promise<Worktree[]>;
  compareRefs(root: string, base: string, head: string): Promise<CompareResult>;
  listRefs(root: string): Promise<RefInfo[]>;
  snapshotAt(root: string, sha: string, options?: ScanOptions): Promise<RepoSnapshot>;
  watchRepo(root: string): Promise<void>;
  unwatchRepo(root: string): Promise<void>;
  openInEditor(root: string, path: string, line?: number, editorCommand?: string): Promise<void>;
  revealInFileManager(root: string, path: string): Promise<void>;
  loadLayoutCache(root: string): Promise<string | null>;
  saveLayoutCache(root: string, json: string): Promise<void>;
  getLaunchArgs(): Promise<LaunchArgs>;
  /** Download a repository that isn't on disk (or update an earlier download); resolves to its local path. */
  cloneRemote(url: string): Promise<string>;
  cancelClone(): Promise<void>;
  listRemotes(): Promise<RemoteRepo[]>;
  removeRemote(path: string): Promise<void>;
  /** The working tree's import graph ("trade routes"). */
  getDependencies(root: string, options?: ScanOptions): Promise<DepGraph>;
  /** The text of the repo's `.gitlands.yml` (hand-written tours), or null. */
  readTourFile(root: string): Promise<string | null>;
  stagePaths(root: string, paths: string[]): Promise<void>;
  unstagePaths(root: string, paths: string[]): Promise<void>;
  getDiff(root: string, path: string, staged: boolean): Promise<FileDiff>;
  /** A file's text from the working tree, or at commit `rev`. */
  readFile(root: string, path: string, rev?: string): Promise<FileContent>;
  getSymbols(root: string, path: string, rev?: string): Promise<FileSymbols>;
  /** A repo image as a data: URL (Markdown previews). */
  readImage(root: string, path: string, rev?: string): Promise<string>;
  loadNotes(root: string): Promise<NotesFile>;
  /** Open GitHub pull requests; `token` = a GitHub sign-in to use (else $GITHUB_TOKEN or `gh`'s). */
  getPullRequests(root: string, token?: string): Promise<PullRequests>;
  getPullFiles(root: string, number: number, token?: string): Promise<PullFile[]>;
  saveNotes(root: string, notes: Note[], shared: boolean): Promise<void>;
  /** Pick a folder (desktop only; HTTP mode returns null). */
  pickFolder(): Promise<string | null>;
  onEvent(cb: (e: RepoEvent) => void): () => void;
}

type Call = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function makeBackend(kind: Backend["kind"], call: Call, onEvent: Backend["onEvent"], pickFolder: Backend["pickFolder"]): Backend {
  const c = <T>(cmd: string, args?: Record<string, unknown>) => call(cmd, args) as Promise<T>;
  return {
    kind,
    openRepo: (path, options) => c("open_repo", { path, options }),
    listFolders: (path) => c("list_folders", { path }),
    openFolder: (path, options) => c("open_folder", { path, options }),
    resolveRoot: (path) => c("resolve_root", { path }),
    getStatus: (root) => c("get_status", { root }),
    getHistory: (root, opts) => c("get_history", { root, opts }),
    getTimeline: (root, maxCommits) => c("get_timeline", { root, maxCommits }),
    getFileDetails: (root, path) => c("get_file_details", { root, path }),
    listWorktrees: (root) => c("list_worktrees", { root }),
    compareRefs: (root, base, head) => c("compare_refs", { root, base, head }),
    listRefs: (root) => c("list_refs", { root }),
    snapshotAt: (root, sha, options) => c("snapshot_at", { root, sha, options }),
    watchRepo: (root) => c("watch_repo", { root }),
    unwatchRepo: (root) => c("unwatch_repo", { root }),
    openInEditor: (root, path, line, editorCommand) => c("open_in_editor", { root, path, line, editorCommand }),
    revealInFileManager: (root, path) => c("reveal_in_file_manager", { root, path }),
    loadLayoutCache: (root) => c("load_layout_cache", { root }),
    saveLayoutCache: (root, json) => c("save_layout_cache", { root, json }),
    getLaunchArgs: () => c("get_launch_args"),
    cloneRemote: (url) => c("clone_remote", { url }),
    cancelClone: () => c("cancel_clone"),
    listRemotes: () => c("list_remotes"),
    removeRemote: (path) => c("remove_remote", { path }),
    getDependencies: (root, options) => c("get_dependencies", { root, options }),
    readTourFile: (root) => c("read_tour_file", { root }),
    stagePaths: (root, paths) => c("stage_paths", { root, paths }),
    unstagePaths: (root, paths) => c("unstage_paths", { root, paths }),
    getDiff: (root, path, staged) => c("get_diff", { root, path, staged }),
    readFile: (root, path, rev) => c("read_file", { root, path, rev }),
    getSymbols: (root, path, rev) => c("get_symbols", { root, path, rev }),
    readImage: (root, path, rev) => c("read_image", { root, path, rev }),
    loadNotes: (root) => c("load_notes", { root }),
    getPullRequests: (root, token) => c("get_pull_requests", { root, token }),
    getPullFiles: (root, number, token) => c("get_pull_files", { root, number, token }),
    saveNotes: (root, notes, shared) => c("save_notes", { root, notes, shared }),
    pickFolder,
    onEvent,
  };
}

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function tauriBackend(): Promise<Backend> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const onEvent: Backend["onEvent"] = (cb) => {
    const offs: Array<Promise<() => void>> = ["fs_changed", "status_changed", "head_changed", "clone_progress"].map((name) =>
      listen<RepoEvent>(name, (e) => cb(e.payload)),
    );
    return () => offs.forEach((p) => p.then((off) => off()));
  };
  const pickFolder = async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const r = await open({ directory: true, multiple: false, title: "Open a Git repository, or a folder of projects" });
    return typeof r === "string" ? r : null;
  };
  return makeBackend("tauri", (cmd, args) => invoke(cmd, args), onEvent, pickFolder);
}

function httpBackend(base: string): Backend {
  const token = apiToken();
  const auth: Record<string, string> = token ? { "x-gitlands-token": token } : {};
  const call: Call = async (cmd, args) => {
    const r = await fetch(`${base}/api/${cmd}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...auth },
      body: JSON.stringify(args ?? {}),
    });
    const body = await r.json();
    if (!r.ok) throw new Error(body?.error ?? `HTTP ${r.status}`);
    return body;
  };
  const listeners = new Set<(e: RepoEvent) => void>();
  let polling = false;
  const poll = async () => {
    if (polling) return;
    polling = true;
    // Replaying events from before we connected is harmless: they only trigger refreshes.
    let since = 0;
    while (listeners.size > 0) {
      try {
        const r = await fetch(`${base}/api/events?since=${since}`, { headers: auth });
        const body = (await r.json()) as { seq: number; events: RepoEvent[] };
        since = body.seq;
        for (const e of body.events) listeners.forEach((l) => l(e));
      } catch {
        await new Promise((res) => setTimeout(res, 1000));
      }
    }
    polling = false;
  };
  const onEvent: Backend["onEvent"] = (cb) => {
    listeners.add(cb);
    void poll();
    return () => listeners.delete(cb);
  };
  return makeBackend("http", call, onEvent, async () => null);
}

let cached: Promise<Backend> | null = null;

/** Pick the transport: Tauri when inside the app, else HTTP (`?api=` or same origin / :7420). */
export function getBackend(): Promise<Backend> {
  if (cached) return cached;
  if (isTauri()) {
    cached = tauriBackend();
  } else {
    const params = new URLSearchParams(window.location.search);
    const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
    const base = params.get("api") ?? env.VITE_GITLANDS_API ?? (window.location.port === "1420" ? "http://127.0.0.1:7420" : window.location.origin);
    cached = Promise.resolve(httpBackend(base.replace(/\/$/, "")));
  }
  return cached;
}
