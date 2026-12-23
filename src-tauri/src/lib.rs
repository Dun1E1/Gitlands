//! Gitlands core: repo model (scan/status/history/worktrees/compare), file watching,
//! cache, and the Tauri app shell.

pub mod api;
pub mod cache;
pub mod cli;
#[cfg(feature = "gui")]
pub mod commands;
pub mod config;
pub mod github;
pub mod notes;
pub mod remote;
pub mod repo;
pub mod server;
pub mod symbols;
pub mod types;
pub mod util;
pub mod watch;

#[cfg(feature = "gui")]
use std::sync::Arc;
#[cfg(feature = "gui")]
use tauri::Emitter;

/// Start the desktop app. `launch_path` is the repo to open on startup (from the CLI).
#[cfg(feature = "gui")]
pub fn run(launch_path: Option<String>) {
    api::set_launch_path(launch_path);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            api::set_event_sink(Arc::new(move |ev: types::RepoEvent| {
                let name = match &ev {
                    types::RepoEvent::FsChanged { .. } => "fs_changed",
                    types::RepoEvent::StatusChanged { .. } => "status_changed",
                    types::RepoEvent::HeadChanged { .. } => "head_changed",
                    types::RepoEvent::CloneProgress { .. } => "clone_progress",
                };
                let _ = handle.emit(name, &ev);
            }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::open_repo,
            commands::list_folders,
            commands::open_folder,
            commands::resolve_root,
            commands::get_status,
            commands::get_history,
            commands::get_timeline,
            commands::get_file_details,
            commands::list_worktrees,
            commands::compare_refs,
            commands::list_refs,
            commands::snapshot_at,
            commands::watch_repo,
            commands::unwatch_repo,
            commands::open_in_editor,
            commands::reveal_in_file_manager,
            commands::load_layout_cache,
            commands::save_layout_cache,
            commands::get_launch_args,
            commands::clone_remote,
            commands::cancel_clone,
            commands::list_remotes,
            commands::remove_remote,
            commands::get_dependencies,
            commands::read_tour_file,
            commands::stage_paths,
            commands::unstage_paths,
            commands::get_diff,
            commands::read_file,
            commands::get_symbols,
            commands::read_image,
            commands::load_notes,
            commands::save_notes,
            commands::get_pull_requests,
            commands::get_pull_files,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Gitlands");
}
