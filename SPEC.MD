# SPEC — "Gitlands" (working title)

> A desktop Git companion that shows your repository as a cozy, zoomable world map.
> Folders are lands, sub‑folders are regions and towns, and files are buildings.
> Git state (changes, history, authors, branches) is drawn as life on the map.

This document is the implementation brief for a coding agent. Read it fully before writing code.
Build in the milestone order in §11, and don't start a milestone until the previous one meets its acceptance criteria.

---

## 1. Vision

Developers who open an unfamiliar (or huge) repo get lost in a flat file tree. Gitlands gives them a **mental map**: the repo becomes a place with geography they can explore and remember ("the auth stuff is up in the northern hills, next to the API port").

**Look and feel:** a cozy, low‑poly, toy‑like 3D world seen from a tilted top‑down camera. Think "cozy life‑sim game": soft pastel colors, rounded shapes, gentle animations, cute buildings, a slightly curved horizon.
**Important:** use only original art. No Nintendo (or other) characters, assets, fonts, sounds or trademarks. "Inspired by the cozy genre" only.

**One‑liner:** *Google Maps for your codebase, styled like a cozy video game, with Git as the weather.*

---

## 2. The core concept: semantic zoom (from the original sketch)

The sketch shows this tree:

```
A
├── B
└── C
    ├── D
    │   └── F
    └── E
```

and a zoomed‑in inset labeled "Node A" showing **C** containing **D → F** and **E**.

That is the main interaction: **every node is a region, and zooming into a region reveals its children as sub‑regions inside it.**

| Zoom level | What you see | Repo meaning |
|---|---|---|
| World | One continent (or an archipelago), with top-level countries | Repo root and its top-level dirs |
| Country | Provinces with borders and labels | Second-level dirs |
| Region / Town | Districts, streets, small houses | Deeper dirs |
| Street | Individual buildings with name signs | Files |
| (v2) Interior | Rooms = classes/functions | Symbols inside a file |

Rules:
- A region always lies inside its parent's bounds, so zooming in never moves things around; you just see more detail (no jarring re-layout).
- Children fade or "grow" in once their parent covers roughly 25% or more of the screen (level‑of‑detail threshold, tunable).
- Labels follow cartographic rules: the biggest names are shown first, and labels collide and hide gracefully.
- Double‑click or Enter on a region makes the camera fly into it (smooth eased animation). Esc or Backspace flies back out to the parent.
- A breadcrumb shows where you are: `repo › src › server › auth`.

---

## 3. Terminology note: "worktree"

In this spec, the **working tree** means the repo's directory and file hierarchy, which is what the map shows.
Git's actual `git worktree` feature (several checkouts of one repo) is part of the **archipelago view** (§6.5): every project folder is an island, and worktrees of the same repo have the same geography, so they can be compared side by side.

---

## 4. Target platform and tech stack

| Layer | Choice | Why |
|---|---|---|
| App shell | **Tauri v2** (Rust and a web UI) | Small binaries, native speed for Git and filesystem work, cross‑platform (macOS, Windows, Linux) |
| Git access | **gix (gitoxide)**, falling back to `git` CLI for anything gix can't do | Fast, pure Rust, no libgit2 C dependency |
| FS watching | `notify` crate, debounced | Live updates while you code |
| Frontend | **React + TypeScript + Vite** | Standard, agent‑friendly |
| 3D | **three.js via react-three-fiber + drei** | Mature, instancing, shaders |
| State | **zustand** | Simple, works well with r3f |
| Layout compute | TypeScript in a **Web Worker** (port hot paths to Rust/WASM later if needed) | Keeps the UI at 60fps |
| Styling of UI chrome | Tailwind or CSS modules, with a custom rounded "cozy" component kit | |
| Tests | Rust: `cargo test`. TS: Vitest. E2E: Playwright against the Tauri dev build | |

Also ship a tiny CLI entry: `gitlands [path]` opens the app on that repo (default: the current directory).

---

## 5. Architecture

