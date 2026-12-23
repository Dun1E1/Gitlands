//! Tauri commands: thin async wrappers over `api.rs` (work runs off the main thread).

use crate::api;
use crate::types::*;

type R<T> = Result<T, String>;

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> anyhow::Result<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn open_repo(path: String, options: Option<ScanOptions>) -> R<RepoSnapshot> {
    blocking(move || api::open_repo(&path, options)).await
}

#[tauri::command]
pub async fn list_folders(path: String) -> R<FolderListing> {
    blocking(move || api::list_folders(&path)).await
}

#[tauri::command]
pub async fn open_folder(path: String, options: Option<ScanOptions>) -> R<RepoSnapshot> {
    blocking(move || api::open_folder(&path, options)).await
}

#[tauri::command]
pub async fn resolve_root(path: String) -> R<String> {
    blocking(move || api::resolve_root(&path)).await
}

#[tauri::command]
pub async fn get_status(root: String) -> R<StatusReport> {
    blocking(move || api::get_status(&root)).await
}

#[tauri::command]
pub async fn get_history(root: String, opts: HistoryOpts) -> R<HistorySummary> {
    blocking(move || api::get_history(&root, opts)).await
}

#[tauri::command]
pub async fn get_timeline(root: String, max_commits: u32) -> R<Vec<CommitInfo>> {
    blocking(move || api::get_timeline(&root, max_commits)).await
}

#[tauri::command]
pub async fn get_file_details(root: String, path: String) -> R<FileDetails> {
    blocking(move || api::get_file_details(&root, &path)).await
}

#[tauri::command]
pub async fn list_worktrees(root: String) -> R<Vec<Worktree>> {
    blocking(move || api::list_worktrees(&root)).await
}

#[tauri::command]
pub async fn compare_refs(root: String, base: String, head: String) -> R<CompareResult> {
    blocking(move || api::compare_refs(&root, &base, &head)).await
}

#[tauri::command]
pub async fn list_refs(root: String) -> R<Vec<RefInfo>> {
    blocking(move || api::list_refs(&root)).await
}

#[tauri::command]
pub async fn snapshot_at(root: String, sha: String, options: Option<ScanOptions>) -> R<RepoSnapshot> {
    blocking(move || api::snapshot_at(&root, &sha, options)).await
}

#[tauri::command]
pub async fn watch_repo(root: String) -> R<()> {
    blocking(move || api::watch_repo(&root)).await
}

#[tauri::command]
pub async fn unwatch_repo(root: String) -> R<()> {
    blocking(move || {
        api::unwatch_repo(&root);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn open_in_editor(root: String, path: String, line: Option<u32>, editor_command: Option<String>) -> R<()> {
    blocking(move || api::open_in_editor(&root, &path, line, editor_command)).await
}

#[tauri::command]
pub async fn reveal_in_file_manager(root: String, path: String) -> R<()> {
    blocking(move || api::reveal_in_file_manager(&root, &path)).await
}

#[tauri::command]
pub async fn load_layout_cache(root: String) -> R<Option<String>> {
    blocking(move || Ok(api::load_layout_cache(&root))).await
}

#[tauri::command]
pub async fn save_layout_cache(root: String, json: String) -> R<()> {
    blocking(move || api::save_layout_cache(&root, &json)).await
}

#[tauri::command]
pub async fn clone_remote(url: String) -> R<String> {
    blocking(move || api::clone_remote(&url)).await
}

#[tauri::command]
pub fn cancel_clone() {
    api::cancel_clone();
}

#[tauri::command]
pub async fn list_remotes() -> R<Vec<RemoteRepo>> {
    blocking(api::list_remotes).await
}

#[tauri::command]
pub async fn remove_remote(path: String) -> R<()> {
    blocking(move || api::remove_remote(&path)).await
}

#[tauri::command]
pub async fn stage_paths(root: String, paths: Vec<String>) -> R<()> {
    blocking(move || api::stage_paths(&root, &paths)).await
}

#[tauri::command]
pub async fn unstage_paths(root: String, paths: Vec<String>) -> R<()> {
    blocking(move || api::unstage_paths(&root, &paths)).await
}

#[tauri::command]
pub async fn get_diff(root: String, path: String, staged: bool) -> R<FileDiff> {
    blocking(move || api::get_diff(&root, &path, staged)).await
}

#[tauri::command]
pub async fn read_file(root: String, path: String, rev: Option<String>) -> R<FileContent> {
    blocking(move || api::read_file(&root, &path, rev)).await
}

#[tauri::command]
pub async fn get_symbols(root: String, path: String, rev: Option<String>) -> R<FileSymbols> {
    blocking(move || api::get_symbols(&root, &path, rev)).await
}

#[tauri::command]
pub async fn read_image(root: String, path: String, rev: Option<String>) -> R<String> {
    blocking(move || api::read_image(&root, &path, rev)).await
}

#[tauri::command]
pub async fn load_notes(root: String) -> R<NotesFile> {
    blocking(move || api::load_notes(&root)).await
}

#[tauri::command]
pub async fn save_notes(root: String, notes: Vec<Note>, shared: bool) -> R<()> {
    blocking(move || api::save_notes(&root, notes, shared)).await
}

#[tauri::command]
pub async fn read_tour_file(root: String) -> R<Option<String>> {
    blocking(move || api::read_tour_file(&root)).await
}

#[tauri::command]
pub async fn get_dependencies(root: String, options: Option<ScanOptions>) -> R<DepGraph> {
    blocking(move || api::get_dependencies(&root, options)).await
}

#[tauri::command]
pub fn get_launch_args() -> LaunchArgs {
    api::launch_args()
}

#[tauri::command]
pub async fn get_pull_requests(root: String, token: Option<String>) -> R<PullRequests> {
    blocking(move || api::get_pull_requests(&root, token)).await
}

#[tauri::command]
pub async fn get_pull_files(root: String, number: u32, token: Option<String>) -> R<Vec<PullFile>> {
    blocking(move || api::get_pull_files(&root, number, token)).await
}
