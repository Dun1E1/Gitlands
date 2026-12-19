//! Fixture-based tests. Fixtures are built by `scripts/make-fixtures.sh` (needs bash + git).
//! Tests that mutate a repo build a private copy in a temp dir.

use gitlands_lib::api;
use gitlands_lib::repo::{compare, history, scan, snapshot_at, status, worktrees};
use gitlands_lib::types::{FileStatus, HistoryOpts, NodeKind, RepoSnapshot, ScanOptions};
use gitlands_lib::util::node_id;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

static BUILD_LOCK: Mutex<()> = Mutex::new(());

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
}

fn make_fixtures(out: &Path, which: &[&str]) {
    let script = repo_root().join("scripts/make-fixtures.sh");
    // On Windows `pnpm test:rust` sets GITLANDS_BASH to Git Bash; a bare `bash` would be WSL's.
    let bash = std::env::var_os("GITLANDS_BASH").unwrap_or_else(|| "bash".into());
    let status = Command::new(bash)
        .arg(script)
        .arg("--out")
        .arg(out)
        .args(which)
        .status()
        .expect("bash is required to build fixtures");
    assert!(status.success(), "make-fixtures.sh failed");
}

/// Shared read-only fixtures in `<repo>/fixtures` (built on demand).
fn shared(name: &str) -> PathBuf {
    let _g = BUILD_LOCK.lock().unwrap();
    let dir = repo_root().join("fixtures");
    if !dir.join(name).join(".git").exists() {
        let mut which = vec![name];
        if name == "medium" && !dir.join("sketch/.git").exists() {
            which.insert(0, "sketch");
        }
        make_fixtures(&dir, &which);
    }
    dir.join(name)
}

/// A private, mutable sketch fixture.
fn private_sketch() -> (tempfile::TempDir, PathBuf) {
    let tmp = tempfile::tempdir().unwrap();
    make_fixtures(tmp.path(), &["sketch"]);
    let p = tmp.path().join("sketch");
    (tmp, p)
}

fn node<'a>(s: &'a RepoSnapshot, path: &str) -> &'a gitlands_lib::types::MapNode {
    s.nodes.get(&node_id(path)).unwrap_or_else(|| panic!("missing node {path:?}"))
}

fn opts() -> ScanOptions {
    ScanOptions::default()
}

#[test]
fn sketch_tree_and_statuses() {
    let snap = scan::open_repo(&shared("sketch"), &opts()).unwrap();
    let paths: Vec<&str> = {
        let mut v: Vec<&str> = snap.nodes.values().map(|n| n.path.as_str()).collect();
        v.sort();
        v
    };
    assert_eq!(
        paths,
        vec!["", "A", "A/B", "A/B/notes.md", "A/C", "A/C/D", "A/C/D/F", "A/C/D/F/f.ts", "A/C/E", "A/C/E/e.ts", "A/C/E/scratch.ts"]
    );
    assert_eq!(node(&snap, "A").children, vec![node_id("A/B"), node_id("A/C")]);
    assert_eq!(node(&snap, "A/C").children, vec![node_id("A/C/D"), node_id("A/C/E")]);
    assert_eq!(node(&snap, "A/C/D").children, vec![node_id("A/C/D/F")]);
    assert_eq!(node(&snap, "A/C/D/F/f.ts").status, Some(FileStatus::Modified));
    assert_eq!(node(&snap, "A/B/notes.md").status, Some(FileStatus::Staged));
    assert_eq!(node(&snap, "A/C/E/scratch.ts").status, Some(FileStatus::Untracked));
    assert_eq!(node(&snap, "A/C/E/e.ts").status, Some(FileStatus::Clean));
    assert_eq!(node(&snap, "A/C/E/e.ts").lines, Some(2));
    assert_eq!(node(&snap, "").file_count, 4);
    assert_eq!(snap.head.branch.as_deref(), Some("main"));
    assert_eq!(snap.head.sha.len(), 40);
}