```
┌─────────────────────────── Tauri app ───────────────────────────┐
│  Rust core (src-tauri/)                                         │
│   ├─ repo::scan      → walk working tree, respect .gitignore    │
│   ├─ repo::status    → staged / modified / untracked / conflict │
│   ├─ repo::history   → commits, churn, authors (lazy, cached)   │
│   ├─ repo::worktrees → list git worktrees, submodules           │
│   ├─ watch           → fs + .git changes → incremental events   │
│   └─ cache           → per-repo cache dir (scan + layout seeds)  │
│                 ▲  commands (invoke)    │ events (emit)          │
│                 │                       ▼                        │
│  Web UI (src/)                                                  │
│   ├─ store/        zustand: tree, git overlays, camera, filters │
│   ├─ layout/       worker: hierarchy → map geometry (§7)        │
│   ├─ world/        r3f scene: terrain, borders, buildings, LOD  │
│   ├─ overlays/     git layers (§6)                              │
│   └─ ui/           breadcrumb, search, minimap, panels, legend  │
└─────────────────────────────────────────────────────────────────┘
```

### 5.1 Core data model (shared via serde ↔ TS types; generate TS with `ts-rs` or `specta`)

```ts
type NodeId = string;               // stable: hash of repo-relative path

interface MapNode {
  id: NodeId;
  path: string;                     // repo-relative, "/" separators
  name: string;
  kind: "dir" | "file" | "submodule" | "symlink";
  parent: NodeId | null;
  children: NodeId[];               // dirs only
  // metrics
  bytes: number;
  lines?: number;                   // text files only
  fileCount: number;                // dirs: recursive
  language?: string;                // by extension / linguist-like map
  // git (filled by overlays, may arrive later)
  status?: "clean" | "modified" | "staged" | "untracked" | "conflicted" | "deleted" | "renamed";
  lastCommit?: { sha: string; author: string; date: string; summary: string };
  churn30d?: number;                // commits touching it in the last 30 days
  topAuthors?: { name: string; share: number }[];
  ignored?: boolean;
}

interface RepoSnapshot {
  root: string;
  head: { branch: string | null; sha: string };
  nodes: Record<NodeId, MapNode>;
  rootId: NodeId;
  scannedAt: string;
}
```

### 5.2 Rust commands (initial set)

- `open_repo(path) -> RepoSnapshot` (fast scan, no history)
- `get_status() -> Record<NodeId, Status>`
- `get_history(opts: { sinceDays, maxCommits }) -> HistorySummary` (churn and authors per node)
- `get_file_details(path) -> { lastCommits[], blameSummary }` (lazy; only when a file is inspected)
- `list_worktrees() -> Worktree[]`
- `compare_refs(base, head) -> { added[], removed[], modified[], renamed[] }`
- `snapshot_at(sha) -> RepoSnapshot` (tree at a commit, for time travel)
- `open_in_editor(path, line?)` (uses `$VISUAL` / `$EDITOR` / `code -g` / configurable)
- Events: `fs_changed { paths[] }`, `status_changed`, `head_changed`

---

## 6. Features

### 6.1 The map (MVP)
- Pan (drag), zoom (wheel or pinch), rotate (right‑drag, limited), plus keyboard (WASD/arrows, +/-).
- Semantic zoom with LOD, as in §2.
- Hover tooltip: name, path, size, lines, language, last commit.
- Click selects and opens a **side panel** with details and actions (open in editor, reveal in file manager, copy path, show history).
- **Search / Fast travel** (Cmd/Ctrl+K): fuzzy file and folder search. Picking a result flies the camera there and drops a pin.
- **Minimap** in the corner showing the whole world and a viewport rectangle; click it to jump.
- **Breadcrumb** with clickable segments.
- **Legend** explaining the visual language (§8).
- **Flat 2D mode** toggle (pure top‑down, no tilt, no decoration) for accessibility and speed.

### 6.2 Git status layer (MVP)
Live, from `git status`:
- **Modified**: a small construction scaffold and crane on the building, with a gentle bobbing animation.
- **Staged**: a little green flag on the roof.
- **Untracked**: a building drawn as a translucent "blueprint", plus a sparkle.
- **Deleted** (still in the index): a dashed outline and a "for sale" sign.
- **Conflicted**: a red warning balloon floating above it, pulsing.
- Directories with changes inside get a small counter badge on their label (for example "✎ 4"), so you can find changes from the world view.
- A "Changes" list panel; clicking an item flies to it.

