//! Tunable constants for the Rust core. Front-end constants live in `src/config.ts`.

/// Directory names excluded from scans by default (vendor/build output and VCS metadata).
pub const DEFAULT_EXCLUDED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "vendor",
    "dist",
    "target",
    "build",
    ".next",
    ".venv",
    "venv",
    "__pycache__",
    ".gradle",
    ".idea",
    ".cache",
];

/// Files bigger than this are not read to count lines (treated as opaque blobs).
pub const MAX_LINE_COUNT_BYTES: u64 = 4 * 1024 * 1024;

/// Most files mapped in a folder that isn't a Git repository (it has no .gitignore to keep
/// generated files out, and could be anything on the disk).
pub const MAX_LOOSE_FILES: usize = 20_000;

/// How many leading bytes are inspected for a NUL to decide "binary".
pub const BINARY_SNIFF_BYTES: usize = 8000;

/// A directory's language is the dominant one only if it holds at least this share
/// of the directory's lines; otherwise it is "Mixed".
pub const DOMINANT_LANGUAGE_SHARE: f64 = 0.5;

/// Debounce for file-system events. Total latency budget for the map update is 1 s.
pub const WATCH_DEBOUNCE_MS: u64 = 150;

/// Default history window and commit cap.
pub const DEFAULT_HISTORY_DAYS: u32 = 30;
pub const DEFAULT_HISTORY_MAX_COMMITS: u32 = 2000;
/// Commits returned in the "recent commits" feed.
pub const RECENT_COMMITS_FEED: usize = 60;
/// Authors listed per node.
pub const TOP_AUTHORS_PER_NODE: usize = 3;

/// Commits per file shown in the side panel.
pub const FILE_DETAILS_COMMITS: u32 = 20;

/// Default port for `gitlands --serve`.
pub const DEFAULT_SERVE_PORT: u16 = 7420;
