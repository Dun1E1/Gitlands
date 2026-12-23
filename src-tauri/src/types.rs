//! Serde types shared with the web UI. This file is the single source of truth:
//! TypeScript bindings in `src/bindings/` are generated from it by `cargo test`
//! (ts-rs). Don't edit the generated files by hand.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;

/// Stable node id: FNV-1a 64 hash of the repo-relative path, as 16 hex chars.
pub type NodeId = String;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum NodeKind {
    Dir,
    File,
    Submodule,
    Symlink,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum FileStatus {
    Clean,
    Modified,
    Staged,
    Untracked,
    Conflicted,
    Deleted,
    Renamed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LastCommit {
    pub sha: String,
    pub author: String,
    pub date: String,
    pub summary: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AuthorShare {
    pub name: String,
    pub share: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MapNode {
    pub id: NodeId,
    /// Repo-relative, "/" separators. The root is "".
    pub path: String,
    pub name: String,
    pub kind: NodeKind,
    pub parent: Option<NodeId>,
    /// Dirs only; sorted by name.
    pub children: Vec<NodeId>,
    #[ts(type = "number")]
    pub bytes: u64,
    /// Text files only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub lines: Option<u64>,
    /// Dirs: recursive count of files. Files: 1.
    pub file_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub language: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub status: Option<FileStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub last_commit: Option<LastCommit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub churn30d: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub top_authors: Option<Vec<AuthorShare>>,
    /// Shown as "fog": excluded vendor/build dir kept only as a placeholder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ignored: Option<bool>,
    /// Binary file (NUL byte in the first block).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub binary: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Head {
    pub branch: Option<String>,
    pub sha: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RepoSnapshot {
    /// Absolute path of the working tree root ("/" separators).
    pub root: String,
    pub head: Head,
    pub nodes: BTreeMap<NodeId, MapNode>,
    pub root_id: NodeId,
    pub scanned_at: String,
    /// Set when this is a tree at a commit (time travel / compare), not the live working tree.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub at_commit: Option<String>,
    /// A plain folder with more files than are mapped: this is only the first of them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub truncated: Option<bool>,
}

/// A folder directly inside another one: an island of the archipelago.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Folder {
    pub path: String,
    pub name: String,
    pub is_repo: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderListing {
    pub path: String,
    pub name: String,
    pub parent: Option<String>,
    /// The repository the folder is in (or is), if any.
    pub repo_root: Option<String>,
    pub folders: Vec<Folder>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StatusEntry {
    pub id: NodeId,
    pub path: String,
    pub status: FileStatus,
    /// For renames: the original path.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub from: Option<String>,
    /// Has changes in the index (something to unstage).
    #[serde(default)]
    pub staged: bool,
    /// Has changes in the working tree not yet staged (something to stage), untracked included.
    #[serde(default)]
    pub unstaged: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StatusReport {
    pub head: Head,
    pub entries: Vec<StatusEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HistoryOpts {
    pub since_days: u32,
    pub max_commits: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CommitInfo {
    pub sha: String,
    pub author: String,
    pub email: String,
    pub date: String,
    pub summary: String,
    /// Repo-relative paths touched by the commit (may be empty when not requested).
    pub files: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NodeHistory {
    pub churn: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub last_commit: Option<LastCommit>,
    pub top_authors: Vec<AuthorShare>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AuthorInfo {
    pub name: String,
    pub email: String,
    pub commits: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HistorySummary {
    pub since_days: u32,
    /// The window ends at the newest commit's date (so stale repos still show relative activity).
    pub window_end: String,
    pub nodes: BTreeMap<NodeId, NodeHistory>,
    pub authors: Vec<AuthorInfo>,
    pub recent_commits: Vec<CommitInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FileDetails {
    pub path: String,
    pub last_commits: Vec<CommitInfo>,
    pub blame_summary: Vec<AuthorShare>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Worktree {
    pub path: String,
    pub head: String,
    pub branch: Option<String>,
    pub is_main: bool,
    pub locked: bool,
    pub prunable: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Rename {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default, TS)]
#[ts(export)]
pub struct CompareResult {
    pub base: String,
    pub head: String,
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub modified: Vec<String>,
    pub renamed: Vec<Rename>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RefInfo {
    pub name: String,
    pub sha: String,
    /// "branch" | "remote" | "tag"
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ScanOptions {
    /// Directory names excluded from the map (vendor/build output).
    pub excluded_dirs: Vec<String>,
    /// Keep excluded dirs as small "fog" placeholders instead of hiding them.
    pub show_excluded_as_fog: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", tag = "type")]
#[ts(export)]
pub enum RepoEvent {
    /// Working-tree files changed (repo-relative paths).
    FsChanged { root: String, paths: Vec<String> },
    /// The index changed (stage/unstage).
    StatusChanged { root: String },
    /// HEAD or refs moved (commit, checkout).
    HeadChanged { root: String },
    /// Downloading a remote repository: git's current phase and, when known, its percentage.
    CloneProgress { url: String, phase: String, percent: Option<u32> },
}

/// A repository Gitlands downloaded (see `remote.rs`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RemoteRepo {
    /// The remote's address, with any credentials removed.
    pub url: String,
    /// e.g. "owner/repo".
    pub name: String,
    /// Local clone, "/" separators.
    pub path: String,
    /// When it was last fetched (RFC 3339).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LaunchArgs {
    pub path: Option<String>,
}

/// One "trade route": `from` imports `to` (`count` times). `to` is a file, or a directory for
/// languages that import whole packages (Go, Java wildcard imports).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DepEdge {
    pub from: String,
    pub to: String,
    pub count: u32,
}

/// The working tree's import graph (see `repo/deps.rs`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DepGraph {
    pub edges: Vec<DepEdge>,
    /// Source files read.
    pub files_scanned: u32,
    /// Import statements found, and how many of them point at files in the repo.
    pub imports: u32,
    pub resolved: u32,
}

/// A file's text for the read-only viewer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FileContent {
    pub path: String,
    /// The commit it was read at; None = the working tree.
    pub rev: Option<String>,
    /// None for binary files.
    pub text: Option<String>,
    pub binary: bool,
    /// Size in bytes (of the whole file, even when `truncated`).
    #[ts(type = "number")]
    pub size: u64,
    /// Only the start of a very large file is included.
    pub truncated: bool,
}

/// One file's changes as a unified diff (`git diff` output).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FileDiff {
    pub path: String,
    /// Staged changes (index vs HEAD) rather than unstaged ones (working tree vs index).
    pub staged: bool,
    pub text: String,
    pub binary: bool,
    pub truncated: bool,
}

/// A note pinned to a file or folder (see `notes.rs`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Note {
    pub id: String,
    /// Repo-relative path of the file or folder ("" = the whole island).
    pub path: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub author: Option<String>,
    /// RFC 3339.
    pub created: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub updated: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NotesFile {
    pub notes: Vec<Note>,
    /// Kept in the repo (`.gitlands/notes.json`) rather than only on this computer.
    pub shared: bool,
    /// Who's writing (git's user.name), for new notes.
    pub author: Option<String>,
}

/// What a symbol in a file is (an "interior" room's kind).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum SymbolKind {
    Class,
    Struct,
    Interface,
    Enum,
    Type,
    Impl,
    Module,
    Function,
    Method,
    Constant,
}

/// A class, function, etc. in a file, with what it contains (methods inside a class).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CodeSymbol {
    pub name: String,
    pub kind: SymbolKind,
    /// 1-based, inclusive.
    pub start_line: u32,
    pub end_line: u32,
    pub children: Vec<CodeSymbol>,
}

/// The outline of one file (see `symbols.rs`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FileSymbols {
    pub path: String,
    pub rev: Option<String>,
    /// The parser used; None when the language isn't supported (or the file is binary).
    pub language: Option<String>,
    pub lines: u32,
    pub symbols: Vec<CodeSymbol>,
}

/// The GitHub repository a local repo belongs to (from its `origin` remote).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GitHubRepo {
    pub owner: String,
    pub name: String,
    /// https://github.com/owner/name
    pub url: String,
}

/// Where a pull request's reviews stand.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PullReview {
    Approved,
    ChangesRequested,
    ReviewRequired,
}

/// The combined result of a pull request's CI checks on its latest commit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PullChecks {
    Success,
    Failure,
    Pending,
}

/// A file a pull request changes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PullFile {
    pub path: String,
    pub additions: u32,
    pub deletions: u32,
    /// "added" | "modified" | "removed" | "renamed" (and GitHub's other kinds, lowercased)
    pub change: String,
}

/// An open pull request. Review, checks and sizes need a GitHub sign-in (None without one).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PullRequest {
    pub number: u32,
    pub title: String,
    pub author: Option<String>,
    pub url: String,
    pub draft: bool,
    /// Branch it merges into, and the branch it comes from.
    pub base: String,
    pub head: String,
    pub updated_at: String,
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
    pub changed_files: Option<u32>,
    pub review: Option<PullReview>,
    pub checks: Option<PullChecks>,
    /// The files it changes (up to 100). None when not loaded yet (signed out: fetched one PR at a time).
    pub files: Option<Vec<PullFile>>,
}

/// The open pull requests of the repo's GitHub repository.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PullRequests {
    /// None: the repo has no GitHub remote.
    pub repo: Option<GitHubRepo>,
    pub pulls: Vec<PullRequest>,
    /// How we're signed in to GitHub: "token" (given by the app or editor), "env" ($GITHUB_TOKEN),
    /// "gh" (the GitHub CLI), or None (signed out: public repos only, fewer details).
    pub signed_in: Option<String>,
}