### 6.3 History and activity layer
- **Heat / weather**: churn over the last N days becomes warm, sunny, busy areas, while stale code becomes quiet, overgrown, mossy (toggleable heatmap tint).
- **Villagers = authors**: each top author gets a cute generic avatar (original design, color from a hash of the name). The avatar stands in the regions that author owns most. A toggle colors regions by main owner.
- **Recent commits feed**: clicking a commit highlights every file it touched (glowing paths between them).

### 6.4 Time travel and branch compare
- **Timeline slider** at the bottom: scrub through commit history. The map morphs: new files "grow" out of the ground, deleted ones sink, regions expand and shrink smoothly. Layout stability (§7.3) makes this possible.
- **Branch compare** (`base…head`): added = green new buildings rising, removed = ghosts, modified = scaffolding. Great for PR review ("what part of the world does this PR touch?").

### 6.5 Archipelago: folders, worktrees and submodules
- Opening a folder that isn't in a Git repository shows **every folder directly inside it** as an island in the same sea, Git repository or not (up to 24, repositories first). A plain folder has a map but no status, history or branches.
- Opening a repository shows only that one; 🏝🏝 adds the repositories next to it in the same parent folder, and its `git worktree`s elsewhere. A multi-root VS Code workspace opens each of its folders as an island.
- One island is the active one: toolbar, panels, search, routes and tours are about it. Clicking (or flying into) another island makes that one active, where it stands.
- Worktrees of the active repo share its base layout and are labeled with their branch; differences are highlighted.
- Submodules are small islands connected to the parent by a bridge at the folder where they're mounted. Entering the bridge loads that repo.

### 6.6 v2 / stretch (don't build until v1 is done)
- **Interiors**: zoom into a file to see rooms for classes and functions (tree‑sitter).
- **Trade routes**: import edges drawn as arcs between regions and files, with arrowheads toward what's imported. Places that import each other get their own color; hovering a route lists its imports.
- **Tours**: a guided camera path through important places (README → entry point → core modules), auto‑generated or authored in a `.gitlands.yml`.
- **Annotations**: user pins and notes saved to `.gitlands/notes.json` (optionally committed, so teams share a map).
- Light Git actions from the map (stage or unstage a file, open diff). No commit/push UI in v1.

---

## 7. Layout engine (the hardest part; spend effort here)

Goal: turn the hierarchy into **organic, nested, area‑proportional regions** that are **stable** over time.

### 7.1 Weights
- File weight `w = max(minW, sqrt(lines ?? bytes/40))`. The square root keeps huge files from swallowing the map, and `minW` keeps tiny files visible.
- Directory weight = sum of its children's weights, plus a small padding factor so every dir has room for roads and borders.
- Ignored and binary/vendor dirs (`node_modules`, `vendor`, `dist`, `.git`) are excluded by default. Optionally show them as "fog" or "mountains" with a fixed small weight.

### 7.2 Algorithm (two phases)
1. **M2 (prove it):** nested **squarified treemap** (d3-hierarchy) to get correctness, zoom, LOD, and the camera working.
2. **M3 (make it pretty):** **weighted Voronoi treemap** (e.g. `d3-voronoi-treemap`, or a port to Rust/WASM if slow), computed per level inside the parent polygon. Then:
   - Smooth and slightly noise‑warp the borders (seeded) for natural coastlines.
   - Shrink each child polygon inward a little to leave room for roads and rivers along the borders.
   - Inside leaf directories, place file buildings with a **poisson‑disk or grid‑jitter** placement along little streets, sorted so related files (same base name, `x.ts` and `x.test.ts`) end up next to each other.

### 7.3 Stability (non‑negotiable)
- All randomness is seeded from the node's path hash. The same repo means the same map, on every machine.
- Voronoi sites start from the **previous layout's positions** when available (cached per repo in the app cache dir). Adding one file should only nudge its neighbors, not reshuffle the country.
- Lay out each level independently inside its parent polygon, so changes stay local.
- Test this: adding or removing 1 file must move fewer than X% of other regions' centroids by more than Y units (see §10).