#[test]
fn medium_respects_gitignore_and_finds_submodule() {
    let snap = scan::open_repo(&shared("medium"), &opts()).unwrap();
    assert!(!snap.nodes.contains_key(&node_id("dist")), "gitignored dir must be hidden");
    assert!(!snap.nodes.contains_key(&node_id("node_modules")), "vendor dir must be hidden");
    assert!(!snap.nodes.values().any(|n| n.path.starts_with(".git/") || n.path == ".git"));
    assert_eq!(node(&snap, "libs/sketch").kind, NodeKind::Submodule);
    assert!(node(&snap, "").file_count > 1500);
    // Fog mode keeps excluded dirs as placeholders.
    let fog = scan::open_repo(&shared("medium"), &ScanOptions { show_excluded_as_fog: true, ..opts() }).unwrap();
    assert_eq!(node(&fog, "node_modules").ignored, Some(true));
    assert!(node(&fog, "node_modules").children.is_empty());
}

#[test]
fn medium_scans_fast() {
    let root = shared("medium");
    scan::open_repo(&root, &opts()).unwrap(); // warm the line cache
    let t = std::time::Instant::now();
    scan::open_repo(&root, &opts()).unwrap();
    let ms = t.elapsed().as_millis();
    let budget = if cfg!(debug_assertions) { 1500 } else { 500 };
    assert!(ms < budget, "medium scan took {ms} ms (budget {budget} ms)");
}

#[test]
fn deleted_files_become_ghost_nodes() {
    let (_tmp, root) = private_sketch();
    std::fs::remove_file(root.join("A/C/E/e.ts")).unwrap();
    let snap = scan::open_repo(&root, &opts()).unwrap();
    let ghost = node(&snap, "A/C/E/e.ts");
    assert_eq!(ghost.status, Some(FileStatus::Deleted));
    let report = status::get_status(&root).unwrap();
    assert!(report.entries.iter().any(|e| e.path == "A/C/E/e.ts" && e.status == FileStatus::Deleted));
}

#[test]
fn symlinks_are_not_followed() {
    let (_tmp, root) = private_sketch();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("secret.txt"), "x").unwrap();
    #[cfg(unix)]
    let made = std::os::unix::fs::symlink(outside.path(), root.join("A/link")).is_ok();
    #[cfg(windows)]
    let made = std::os::windows::fs::symlink_dir(outside.path(), root.join("A/link")).is_ok();
    if !made {
        eprintln!("skipping: cannot create symlinks here (Windows without developer mode)");
        return;
    }
    let snap = scan::open_repo(&root, &opts()).unwrap();
    assert_eq!(node(&snap, "A/link").kind, NodeKind::Symlink);
    assert!(!snap.nodes.contains_key(&node_id("A/link/secret.txt")));
}

#[test]
fn history_aggregates_authors_and_churn() {
    let h = history::get_history(&shared("sketch"), &HistoryOpts { since_days: 30, max_commits: 100 }).unwrap();
    assert_eq!(h.recent_commits.len(), 3);
    assert_eq!(h.authors.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), vec!["Alice Example", "Bob Example"]);
    let e = &h.nodes[&node_id("A/C/E/e.ts")];
    assert_eq!(e.churn, 2);
    assert_eq!(e.top_authors[0].name, "Alice Example");
    assert_eq!(h.nodes[&node_id("A/C/D/F/f.ts")].top_authors[0].name, "Bob Example");
    assert_eq!(h.nodes[&node_id("A")].churn, 3);

    let m = history::get_history(&shared("medium"), &HistoryOpts { since_days: 30, max_commits: 2000 }).unwrap();
    assert_eq!(m.authors.len(), 3);
    let tl = history::get_timeline(&shared("medium"), 500).unwrap();
    assert!(tl.len() >= 25);
    assert!(tl.first().unwrap().date < tl.last().unwrap().date, "timeline is oldest first");
}

#[test]
fn file_details_have_commits_and_blame() {
    let d = history::get_file_details(&shared("sketch"), "A/C/E/e.ts").unwrap();
    assert_eq!(d.last_commits.len(), 2);
    assert_eq!(d.blame_summary[0].name, "Alice Example");
    assert!((d.blame_summary[0].share - 1.0).abs() < 1e-9);
}

