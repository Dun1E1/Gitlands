# How the Gitlands backend works

The backend is a Rust program in [`src-tauri/src`](../src-tauri/src). It reads a Git repository from disk and
hands the UI plain data: a tree of files with sizes, statuses and history. It never draws anything. The layout
and the 3D map are made in the UI (`src/layout`, `src/world`).

There is no database and no remote server. Everything runs on your computer. The network is used only to
clone repositories, to ask GitHub for pull requests, and to check for app updates.

## 1. The big picture

The same Rust code runs in two shells. Both end up in `api.rs`.

```mermaid
flowchart TB
    subgraph ui["UI (TypeScript, React)"]
        store["src/store/index.ts<br/>app state"]
        backend["src/lib/backend.ts<br/>picks the transport"]
        store --> backend
    end

    subgraph shells["Two ways in"]
        tauri["commands.rs + lib.rs<br/>desktop app: Tauri invoke"]
        http["server.rs<br/>gitlands --serve: HTTP on 127.0.0.1"]
    end

    api["api.rs<br/>every command, one function each"]

    subgraph work["The work"]
        repo["repo/<br/>scan, status, history, compare..."]
        other["symbols, notes, github, remote, cache"]
        watch["watch.rs<br/>file watcher"]
    end

    outside["Your files, the git program, the cache folder, GitHub"]

    backend -->|desktop window| tauri
    backend -->|browser or VS Code| http
    tauri --> api
    http --> api
    api --> repo
    api --> other
    api --> watch
    repo --> outside
    other --> outside
    watch --> outside
```

| | Desktop app | `gitlands --serve` |
| --- | --- | --- |
| Used by | The installed app | VS Code extension, browser development, E2E tests |
| UI calls a command with | Tauri `invoke("open_repo", …)` | `POST /api/open_repo` with a JSON body |
| UI hears about changes with | Tauri events | A long poll on `GET /api/events` |
| Each call runs on | A Tauri blocking thread | Its own new thread |

`main.rs` reads the command line (`cli.rs`) and picks the shell. A third mode, `--dump-json`, prints the
snapshot and exits, which is handy for debugging.

## 2. Opening a repository

```mermaid
sequenceDiagram
    participant UI as UI store
    participant API as api.rs
    participant Scan as repo/scan.rs
    participant Git as git program
    participant Disk as Files and cache

    UI->>API: list_folders(path)
    API-->>UI: is it in a repo? which sub-folders?
    UI->>API: open_repo(path)
    API->>Scan: open_repo
    Scan->>Git: rev-parse --show-toplevel
    Scan->>Git: status --porcelain=v2
    Scan->>Disk: walk the tree, respecting .gitignore
    Scan->>Disk: count lines in parallel, using scan.json
    Scan-->>UI: RepoSnapshot (every file and folder)
    Note over UI: draws the map
    par Then, in the background
        UI->>API: watch_repo
    and
        UI->>API: get_history, get_timeline
    and
        UI->>API: list_refs, list_worktrees
    and
        UI->>API: get_dependencies, load_notes, get_pull_requests
    end
```

The central type is **`RepoSnapshot`**: a flat map of nodes, one per file or folder, each with its parent,
children, size, line count, language and Git status. A node's ID is a hash of its path (`util.rs`), so the same
path always has the same ID. The hash is repeated in `src/lib/hash.ts`, and the two must match.

The snapshot comes without history because `git log` can be slow. History arrives afterwards. Dependencies and
pull requests are fetched only when the UI needs them (for example, when their map layer is on).

If the path isn't inside a repository but has sub-folders, the UI opens each sub-folder as its own island.

## 3. Staying live

```mermaid
flowchart LR
    save["You save a file,<br/>stage or commit"] --> watch["watch.rs<br/>groups changes for 150 ms"]
    watch --> q{"What changed?"}
    q -->|a project file| fs["FsChanged"]
    q -->|.git/index| st["StatusChanged"]
    q -->|HEAD or refs| hd["HeadChanged"]
    fs --> r1["get_status now,<br/>full rescan after 1.5 s of quiet"]
    st --> r2["get_status"]
    hd --> r3["rescan, history and timeline"]
```

An event only says "something changed". The UI then asks for the new data itself. Ignored files and build
folders such as `node_modules` don't cause events.

Events leave through one **event sink**, a function stored in `api.rs`. Each shell plugs in its own:

- **Desktop:** `lib.rs` sends a Tauri event.
- **HTTP:** `server.rs` numbers the event and keeps recent ones in memory. The UI asks for "events after
  number N", and the request waits up to 20 seconds for one to arrive.

## 4. What each file does

| File in `src-tauri/src` | Job | Gets its data from |
| --- | --- | --- |
| `main.rs`, `cli.rs` | Start up, read the command line | |
| `lib.rs`, `commands.rs` | Desktop shell: registers and wraps commands | |
| `server.rs` | HTTP shell: API, events, static UI files | |
| `api.rs` | One function per command, shared by both shells | |
| `types.rs` | Data sent to the UI; generates `src/bindings` | |
| `config.rs` | Tunable numbers (limits, delays, ignored folders) | |
| `util.rs` | Runs `git`, finds the repo root, detects languages | `git` |
| `repo/mod.rs` | Builds the snapshot tree and adds up folder totals | |
| `repo/scan.rs` | Walks the files and counts lines | Files |
| `repo/folders.rs` | Lists sub-folders; maps folders that aren't repos | Files |
| `repo/status.rs` | Modified, staged, untracked, conflicted files | `git status` |
| `repo/history.rs` | Churn, authors, timeline, blame | `git log`, `git blame` |
| `repo/compare.rs` | Compares two branches; lists refs | `git diff`, `git for-each-ref` |
| `repo/snapshot_at.rs` | The tree at an old commit (time travel) | Git objects, through the `gix` library |
| `repo/worktrees.rs` | Lists Git worktrees | `git worktree list` |
| `repo/actions.rs` | Stage, unstage, diff, view a file | `git` and files |
| `repo/deps.rs` | Which file imports which ("trade routes") | Regexes over source files |
| `symbols.rs` | Classes and functions in a file ("rooms") | tree-sitter parsers |
| `watch.rs` | Turns file changes into events | The operating system |
| `notes.rs` | Notes pinned to files | JSON files |
| `remote.rs` | Clones and updates remote repositories | `git clone`, `git fetch` |
| `github.rs` | Open pull requests | GitHub API |
| `cache.rs` | Saves line counts and map layout | Cache folder |

## 5. What it writes

Gitlands mostly reads. It writes only these:

| What | Where |
| --- | --- |
| Line counts, map layout, private notes | `<cache>/gitlands/<hash of the repo path>/` as `scan.json`, `layout.json`, `notes.json` |
| Cloned repositories | `<cache>/Gitlands/remotes/<host>/<owner>/<repo>` |
| Shared notes, if you choose to share them | `.gitlands/notes.json` in your repo |
| Staging and unstaging | Your repo's Git index |

`<cache>` is `%LOCALAPPDATA%` on Windows, `~/Library/Caches` on macOS and `~/.cache` on Linux.

It never commits, pushes or rewrites history in your repositories. Clones it downloaded itself are different:
opening one again resets it to match the remote.

## 6. Security of the HTTP server

- It listens on `127.0.0.1` only, so other computers can't reach it.
- Web pages open in your browser *can* reach it, and it allows requests from any site. The protection is a
  token: when `GITLANDS_TOKEN` is set, every API call except `/api/health` must send it.
- The VS Code extension always sets a random token. If you run `--serve` by hand without one, any site you
  visit could call the API while it runs.

The desktop app doesn't open a port.

## 7. Adding a command

For a new command such as `get_something`, change these in order:

1. `types.rs`: the result type, if it is new. Then run `pnpm bindings`.
2. The module that does the work, for example a file in `repo/`.
3. `api.rs`: a function, and a line in `dispatch()` (used by HTTP).
4. `commands.rs`: an async wrapper (used by the desktop app).
5. `lib.rs`: its name in the `generate_handler!` list.
6. `src/lib/backend.ts`: a method for the UI.

Missing step 3's `dispatch()` line breaks only VS Code and the browser. Missing step 4 or 5 breaks only the desktop app.

## Try it yourself

```sh
# The snapshot the UI gets, as JSON
cargo run --manifest-path src-tauri/Cargo.toml -- --dump-json fixtures/sketch

# The server, in one terminal...
cargo run --manifest-path src-tauri/Cargo.toml -- --serve fixtures/sketch

# ...and a call to it, in another (bash; use the full path to the repo as root)
curl -X POST http://127.0.0.1:7420/api/get_status -d '{"root":"C:/WorldTree/WorldTree/fixtures/sketch"}'
```

**Good reading order:** `api.rs`, then `server.rs`, `repo/scan.rs`, `repo/mod.rs` and `watch.rs`.
