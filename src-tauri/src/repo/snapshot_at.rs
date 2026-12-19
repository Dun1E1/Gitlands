//! The tree at a commit (time travel, compare), read with gitoxide. Blob sizes and line
//! counts are cached by object id, so scrubbing through history re-reads only new blobs.

use super::{build_snapshot, Entry};
use crate::config::MAX_LINE_COUNT_BYTES;
use crate::types::{Head, NodeKind, RepoSnapshot, ScanOptions};
use crate::util::{count_lines, to_slash};
use anyhow::{Context, Result};
use gix::ObjectId;
use rayon::prelude::*;
use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::sync::{LazyLock, Mutex};

/// A blob's size in bytes and its line count (None for binary).
type BlobSize = (u64, Option<u64>);

static BLOB_CACHE: LazyLock<Mutex<HashMap<ObjectId, BlobSize>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn measure_blob(repo: &gix::Repository, oid: ObjectId) -> BlobSize {
    if let Some(v) = BLOB_CACHE.lock().unwrap().get(&oid) {
        return *v;
    }
    let v = match repo.find_header(oid) {
        Ok(h) if h.size() > MAX_LINE_COUNT_BYTES => (h.size(), None),
        _ => match repo.find_object(oid) {
            Ok(obj) => (obj.data.len() as u64, count_lines(&obj.data)),
            Err(_) => (0, None),
        },
    };
    BLOB_CACHE.lock().unwrap().insert(oid, v);
    v
}

pub fn snapshot_at(root: &Path, rev: &str, opts: &ScanOptions) -> Result<RepoSnapshot> {
    let repo = gix::open(root).context("open repository")?;
    let id = repo.rev_parse_single(rev).with_context(|| format!("unknown revision {rev}"))?;
    let commit = id.object()?.peel_to_commit()?;
    let sha = commit.id.to_string();
    let tree = commit.tree()?;
    let mut rec = gix::traverse::tree::Recorder::default();
    tree.traverse().breadthfirst(&mut rec)?;

    let mut fog: BTreeSet<String> = BTreeSet::new();
    let mut blobs: Vec<(String, ObjectId)> = vec![];
    let mut entries: Vec<Entry> = vec![];
    for r in rec.records {
        let path = r.filepath.to_string();
        if let Some(seg) = path
            .split('/')
            .enumerate()
            .find(|(_, s)| opts.excluded_dirs.iter().any(|x| x == s))
        {
            if opts.show_excluded_as_fog {
                let prefix: Vec<&str> = path.split('/').take(seg.0 + 1).collect();
                fog.insert(prefix.join("/"));
            }
            continue;
        }
        if r.mode.is_tree() {
            continue;
        }
        if r.mode.is_commit() {
            entries.push(Entry { path, kind: NodeKind::Submodule, bytes: 0, lines: None, binary: false, ignored: false, status: None });
        } else if r.mode.is_link() {
            entries.push(Entry { path, kind: NodeKind::Symlink, bytes: 0, lines: None, binary: false, ignored: false, status: None });
        } else {
            blobs.push((path, r.oid));
        }
    }

    let sync = repo.clone().into_sync();
    let measured: Vec<Entry> = blobs
        .into_par_iter()
        .map_init(
            || sync.to_thread_local(),
            |repo, (path, oid)| {
                let (bytes, lines) = measure_blob(repo, oid);
                Entry::file(path, bytes, lines)
            },
        )
        .collect();
    entries.extend(measured);
    for f in fog {
        entries.push(Entry { path: f, kind: NodeKind::Dir, bytes: 0, lines: None, binary: false, ignored: true, status: None });
    }

    let root_s = to_slash(root);
    let root_name = root.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| root_s.clone());
    let mut snap = build_snapshot(&root_s, &root_name, Head { branch: None, sha: sha.clone() }, entries);
    snap.at_commit = Some(sha);
    Ok(snap)
}