### 7.4 Performance
- Layout runs in a Web Worker, level by level and **lazily**. Deep levels are computed only when the camera approaches them, then cached.
- Target: the world view is ready in under 1 s for a 100k‑file repo (cached scan) and under 3 s cold.

---

## 8. Visual language (style guide)

**Camera:** perspective, pitched about 45–55°, with an optional "rolling horizon" vertex‑shader curvature at far zoom levels for the cozy-game feel (toggleable).

**Terrain**
- The root continent sits in a calm, stylized sea with soft animated waves.
- Each depth level is slightly raised (gentle terraces), so nesting reads as plateaus within plateaus.
- Borders between sibling regions are soft paths, fences or hedges. Borders between top‑level countries are rivers.

**Biomes = dominant language of the region** (configurable palette, pastel):

| Language | Biome idea |
|---|---|
| TypeScript / JS | Green meadow |
| Rust | Autumn forest (warm orange) |
| Python | Lush jungle green |
| Go | Sandy beach / teal |
| Java / Kotlin | Cozy farmland |
| C / C++ | Rocky highlands |
| Markdown / docs | Flower fields |
| Config (yaml/json/toml) | Stone plazas |
| Mixed / other | Neutral grassland |

**Buildings = file role** (low‑poly, rounded, chunky outlines):

| File type | Building |
|---|---|
| Source file | House (size scales with weight; taller = more lines) |
| Test file | Greenhouse / garden plot |
| Docs (`*.md`) | Library / notice board |
| `README` | Lighthouse or town hall (landmark, always labeled) |
| Entry points (`main.*`, `index.*`, `app.*`) | Castle / plaza fountain (landmark) |
| Config / build (`package.json`, `Cargo.toml`, CI files) | Workshop / windmill |
| Assets (images, fonts) | Market stalls |
| Generated / lock files | Small sheds, greyed out |
| Binary / large blobs | Warehouses |

**Labels:** a rounded, friendly sans‑serif (e.g. Nunito or Baloo 2, open license), with a soft outline/halo, scaled by importance and zoom.

**Motion:** everything eases (no linear tweens). Things bounce gently when they appear. Honor `prefers-reduced-motion` (disable bobbing and curvature, and use instant transitions).

**Accessibility:** Git status uses **shape and icon plus color**, never color alone. Ship a colorblind‑safe palette option. Make everything keyboard‑navigable.

**Sound (optional, off by default):** soft UI clicks and ambient birds. Original or CC0 assets only.

**Asset pipeline:** buildings as small glTF models (procedural first: box + roof primitives with a toon/flat material, so no artist is needed for M3), drawn with **InstancedMesh** per building type. Use a toon/cel shader with soft outlines.

---

## 9. Project structure

```
gitlands/
├─ src-tauri/
│  ├─ src/
│  │  ├─ main.rs
│  │  ├─ commands.rs
│  │  ├─ repo/{mod.rs, scan.rs, status.rs, history.rs, worktrees.rs, compare.rs}
│  │  ├─ watch.rs
│  │  ├─ cache.rs
│  │  └─ types.rs          # serde types; TS bindings generated from here
│  └─ Cargo.toml
├─ src/
│  ├─ main.tsx, App.tsx
│  ├─ bindings/            # generated TS types (don't edit)
│  ├─ store/
│  ├─ layout/{worker.ts, treemap.ts, voronoi.ts, placement.ts, stability.ts}
│  ├─ world/{Scene.tsx, Terrain.tsx, Borders.tsx, Buildings.tsx, Labels.tsx, Camera.tsx, lod.ts, shaders/}
│  ├─ overlays/{Status.tsx, Heat.tsx, Authors.tsx, Compare.tsx, Timeline.tsx}
│  └─ ui/{Breadcrumb, Search, Minimap, SidePanel, Legend, Settings}
├─ fixtures/               # tiny test repos generated by script (see §10)
├─ scripts/make-fixtures.sh
├─ e2e/
└─ SPEC.MD
```

---

## 10. Testing and quality bars