#[test]
fn compare_main_and_feature() {
    let r = compare::compare_refs(&shared("sketch"), "main", "feature").unwrap();
    assert_eq!(r.added, vec!["A/C/G/g.ts"]);
    assert_eq!(r.modified, vec!["A/C/E/e.ts"]);
    assert!(r.removed.is_empty());
    let refs = compare::list_refs(&shared("sketch")).unwrap();
    assert!(refs.iter().any(|r| r.name == "feature" && r.kind == "branch"));
}

#[test]
fn tree_at_commit_matches_scan_line_counting() {
    let root = shared("sketch");
    let first = snapshot_at::snapshot_at(&root, "HEAD~2", &opts()).unwrap();
    assert!(first.at_commit.is_some());
    assert!(first.nodes.contains_key(&node_id("A/C/E/e.ts")));
    assert!(!first.nodes.contains_key(&node_id("A/C/D/F/f.ts")), "F arrives in the 2nd commit");
    assert_eq!(node(&first, "A/C/E/e.ts").lines, Some(1));
    let head = snapshot_at::snapshot_at(&root, "HEAD", &opts()).unwrap();
    let live = scan::open_repo(&root, &opts()).unwrap();
    // e.ts is clean, so the committed blob and the working file agree.
    assert_eq!(node(&head, "A/C/E/e.ts").lines, node(&live, "A/C/E/e.ts").lines);
    assert_eq!(node(&head, "A/C/E/e.ts").bytes, node(&live, "A/C/E/e.ts").bytes);
    // Medium: a commit tree in the middle of history.
    let mid = snapshot_at::snapshot_at(&shared("medium"), "HEAD~12", &opts()).unwrap();
    assert!(node(&mid, "").file_count > 100);
}

#[test]
fn worktrees_are_listed() {
    let v = worktrees::list_worktrees(&shared("sketch")).unwrap();
    assert_eq!(v.len(), 2);
    assert!(v[0].is_main);
    assert_eq!(v[0].branch.as_deref(), Some("main"));
    assert_eq!(v[1].branch.as_deref(), Some("feature"));
}

#[test]
fn dispatch_round_trip() {
    let root = shared("sketch");
    let snap = api::dispatch("open_repo", serde_json::json!({ "path": root.to_string_lossy() })).unwrap();
    let root_s = snap["root"].as_str().unwrap().to_string();
    assert_eq!(snap["rootId"], node_id(""));
    let st = api::dispatch("get_status", serde_json::json!({ "root": root_s })).unwrap();
    assert_eq!(st["entries"].as_array().unwrap().len(), 3);
    assert!(api::dispatch("nope", serde_json::Value::Null).is_err());
}

#[test]
fn watcher_reports_edits() {
    use gitlands_lib::types::RepoEvent;
    let (_tmp, root) = private_sketch();
    let root = gitlands_lib::util::dunce_canonicalize(&root).unwrap();
    let (tx, rx) = std::sync::mpsc::channel::<RepoEvent>();
    let tx = Mutex::new(tx);
    gitlands_lib::watch::watch_repo(&root, std::sync::Arc::new(move |e| {
        let _ = tx.lock().unwrap().send(e);
    }))
    .unwrap();
    std::thread::sleep(std::time::Duration::from_millis(200));
    std::fs::write(root.join("A/C/E/e.ts"), "export const e = 99;\n").unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(1);
    let mut seen = false;
    while let Some(left) = deadline.checked_duration_since(std::time::Instant::now()) {
        match rx.recv_timeout(left) {
            Ok(RepoEvent::FsChanged { paths, .. }) if paths.iter().any(|p| p == "A/C/E/e.ts") => {
                seen = true;
                break;
            }
            Ok(_) => continue,
            Err(_) => break,
        }
    }
    gitlands_lib::watch::unwatch_repo(&root);
    assert!(seen, "fs_changed for e.ts within 1 s");
}

