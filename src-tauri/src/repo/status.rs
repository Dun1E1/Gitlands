//! `git status --porcelain=v2` → per-file statuses.

use crate::types::{FileStatus, Head, RepoSnapshot, StatusEntry, StatusReport};
use crate::util::{git_raw, node_id};
use anyhow::Result;
use std::path::Path;

pub fn get_status(root: &Path) -> Result<StatusReport> {
    let out = git_raw(
        root,
        &["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--ignore-submodules=dirty"],
    )?;
    Ok(parse_porcelain_v2(&String::from_utf8_lossy(&out)))
}

/// The head of a folder that isn't a Git repository.
pub fn no_head() -> Head {
    Head { branch: None, sha: String::new() }
}

/// Map an XY code to one status. Priority: conflicted > deleted > modified (work tree)
/// > renamed > staged (index only). Shape/icon per status is decided by the UI.
pub fn classify(xy: &str) -> FileStatus {
    let mut c = xy.chars();
    let x = c.next().unwrap_or('.');
    let y = c.next().unwrap_or('.');
    if x == 'D' && y == 'D' || x == 'A' && y == 'A' || x == 'U' || y == 'U' {
        return FileStatus::Conflicted;
    }
    if x == 'D' || y == 'D' {
        return FileStatus::Deleted;
    }
    if matches!(y, 'M' | 'T' | 'A') {
        return FileStatus::Modified;
    }
    if x == 'R' {
        return FileStatus::Renamed;
    }
    if matches!(x, 'M' | 'A' | 'T' | 'C') {
        return FileStatus::Staged;
    }
    FileStatus::Clean
}

pub fn parse_porcelain_v2(out: &str) -> StatusReport {
    let mut head = Head { branch: None, sha: String::new() };
    let mut entries = vec![];
    let mut records = out.split('\0').filter(|r| !r.is_empty());
    while let Some(rec) = records.next() {
        // XY: index and working-tree change codes ('.' = unchanged).
        let push = |entries: &mut Vec<StatusEntry>, path: &str, status: FileStatus, from: Option<String>, xy: &str| {
            if status != FileStatus::Clean {
                let mut c = xy.chars();
                let staged = c.next().is_some_and(|x| x != '.');
                let unstaged = c.next().is_some_and(|y| y != '.');
                entries.push(StatusEntry { id: node_id(path), path: path.to_string(), status, from, staged, unstaged });
            }
        };
        if let Some(h) = rec.strip_prefix("# ") {
            if let Some(oid) = h.strip_prefix("branch.oid ") {
                head.sha = if oid == "(initial)" { String::new() } else { oid.to_string() };
            } else if let Some(name) = h.strip_prefix("branch.head ") {
                head.branch = (name != "(detached)").then(|| name.to_string());
            }
            continue;
        }
        match rec.as_bytes().first() {
            Some(b'1') => {
                let parts: Vec<&str> = rec.splitn(9, ' ').collect();
                if parts.len() == 9 {
                    push(&mut entries, parts[8], classify(parts[1]), None, parts[1]);
                }
            }
            Some(b'2') => {
                let parts: Vec<&str> = rec.splitn(10, ' ').collect();
                let orig = records.next().map(str::to_string);
                if parts.len() == 10 {
                    push(&mut entries, parts[9], classify(parts[1]), orig, parts[1]);
                }
            }
            Some(b'u') => {
                let parts: Vec<&str> = rec.splitn(11, ' ').collect();
                if parts.len() == 11 {
                    // Unmerged: nothing cleanly staged; staging marks it resolved.
                    push(&mut entries, parts[10], FileStatus::Conflicted, None, ".U");
                }
            }
            Some(b'?') => {
                let path = &rec[2..];
                // Untracked dirs are listed as "dir/" only without -uall; keep files only.
                if !path.ends_with('/') {
                    push(&mut entries, path, FileStatus::Untracked, None, ".?");
                }
            }
            _ => {}
        }
    }
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    StatusReport { head, entries }
}

pub fn deleted_paths(report: &StatusReport) -> Vec<String> {
    report
        .entries
        .iter()
        .filter(|e| e.status == FileStatus::Deleted)
        .map(|e| e.path.clone())
        .collect()
}

/// Set statuses on file nodes (nodes default to clean). Dirs stay unset; the UI rolls up badges.
pub fn apply_to_snapshot(snap: &mut RepoSnapshot, report: &StatusReport) {
    for n in snap.nodes.values_mut() {
        if n.kind != crate::types::NodeKind::Dir {
            n.status = Some(FileStatus::Clean);
        }
    }
    for e in &report.entries {
        if let Some(n) = snap.nodes.get_mut(&e.id) {
            n.status = Some(e.status);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_codes() {
        assert_eq!(classify(".M"), FileStatus::Modified);
        assert_eq!(classify("M."), FileStatus::Staged);
        assert_eq!(classify("MM"), FileStatus::Modified);
        assert_eq!(classify("A."), FileStatus::Staged);
        assert_eq!(classify(".D"), FileStatus::Deleted);
        assert_eq!(classify("D."), FileStatus::Deleted);
        assert_eq!(classify("R."), FileStatus::Renamed);
        assert_eq!(classify("UU"), FileStatus::Conflicted);
        assert_eq!(classify("AA"), FileStatus::Conflicted);
    }

    #[test]
    fn parses_records() {
        let out = "# branch.oid abc123\0# branch.head main\0\
1 .M N... 100644 100644 100644 1111 1111 src/a.ts\0\
1 M. N... 100644 100644 100644 1111 2222 src/b file.ts\0\
2 R. N... 100644 100644 100644 1111 1111 R100 new.ts\0old.ts\0\
u UU N... 100644 100644 100644 100644 1 2 3 c.ts\0\
? notes.txt\0";
        let r = parse_porcelain_v2(out);
        assert_eq!(r.head.branch.as_deref(), Some("main"));
        assert_eq!(r.head.sha, "abc123");
        let got: Vec<(&str, FileStatus)> = r.entries.iter().map(|e| (e.path.as_str(), e.status)).collect();
        assert_eq!(
            got,
            vec![
                ("c.ts", FileStatus::Conflicted),
                ("new.ts", FileStatus::Renamed),
                ("notes.txt", FileStatus::Untracked),
                ("src/a.ts", FileStatus::Modified),
                ("src/b file.ts", FileStatus::Staged),
            ]
        );
        assert_eq!(r.entries[1].from.as_deref(), Some("old.ts"));
        let flags: Vec<(bool, bool)> = r.entries.iter().map(|e| (e.staged, e.unstaged)).collect();
        assert_eq!(flags, vec![(false, true), (true, false), (false, true), (false, true), (true, false)]);
    }
}
