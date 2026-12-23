//! Repository model: scanning, status, history, worktrees, compare and trees at commits.

pub mod compare;
pub mod actions;
pub mod deps;
pub mod folders;
pub mod history;
pub mod scan;
pub mod snapshot_at;
pub mod status;
pub mod worktrees;

use crate::config::DOMINANT_LANGUAGE_SHARE;
use crate::types::{FileStatus, Head, MapNode, NodeKind, RepoSnapshot};
use crate::util::{file_name, language_for, node_id, now_iso, parent_path};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

/// One leaf entry (file, symlink, submodule or fog dir) produced by a scan or a tree walk.
#[derive(Debug, Clone)]
pub struct Entry {
    pub path: String,
    pub kind: NodeKind,
    pub bytes: u64,
    pub lines: Option<u64>,
    pub binary: bool,
    /// Excluded dir kept as a "fog" placeholder.
    pub ignored: bool,
    pub status: Option<FileStatus>,
}

impl Entry {
    pub fn file(path: impl Into<String>, bytes: u64, lines: Option<u64>) -> Self {
        Entry {
            path: path.into(),
            kind: NodeKind::File,
            bytes,
            lines,
            binary: lines.is_none(),
            ignored: false,
            status: None,
        }
    }
}

/// Build a full snapshot from leaf entries: creates ancestor dirs, links children (sorted
/// by name), and aggregates bytes / file counts / dominant language bottom-up.
pub fn build_snapshot(root_abs: &str, root_name: &str, head: Head, entries: Vec<Entry>) -> RepoSnapshot {
    let mut nodes: BTreeMap<String, MapNode> = BTreeMap::new();
    let root_id = node_id("");
    nodes.insert(root_id.clone(), dir_node("", root_name, None));

    for e in entries {
        if e.path.is_empty() {
            continue;
        }
        ensure_dirs(&mut nodes, parent_path(&e.path).unwrap_or(""));
        let id = node_id(&e.path);
        let parent = parent_path(&e.path).map(node_id);
        let is_dir_like = e.ignored && e.kind == NodeKind::Dir;
        let language = if e.kind == NodeKind::File {
            language_for(file_name(&e.path)).map(str::to_string)
        } else {
            None
        };
        let node = MapNode {
            id: id.clone(),
            path: e.path.clone(),
            name: file_name(&e.path).to_string(),
            kind: e.kind,
            parent,
            children: vec![],
            bytes: e.bytes,
            lines: e.lines,
            file_count: if is_dir_like { 0 } else { 1 },
            language,
            status: e.status,
            last_commit: None,
            churn30d: None,
            top_authors: None,
            ignored: e.ignored.then_some(true),
            binary: (e.kind == NodeKind::File && e.binary).then_some(true),
        };
        nodes.insert(id, node);
    }

    // Link children.
    let mut children: HashMap<String, Vec<(String, String)>> = HashMap::new();
    for n in nodes.values() {
        if let Some(p) = &n.parent {
            children.entry(p.clone()).or_default().push((n.name.clone(), n.id.clone()));
        }
    }
    for (pid, mut kids) in children {
        kids.sort();
        if let Some(p) = nodes.get_mut(&pid) {
            p.children = kids.into_iter().map(|(_, id)| id).collect();
        }
    }

    aggregate(&mut nodes, &root_id);

    RepoSnapshot {
        root: root_abs.to_string(),
        head,
        nodes,
        root_id,
        scanned_at: now_iso(),
        at_commit: None,
        truncated: None,
    }
}

fn dir_node(path: &str, name: &str, parent: Option<String>) -> MapNode {
    MapNode {
        id: node_id(path),
        path: path.to_string(),
        name: name.to_string(),
        kind: NodeKind::Dir,
        parent,
        children: vec![],
        bytes: 0,
        lines: None,
        file_count: 0,
        language: None,
        status: None,
        last_commit: None,
        churn30d: None,
        top_authors: None,
        ignored: None,
        binary: None,
    }
}