/// Reading the repo (as every rescan does) must not look like a change, or rescans loop forever.
#[test]
fn watcher_ignores_reads() {
    use gitlands_lib::types::RepoEvent;
    let (_tmp, root) = private_sketch();
    let root = gitlands_lib::util::dunce_canonicalize(&root).unwrap();
    let (tx, rx) = std::sync::mpsc::channel::<RepoEvent>();
    let tx = Mutex::new(tx);
    gitlands_lib::watch::watch_repo(&root, std::sync::Arc::new(move |e| {
        let _ = tx.lock().unwrap().send(e);
    }))
    .unwrap();
    std::thread::sleep(std::time::Duration::from_millis(300));
    while rx.try_recv().is_ok() {}
    // What a rescan does: read every file, HEAD and the refs, and run read-only git commands.
    for p in ["A/C/E/e.ts", "A/C/D/F/f.ts", "A/B/notes.md", ".git/HEAD", ".git/config"] {
        let _ = std::fs::read(root.join(p)).unwrap();
    }
    let _ = scan::open_repo(&root, &opts()).unwrap();
    let _ = history::get_timeline(&root, 50).unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(1200);
    let mut events = vec![];
    while let Some(left) = deadline.checked_duration_since(std::time::Instant::now()) {
        match rx.recv_timeout(left) {
            Ok(e) => events.push(e),
            Err(_) => break,
        }
    }
    gitlands_lib::watch::unwatch_repo(&root);
    let loud: Vec<_> = events.iter().filter(|e| !matches!(e, RepoEvent::StatusChanged { .. })).collect();
    assert!(loud.is_empty(), "reads produced change events: {loud:?}");
}

#[test]
fn remote_repos_clone_update_list_and_remove() {
    use gitlands_lib::remote;
    let (_src_tmp, src) = private_sketch();
    let cache = tempfile::tempdir().unwrap();
    std::env::set_var("GITLANDS_REMOTES_DIR", cache.path());
    let url = format!("file:///{}", gitlands_lib::util::to_slash(&src).trim_start_matches('/'));

    // First open: a fresh clone with the committed tree (local edits in the source don't travel).
    let local = remote::clone_remote(&url, None).unwrap();
    assert!(Path::new(&local).join(".git").is_dir());
    assert!(!local.ends_with(".partial"));
    let snap = scan::open_repo(Path::new(&local), &opts()).unwrap();
    assert!(snap.nodes.contains_key(&node_id("A/C/D/F/f.ts")));
    assert!(!snap.nodes.contains_key(&node_id("A/C/E/scratch.ts")), "untracked files aren't cloned");

    // Second open: fetches new upstream commits into the same folder, on a real branch.
    std::fs::write(src.join("A/new.ts"), "export const n = 1;
").unwrap();
    let git = |args: &[&str]| assert!(Command::new("git").current_dir(&src).args(args).status().unwrap().success());
    git(&["add", "A/new.ts"]);
    git(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "add new"]);
    assert_eq!(remote::clone_remote(&url, None).unwrap(), local);
    assert!(Path::new(&local).join("A/new.ts").is_file());
    let branch = gitlands_lib::util::git(Path::new(&local), &["branch", "--show-current"]).unwrap();
    assert!(!branch.trim().is_empty(), "should be on a branch, not detached");

    let listed = remote::list_remotes().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].path, local);
    assert!(listed[0].name.ends_with("sketch"));

    // Only folders inside the remotes cache can be removed.
    assert!(remote::remove_remote(&gitlands_lib::util::to_slash(&src)).is_err());
    remote::remove_remote(&local).unwrap();
    assert!(!Path::new(&local).exists());
    assert!(remote::list_remotes().unwrap().is_empty());

    // Bad addresses fail with a readable message, and leave nothing behind.
    let missing = format!("{url}-missing");
    let err = remote::clone_remote(&missing, None).unwrap_err().to_string();
    assert!(err.contains("Couldn't"), "{err}");
    assert!(remote::list_remotes().unwrap().is_empty());
    std::env::remove_var("GITLANDS_REMOTES_DIR");
}