- **Fixtures:** `scripts/make-fixtures.sh` builds small Git repos, including:
  - `sketch`: exactly the tree from the original drawing (`A/B`, `A/C/D/F`, `A/C/E`, with a small file in each leaf), plus a few commits by two authors, one modified file, one staged file and one untracked file.
  - `medium`: about 2k files across 6 languages.
  - `huge`: script that clones or generates about 100k files (for perf runs only, not in CI by default).
- **Rust:** scan correctness (gitignore respected, symlinks not followed out of the repo), status mapping, history aggregation, compare.
- **Layout:**
  - Every child polygon is inside its parent; siblings don't overlap; area is proportional to weight (±10%).
  - Determinism: the same input gives byte‑identical geometry.
  - Stability: adding one file to `medium` moves fewer than 5% of other regions' centroids by more than 2% of the parent's diameter.
- **Rendering performance:** 60 fps on an integrated GPU (M1 MacBook Air or Intel Iris class) with 10k visible buildings. Memory under 500 MB on `huge`.
- **E2E:** open the `sketch` fixture, zoom into A, then C, and verify D, E and F are visible and labeled. Search for "F" and verify the camera lands on it. Edit a file on disk and verify scaffolding appears within 1 s.

---

## 11. Milestones (build in this order)

**M0 — Scaffold**
Tauri v2, React, TS, r3f app runs; CI with lint, typecheck and tests; fixtures script.
✅ Done when: `pnpm tauri dev` opens a window with a spinning placeholder island; CI is green.

**M1 — Repo model**
Scan, status, the `RepoSnapshot` type, generated TS bindings, cache, and `gitlands --dump-json <path>` for debugging.
✅ Done when: the `sketch` fixture dumps the correct tree and statuses; `medium` scans in under 500 ms.

**M2 — Flat map and semantic zoom (functionality first, no prettiness)**
Squarified treemap in a worker, flat 2D rendering, pan and zoom, LOD reveal of children, fly‑to, breadcrumb, search, minimap, side panel, open in editor.
✅ Done when: the §10 E2E zoom test passes on `sketch`, and `medium` is smooth.

**M3 — The cozy world**
Voronoi treemap, coastlines, terraces, biomes, procedural low‑poly buildings with instancing, toon shading, labels, tilted camera, optional curvature, reduced‑motion mode, 2D toggle.
✅ Done when: layout tests (containment, area, determinism, stability) pass and the perf bar holds on `medium`.

**M4 — Live Git layer**
Status overlays, the changes panel, the file watcher, and directory change badges.
✅ Done when: editing, staging and creating files in a fixture updates the map within 1 s with the correct markers.

**M5 — History**
Churn heat, authors as villagers and ownership tint, recent commits feed, file history in the side panel.

**M6 — Time travel and compare**
Timeline scrub with morph animations, branch compare view.
✅ Done when: scrubbing `medium`'s history is smooth and the map doesn't "jump" between commits.

**M7 — Archipelago and polish**
Worktrees as islands, submodule bridges, settings (palette, ignored dirs, editor command), onboarding hint overlay, packaging for macOS, Windows and Linux.

---

## 12. Non‑goals for v1

- Not a full Git client: no commit, push, merge or rebase UI.
- No remote hosting integration (GitHub PRs and so on). Maybe later.
- No multiplayer.
- No copyrighted game assets or likenesses of any kind.

---

## 13. Open questions (decide or confirm with the owner)

1. Final product name. ("Gitlands" is a placeholder.)
2. Desktop‑only, or also a VS Code extension (webview) later? The architecture above keeps the web UI portable, so prefer keeping it portable.
3. File weight: lines or bytes as the default? (Proposal: lines for text, a capped constant for binaries.)
4. Should notes and pins (v2) be committed into the repo for the team, or kept local only?
5. Default for huge monorepos: show `node_modules`, `vendor` and similar as fog, or hide them completely?

---

## 14. Guidance for the implementing agent

- Follow the milestone order, and keep each milestone shippable.
- Layout determinism and stability are core to the product: users build a memory of the map. Never trade them for prettiness.
- Prefer procedural, generated art over hand‑made assets until M7.
- Keep Rust ↔ TS types generated from one source of truth.
- Put magic numbers (LOD thresholds, weights, colors) in one `config.ts` / `config.rs` so they can be tuned.
- Write the fixture‑based tests alongside each feature, not afterwards.