fn ensure_dirs(nodes: &mut BTreeMap<String, MapNode>, dir: &str) {
    if dir.is_empty() {
        return;
    }
    let id = node_id(dir);
    if nodes.contains_key(&id) {
        return;
    }
    let parent = parent_path(dir).unwrap_or("");
    ensure_dirs(nodes, parent);
    nodes.insert(id, dir_node(dir, file_name(dir), Some(node_id(parent))));
}

/// Weight used to pick a dominant language (lines, or bytes/40 for unknown).
fn lang_weight(n: &MapNode) -> f64 {
    n.lines.map(|l| l as f64).unwrap_or(n.bytes as f64 / 40.0).max(1.0)
}

/// Languages that don't define a biome on their own.
fn is_neutral_language(l: &str) -> bool {
    matches!(l, "Lockfile" | "Image" | "Font" | "Media")
}

/// Returns the per-language weights of the subtree.
fn aggregate(nodes: &mut BTreeMap<String, MapNode>, id: &str) -> HashMap<String, f64> {
    let Some(node) = nodes.get(id) else { return HashMap::new() };
    if node.kind != NodeKind::Dir || node.ignored == Some(true) {
        let mut m = HashMap::new();
        if let Some(l) = &node.language {
            if !is_neutral_language(l) {
                m.insert(l.clone(), lang_weight(node));
            }
        }
        return m;
    }
    let kids = node.children.clone();
    let mut bytes = 0u64;
    let mut count = 0u32;
    let mut langs: HashMap<String, f64> = HashMap::new();
    for k in &kids {
        for (l, w) in aggregate(nodes, k) {
            *langs.entry(l).or_default() += w;
        }
        if let Some(c) = nodes.get(k) {
            bytes += c.bytes;
            count += c.file_count;
        }
    }
    let total: f64 = langs.values().sum();
    let mut best: Option<(&String, f64)> = None;
    for (l, w) in &langs {
        // Ties broken by name for determinism.
        if best.is_none_or(|(bl, bw)| *w > bw || (*w == bw && l < bl)) {
            best = Some((l, *w));
        }
    }
    let language = match best {
        Some((l, w)) if total > 0.0 && w / total >= DOMINANT_LANGUAGE_SHARE => Some(l.clone()),
        Some(_) => Some("Mixed".to_string()),
        None => None,
    };
    if let Some(n) = nodes.get_mut(id) {
        n.bytes = bytes;
        n.file_count = count;
        n.language = language;
    }
    langs
}

/// HEAD branch and sha (sha is "" in an empty repo).
pub fn read_head(root: &Path) -> Head {
    if let Ok(repo) = gix::open(root) {
        let branch = repo
            .head_name()
            .ok()
            .flatten()
            .map(|n| n.shorten().to_string());
        let sha = repo.head_id().map(|id| id.to_string()).unwrap_or_default();
        return Head { branch, sha };
    }
    let sha = crate::util::git_opt(root, &["rev-parse", "HEAD"]).unwrap_or_default().trim().to_string();
    let branch = crate::util::git_opt(root, &["symbolic-ref", "--short", "-q", "HEAD"])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    Head { branch, sha }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_nested_dirs_and_aggregates() {
        let snap = build_snapshot(
            "/r",
            "r",
            Head { branch: Some("main".into()), sha: "x".into() },
            vec![
                Entry::file("A/B/b.ts", 10, Some(3)),
                Entry::file("A/C/D/F/f.ts", 20, Some(5)),
                Entry::file("A/C/E/e.md", 30, Some(2)),
            ],
        );
        let a = &snap.nodes[&node_id("A")];
        assert_eq!(a.kind, NodeKind::Dir);
        assert_eq!(a.file_count, 3);
        assert_eq!(a.bytes, 60);
        assert_eq!(a.language.as_deref(), Some("TypeScript"));
        let c = &snap.nodes[&node_id("A/C")];
        assert_eq!(c.children, vec![node_id("A/C/D"), node_id("A/C/E")]);
        assert_eq!(snap.nodes[&snap.root_id].children, vec![node_id("A")]);
    }
}
