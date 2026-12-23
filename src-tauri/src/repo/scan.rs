//! Working-tree scan: walk the repo respecting .gitignore, never follow symlinks,
//! treat nested repos as submodules, count lines (cached by mtime+size).

use super::{build_snapshot, read_head, status, Entry};
use crate::cache::{CachedFile, ScanCache};
use crate::config::{DEFAULT_EXCLUDED_DIRS, MAX_LINE_COUNT_BYTES, MAX_LOOSE_FILES};
use crate::types::{FileStatus, NodeKind, RepoSnapshot, ScanOptions};
use crate::util::{count_lines, discover_root, to_slash};
use anyhow::Result;
use rayon::prelude::*;
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

impl Default for ScanOptions {
    fn default() -> Self {
        ScanOptions {
            excluded_dirs: DEFAULT_EXCLUDED_DIRS.iter().map(|s| s.to_string()).collect(),
            show_excluded_as_fog: false,
        }
    }
}

struct RawEntry {
    rel: String,
    kind: NodeKind,
    ignored: bool,
}

/// Walk the working tree and return leaf entries (no file contents read yet).
fn walk(root: &Path, opts: &ScanOptions) -> Vec<RawEntry> {
    let excluded: Arc<HashSet<String>> = Arc::new(opts.excluded_dirs.iter().cloned().collect());
    let pruned: Arc<Mutex<Vec<(String, NodeKind)>>> = Arc::new(Mutex::new(vec![]));
    let root_buf = root.to_path_buf();

    let mut builder = ignore::WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .ignore(false)
        .parents(false)
        .require_git(false)
        .follow_links(false)
        .sort_by_file_name(|a, b| a.cmp(b));
    {
        let excluded = excluded.clone();
        let pruned = pruned.clone();
        let fog = opts.show_excluded_as_fog;
        builder.filter_entry(move |e| {
            if e.depth() == 0 || !e.file_type().is_some_and(|t| t.is_dir()) {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            let rel = rel_path(&root_buf, e.path());
            if name == ".git" {
                return false;
            }
            if excluded.contains(name.as_ref()) {
                if fog {
                    pruned.lock().unwrap().push((rel, NodeKind::Dir));
                }
                return false;
            }
            // A nested repository (gitlink / submodule): its own island, not descended.
            if e.path().join(".git").exists() {
                pruned.lock().unwrap().push((rel, NodeKind::Submodule));
                return false;
            }
            true
        });
    }

    let limit = if root.join(".git").exists() { usize::MAX } else { MAX_LOOSE_FILES };
    let mut out = vec![];
    for entry in builder.build().flatten() {
        if out.len() >= limit {
            break;
        }
        if entry.depth() == 0 {
            continue;
        }
        let Some(ft) = entry.file_type() else { continue };
        let rel = rel_path(root, entry.path());
        if ft.is_symlink() {
            out.push(RawEntry { rel, kind: NodeKind::Symlink, ignored: false });
        } else if ft.is_file() {
            out.push(RawEntry { rel, kind: NodeKind::File, ignored: false });
        }
        // Plain dirs are created implicitly from their contents; empty dirs aren't in Git.
    }
    for (rel, kind) in pruned.lock().unwrap().drain(..) {
        out.push(RawEntry { ignored: kind == NodeKind::Dir, rel, kind });
    }
    if opts.show_excluded_as_fog {
        // Excluded dirs that are also gitignored never reach filter_entry; find them directly.
        let have: HashSet<String> = out.iter().map(|e| e.rel.clone()).collect();
        let mut dirs: HashSet<String> = HashSet::from([String::new()]);
        for e in &out {
            let mut p = e.rel.as_str();
            while let Some(i) = p.rfind('/') {
                p = &p[..i];
                if !dirs.insert(p.to_string()) {
                    break;
                }
            }
        }
        let mut fog = vec![];
        for d in dirs {
            let Ok(rd) = std::fs::read_dir(root.join(&d)) else { continue };
            for ent in rd.flatten() {
                let name = ent.file_name().to_string_lossy().to_string();
                if name == ".git" || !excluded.contains(&name) || !ent.file_type().is_ok_and(|t| t.is_dir()) {
                    continue;
                }
                let rel = if d.is_empty() { name } else { format!("{d}/{name}") };
                if !have.contains(&rel) {
                    fog.push(RawEntry { rel, kind: NodeKind::Dir, ignored: true });
                }
            }
        }
        fog.sort_by(|a, b| a.rel.cmp(&b.rel));
        out.extend(fog);
    }
    out
}

/// Repo-relative paths of the working tree's files (gitignore and excluded dirs respected).
pub fn list_files(root: &Path, opts: &ScanOptions) -> Vec<String> {
    walk(root, opts).into_iter().filter(|e| e.kind == NodeKind::File && !e.ignored).map(|e| e.rel).collect()
}

/// Files and links in a snapshot.
pub fn file_count(snap: &RepoSnapshot) -> usize {
    snap.nodes.values().filter(|n| matches!(n.kind, NodeKind::File | NodeKind::Symlink)).count()
}

fn rel_path(root: &Path, p: &Path) -> String {
    to_slash(p.strip_prefix(root).unwrap_or(p))
}

fn mtime_ns(md: &std::fs::Metadata) -> u128 {
    md.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

/// Read size and line count for one file, using the cache when mtime+size match.
fn measure(abs: &Path, rel: &str, cache: &HashMap<String, CachedFile>) -> (u64, Option<u64>, Option<CachedFile>) {
    let Ok(md) = std::fs::symlink_metadata(abs) else { return (0, None, None) };
    let size = md.len();
    let mtime = mtime_ns(&md);
    if let Some(c) = cache.get(rel) {
        if c.mtime_ns == mtime && c.size == size && mtime != 0 {
            return (size, c.lines, Some(*c));
        }
    }
    let lines = if size > MAX_LINE_COUNT_BYTES {
        None
    } else {
        let mut buf = Vec::with_capacity(size as usize);
        match std::fs::File::open(abs).and_then(|mut f| f.read_to_end(&mut buf)) {
            Ok(_) => count_lines(&buf),
            Err(_) => None,
        }
    };
    let c = CachedFile { mtime_ns: mtime, size, lines };
    (size, lines, Some(c))
}

/// Fast scan of the working tree (no history). Status is merged in: statuses are cheap and
/// deleted-but-tracked files must exist as nodes so the map keeps them as "for sale" ghosts.
pub fn open_repo(path: &Path, opts: &ScanOptions) -> Result<RepoSnapshot> {
    let root = discover_root(path)?;
    // Non-fatal: an unborn/odd repo still gets a map.
    let report = status::get_status(&root).ok();
    let ghosts = report
        .as_ref()
        .map(|r| ghost_entries(&status::deleted_paths(r), opts))
        .unwrap_or_default();
    let mut snap = scan_root(&root, opts, true, ghosts)?;
    if let Some(report) = report {
        snap.head = report.head.clone();
        status::apply_to_snapshot(&mut snap, &report);
    }
    Ok(snap)
}

/// Scan only (no status). `use_cache` reuses line counts of unchanged files.
pub fn scan_root(root: &Path, opts: &ScanOptions, use_cache: bool, extra: Vec<Entry>) -> Result<RepoSnapshot> {
    let raw = walk(root, opts);
    let cache = if use_cache { ScanCache::load(root) } else { ScanCache::default() };

    let measured: Vec<(Entry, Option<(String, CachedFile)>)> = raw
        .par_iter()
        .map(|r| match r.kind {
            NodeKind::File => {
                let (bytes, lines, c) = measure(&root.join(&r.rel), &r.rel, &cache.files);
                let mut e = Entry::file(r.rel.clone(), bytes, lines);
                e.binary = lines.is_none();
                (e, c.map(|c| (r.rel.clone(), c)))
            }
            kind => (
                Entry {
                    path: r.rel.clone(),
                    kind,
                    bytes: 0,
                    lines: None,
                    binary: false,
                    ignored: r.ignored,
                    status: None,
                },
                None,
            ),
        })
        .collect();

    let mut new_cache = ScanCache::default();
    let mut entries = Vec::with_capacity(measured.len());
    for (e, c) in measured {
        if let Some((k, v)) = c {
            new_cache.files.insert(k, v);
        }
        entries.push(e);
    }
    if use_cache {
        new_cache.save(root);
    }
    let known: HashSet<String> = entries.iter().map(|e| e.path.clone()).collect();
    entries.extend(extra.into_iter().filter(|e| !known.contains(&e.path)));

    let root_s = to_slash(root);
    let root_name = root.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| root_s.clone());
    Ok(build_snapshot(&root_s, &root_name, read_head(root), entries))
}

/// Ghost nodes for deleted-but-tracked files (skipping ones inside excluded dirs).
pub fn ghost_entries(paths: &[String], opts: &ScanOptions) -> Vec<Entry> {
    paths
        .iter()
        .filter(|p| !p.split('/').any(|seg| opts.excluded_dirs.iter().any(|x| x == seg)))
        .map(|p| {
            let mut e = Entry::file(p.clone(), 0, Some(0));
            e.binary = false;
            e.status = Some(FileStatus::Deleted);
            e
        })
        .collect()
}
