//! The command surface shared by the Tauri app (`commands.rs`) and the HTTP serve mode
//! (`server.rs`). Every command takes the repo root explicitly so several repos
//! (worktree islands, submodules) can be open at once.

use crate::repo::{actions, compare, deps, folders, history, scan, snapshot_at, status, worktrees};
use crate::types::*;
use crate::util::{discover_root, to_slash};
use crate::watch::{self, Sink};
use anyhow::{anyhow, bail, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{OnceLock, RwLock};

static EVENT_SINK: OnceLock<Sink> = OnceLock::new();
static LAUNCH: RwLock<Option<String>> = RwLock::new(None);

pub fn set_event_sink(sink: Sink) {
    let _ = EVENT_SINK.set(sink);
}

pub fn set_launch_path(p: Option<String>) {
    *LAUNCH.write().unwrap() = p;
}

pub fn launch_args() -> LaunchArgs {
    LaunchArgs { path: LAUNCH.read().unwrap().clone() }
}

fn root_of(root: &str) -> Result<PathBuf> {
    let p = PathBuf::from(root);
    if !p.is_dir() {
        bail!("repo root not found: {root}");
    }
    Ok(p)
}

pub fn open_repo(path: &str, options: Option<ScanOptions>) -> Result<RepoSnapshot> {
    scan::open_repo(Path::new(path), &options.unwrap_or_default())
}

/// The folders directly inside `path`, and the repository it is in (if any).
pub fn list_folders(path: &str) -> Result<FolderListing> {
    folders::list_folders(Path::new(path))
}

/// Map a folder that may not be a repository.
pub fn open_folder(path: &str, options: Option<ScanOptions>) -> Result<RepoSnapshot> {
    folders::open_folder(Path::new(path), &options.unwrap_or_default())
}

pub fn get_status(root: &str) -> Result<StatusReport> {
    status::get_status(&root_of(root)?)
}

pub fn get_history(root: &str, opts: HistoryOpts) -> Result<HistorySummary> {
    history::get_history(&root_of(root)?, &opts)
}

pub fn get_timeline(root: &str, max_commits: u32) -> Result<Vec<CommitInfo>> {
    history::get_timeline(&root_of(root)?, max_commits)
}

pub fn get_file_details(root: &str, path: &str) -> Result<FileDetails> {
    history::get_file_details(&root_of(root)?, path)
}

pub fn list_worktrees(root: &str) -> Result<Vec<Worktree>> {
    worktrees::list_worktrees(&root_of(root)?)
}

pub fn compare_refs(root: &str, base: &str, head: &str) -> Result<CompareResult> {
    compare::compare_refs(&root_of(root)?, base, head)
}

pub fn list_refs(root: &str) -> Result<Vec<RefInfo>> {
    compare::list_refs(&root_of(root)?)
}

pub fn snapshot_at(root: &str, sha: &str, options: Option<ScanOptions>) -> Result<RepoSnapshot> {
    snapshot_at::snapshot_at(&root_of(root)?, sha, &options.unwrap_or_default())
}

pub fn watch_repo(root: &str) -> Result<()> {
    let sink = EVENT_SINK.get().ok_or_else(|| anyhow!("no event sink"))?.clone();
    watch::watch_repo(&root_of(root)?, sink)
}

pub fn unwatch_repo(root: &str) {
    watch::unwatch_repo(Path::new(root));
}

pub fn resolve_root(path: &str) -> Result<String> {
    Ok(to_slash(&discover_root(Path::new(path))?))
}

/// Download a repository that isn't on disk (or update an earlier download); returns its local path.
pub fn clone_remote(url: &str) -> Result<String> {
    crate::remote::clone_remote(url, EVENT_SINK.get())
}

pub fn cancel_clone() {
    crate::remote::cancel();
}

pub fn list_remotes() -> Result<Vec<RemoteRepo>> {
    crate::remote::list_remotes()
}

pub fn remove_remote(path: &str) -> Result<()> {
    crate::remote::remove_remote(path)
}

/// The import graph ("trade routes") of the working tree.
pub fn get_dependencies(root: &str, options: Option<ScanOptions>) -> Result<DepGraph> {
    deps::get_dependencies(&root_of(root)?, &options.unwrap_or_default())
}

/// Stage files or folders (`git add -A`).
pub fn stage_paths(root: &str, paths: &[String]) -> Result<()> {
    actions::stage_paths(&root_of(root)?, paths)
}

/// Unstage files or folders, keeping their working-tree changes.
pub fn unstage_paths(root: &str, paths: &[String]) -> Result<()> {
    actions::unstage_paths(&root_of(root)?, paths)
}

pub fn get_diff(root: &str, path: &str, staged: bool) -> Result<FileDiff> {
    actions::get_diff(&root_of(root)?, path, staged)
}

/// A file's text for the viewer, from the working tree or at a commit.
pub fn read_file(root: &str, path: &str, rev: Option<String>) -> Result<FileContent> {
    actions::read_file(&root_of(root)?, path, rev)
}

/// The classes, functions etc. in a file ("interior" rooms), from the working tree or at a commit.
pub fn get_symbols(root: &str, path: &str, rev: Option<String>) -> Result<FileSymbols> {
    crate::symbols::get_symbols(&root_of(root)?, path, rev)
}

/// An image from the repo as a data: URL (Markdown previews).
pub fn read_image(root: &str, path: &str, rev: Option<String>) -> Result<String> {
    actions::read_image(&root_of(root)?, path, rev)
}

pub fn load_notes(root: &str) -> Result<NotesFile> {
    crate::notes::load_notes(&root_of(root)?)
}

/// Save every note, in the repo (`shared`, to commit) or only on this computer.
pub fn save_notes(root: &str, notes: Vec<Note>, shared: bool) -> Result<()> {
    crate::notes::save_notes(&root_of(root)?, notes, shared)
}

/// Hand-written tours: the text of `.gitlands.yml` (or `.yaml`) at the repo root, if any.
/// Parsed by the UI, which also checks the stops against the map.
pub fn read_tour_file(root: &str) -> Result<Option<String>> {
    let root = root_of(root)?;
    for name in [".gitlands.yml", ".gitlands.yaml"] {
        let p = root.join(name);
        if p.is_file() {
            if std::fs::metadata(&p)?.len() > 256 * 1024 {
                bail!("{name} is too large (over 256 KB)");
            }
            return Ok(Some(std::fs::read_to_string(&p)?));
        }
    }
    Ok(None)
}

pub fn load_layout_cache(root: &str) -> Option<String> {
    crate::cache::load_layout_cache(Path::new(root))
}

pub fn save_layout_cache(root: &str, json: &str) -> Result<()> {
    crate::cache::save_layout_cache(Path::new(root), json)
}

/// Split a command template into words, honoring double quotes.
fn split_words(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut quoted = false;
    for ch in s.chars() {
        match ch {
            '"' => quoted = !quoted,
            c if c.is_whitespace() && !quoted => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Build the editor argv. Template placeholders: `{file}`, `{line}`.
pub fn editor_argv(file: &str, line: Option<u32>, template: Option<&str>) -> Vec<String> {
    let line_s = line.unwrap_or(1).to_string();
    let tpl = template
        .map(str::to_string)
        .filter(|t| !t.trim().is_empty())
        .or_else(|| std::env::var("VISUAL").ok().filter(|v| !v.is_empty()))
        .or_else(|| std::env::var("EDITOR").ok().filter(|v| !v.is_empty()))
        .unwrap_or_else(|| "code -g {file}:{line}".to_string());
    let mut words = split_words(&tpl);
    if !words.iter().any(|w| w.contains("{file}")) {
        words.push("{file}".into());
    }
    words.into_iter().map(|w| w.replace("{file}", file).replace("{line}", &line_s)).collect()
}

fn spawn_detached(argv: &[String]) -> Result<()> {
    let (prog, args) = argv.split_first().ok_or_else(|| anyhow!("empty command"))?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Go through cmd so `code.cmd`-style shims resolve; no console window.
        let mut c = Command::new("cmd");
        c.arg("/C").arg(prog).args(args).creation_flags(0x0800_0000);
        c.spawn()?;
    }
    #[cfg(not(windows))]
    {
        Command::new(prog).args(args).spawn()?;
    }
    Ok(())
}

pub fn open_in_editor(root: &str, path: &str, line: Option<u32>, editor_command: Option<String>) -> Result<()> {
    let abs = root_of(root)?.join(path);
    let argv = editor_argv(&abs.to_string_lossy(), line, editor_command.as_deref());
    spawn_detached(&argv)
}

pub fn reveal_in_file_manager(root: &str, path: &str) -> Result<()> {
    let abs = root_of(root)?.join(path);
    #[cfg(windows)]
    {
        let p = abs.to_string_lossy().replace('/', "\\");
        Command::new("explorer").arg(format!("/select,{p}")).spawn()?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg("-R").arg(&abs).spawn()?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = if abs.is_dir() { abs.clone() } else { abs.parent().map(Path::to_path_buf).unwrap_or(abs.clone()) };
        Command::new("xdg-open").arg(dir).spawn()?;
    }
    Ok(())
}

/// The open pull requests of the repo's GitHub repository (see `github.rs`).
pub fn get_pull_requests(root: &str, token: Option<String>) -> Result<PullRequests> {
    crate::github::get_pull_requests(Path::new(root), token)
}

/// The files of one pull request.
pub fn get_pull_files(root: &str, number: u32, token: Option<String>) -> Result<Vec<PullFile>> {
    crate::github::get_pull_files(Path::new(root), number, token)
}

// ---------------------------------------------------------------------------------------
// Generic dispatch (HTTP serve mode).

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Args {
    root: Option<String>,
    path: Option<String>,
    options: Option<ScanOptions>,
    opts: Option<HistoryOpts>,
    base: Option<String>,
    head: Option<String>,
    sha: Option<String>,
    max_commits: Option<u32>,
    line: Option<u32>,
    editor_command: Option<String>,
    json: Option<String>,
    url: Option<String>,
    paths: Option<Vec<String>>,
    staged: Option<bool>,
    rev: Option<String>,
    notes: Option<Vec<Note>>,
    shared: Option<bool>,
    token: Option<String>,
    number: Option<u32>,
}

fn req<T>(v: Option<T>, name: &str) -> Result<T> {
    v.ok_or_else(|| anyhow!("missing argument `{name}`"))
}

pub fn dispatch(cmd: &str, args: Value) -> Result<Value> {
    let a: Args = serde_json::from_value(if args.is_null() { json!({}) } else { args })?;
    let root = || req(a.root.clone(), "root");
    Ok(match cmd {
        "open_repo" => json!(open_repo(&req(a.path.clone(), "path")?, a.options.clone())?),
        "list_folders" => json!(list_folders(&req(a.path.clone(), "path")?)?),
        "open_folder" => json!(open_folder(&req(a.path.clone(), "path")?, a.options.clone())?),
        "resolve_root" => json!(resolve_root(&req(a.path.clone(), "path")?)?),
        "get_status" => json!(get_status(&root()?)?),
        "get_history" => json!(get_history(&root()?, req(a.opts.clone(), "opts")?)?),
        "get_timeline" => json!(get_timeline(&root()?, a.max_commits.unwrap_or(500))?),
        "get_file_details" => json!(get_file_details(&root()?, &req(a.path.clone(), "path")?)?),
        "list_worktrees" => json!(list_worktrees(&root()?)?),
        "compare_refs" => json!(compare_refs(&root()?, &req(a.base.clone(), "base")?, &req(a.head.clone(), "head")?)?),
        "list_refs" => json!(list_refs(&root()?)?),
        "snapshot_at" => json!(snapshot_at(&root()?, &req(a.sha.clone(), "sha")?, a.options.clone())?),
        "watch_repo" => json!(watch_repo(&root()?)?),
        "unwatch_repo" => {
            unwatch_repo(&root()?);
            Value::Null
        }
        "open_in_editor" => json!(open_in_editor(&root()?, &req(a.path.clone(), "path")?, a.line, a.editor_command.clone())?),
        "reveal_in_file_manager" => json!(reveal_in_file_manager(&root()?, &req(a.path.clone(), "path")?)?),
        "load_layout_cache" => json!(load_layout_cache(&root()?)),
        "save_layout_cache" => json!(save_layout_cache(&root()?, &req(a.json.clone(), "json")?)?),
        "get_launch_args" => json!(launch_args()),
        "clone_remote" => json!(clone_remote(&req(a.url.clone(), "url")?)?),
        "cancel_clone" => {
            cancel_clone();
            Value::Null
        }
        "list_remotes" => json!(list_remotes()?),
        "stage_paths" => json!(stage_paths(&root()?, &req(a.paths.clone(), "paths")?)?),
        "unstage_paths" => json!(unstage_paths(&root()?, &req(a.paths.clone(), "paths")?)?),
        "get_diff" => json!(get_diff(&root()?, &req(a.path.clone(), "path")?, a.staged.unwrap_or(false))?),
        "read_file" => json!(read_file(&root()?, &req(a.path.clone(), "path")?, a.rev.clone())?),
        "get_symbols" => json!(get_symbols(&root()?, &req(a.path.clone(), "path")?, a.rev.clone())?),
        "read_image" => json!(read_image(&root()?, &req(a.path.clone(), "path")?, a.rev.clone())?),
        "load_notes" => json!(load_notes(&root()?)?),
        "get_pull_requests" => json!(get_pull_requests(&root()?, a.token.clone())?),
        "get_pull_files" => json!(get_pull_files(&root()?, req(a.number, "number")?, a.token.clone())?),
        "save_notes" => json!(save_notes(&root()?, req(a.notes.clone(), "notes")?, a.shared.unwrap_or(false))?),
        "read_tour_file" => json!(read_tour_file(&root()?)?),
        "get_dependencies" => json!(get_dependencies(&root()?, a.options.clone())?),
        "remove_remote" => json!(remove_remote(&req(a.path.clone(), "path")?)?),
        other => bail!("unknown command `{other}`"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editor_templates() {
        assert_eq!(
            editor_argv("/r/a b.ts", Some(7), Some(r#"code -g "{file}:{line}""#)),
            vec!["code", "-g", "/r/a b.ts:7"]
        );
        assert_eq!(editor_argv("/r/a.ts", None, Some("subl")), vec!["subl", "/r/a.ts"]);
    }

    #[test]
    fn tour_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        assert_eq!(read_tour_file(root).unwrap(), None);
        std::fs::write(dir.path().join(".gitlands.yaml"), "tours: []
").unwrap();
        assert_eq!(read_tour_file(root).unwrap().as_deref(), Some("tours: []
"));
    }
}
