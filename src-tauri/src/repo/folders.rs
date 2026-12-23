//! A folder of projects → islands of the archipelago view: every folder directly inside it is
//! one island, whether or not it is a Git repository.

use super::{scan, status};
use crate::config::{DEFAULT_EXCLUDED_DIRS, MAX_LOOSE_FILES};
use crate::types::{Folder, FolderListing, RepoSnapshot, ScanOptions};
use crate::util::{discover_root, dunce_canonicalize, to_slash};
use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};

/// Folders Windows keeps at the root of every drive.
const SYSTEM_DIRS: &[&str] = &["$RECYCLE.BIN", "System Volume Information"];

fn is_repo(dir: &Path) -> bool {
    dir.join(".git").exists()
}

/// The repository `dir` belongs to. Falls back to looking for `.git` when Git refuses to answer
/// (e.g. "dubious ownership"), so that repo isn't mistaken for a plain folder of projects.
fn repo_of(dir: &Path) -> Option<PathBuf> {
    discover_root(dir).ok().or_else(|| dir.ancestors().find(|a| is_repo(a)).map(Path::to_path_buf))
}

fn name_of(p: &Path) -> String {
    p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| to_slash(p))
}

/// The folders directly inside `path` (hidden and build-output ones left out), sorted by name.
pub fn list_folders(path: &Path) -> Result<FolderListing> {
    let dir = dunce_canonicalize(path).with_context(|| format!("path not found: {}", path.display()))?;
    if !dir.is_dir() {
        bail!("not a folder: {}", dir.display());
    }
    let mut folders: Vec<Folder> = std::fs::read_dir(&dir)
        .with_context(|| format!("couldn't read {}", dir.display()))?
        .flatten()
        // Links are left out: they could lead back up, or show the same project twice.
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let skip = name.starts_with('.') || DEFAULT_EXCLUDED_DIRS.contains(&name.as_str()) || SYSTEM_DIRS.contains(&name.as_str());
            (!skip).then(|| Folder { path: to_slash(&e.path()), is_repo: is_repo(&e.path()), name })
        })
        .collect();
    folders.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.name.cmp(&b.name)));
    Ok(FolderListing {
        path: to_slash(&dir),
        name: name_of(&dir),
        parent: dir.parent().map(to_slash),
        repo_root: repo_of(&dir).map(|r| to_slash(&r)),
        folders,
    })
}

/// Map exactly this folder: with its Git status if it is a repository, else just its files.
pub fn open_folder(path: &Path, opts: &ScanOptions) -> Result<RepoSnapshot> {
    let dir = dunce_canonicalize(path).with_context(|| format!("path not found: {}", path.display()))?;
    if is_repo(&dir) {
        return scan::open_repo(&dir, opts);
    }
    let mut snap = scan::scan_root(&dir, opts, true, vec![])?;
    // Inside another repository, `git` would answer for that one.
    snap.head = status::no_head();
    if scan::file_count(&snap) >= MAX_LOOSE_FILES {
        snap.truncated = Some(true);
    }
    Ok(snap)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::node_id;
    use std::fs;

    fn git_init(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        crate::util::git(dir, &["init", "-q"]).unwrap();
    }

    #[test]
    fn lists_every_folder_directly_inside() {
        let tmp = tempfile::tempdir().unwrap();
        let ex = tmp.path().join("Example");
        for d in ["e1/src/deep", "e3", ".hidden", "node_modules/x"] {
            fs::create_dir_all(ex.join(d)).unwrap();
        }
        git_init(&ex.join("E2"));
        fs::write(ex.join("loose.txt"), "x").unwrap();
        let l = list_folders(&ex).unwrap();
        assert_eq!(l.name, "Example");
        assert_eq!(l.repo_root, None);
        assert_eq!(l.folders.iter().map(|f| (f.name.as_str(), f.is_repo)).collect::<Vec<_>>(), [("e1", false), ("E2", true), ("e3", false)]);
        assert!(l.folders[0].path.ends_with("/Example/e1"));
    }

    #[test]
    fn knows_when_it_is_inside_a_repo() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        git_init(&repo);
        fs::create_dir_all(repo.join("src")).unwrap();
        assert!(list_folders(&repo).unwrap().repo_root.unwrap().ends_with("/repo"));
        assert!(list_folders(&repo.join("src")).unwrap().repo_root.unwrap().ends_with("/repo"));
    }

    #[test]
    fn maps_plain_and_empty_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let e1 = tmp.path().join("e1");
        fs::create_dir_all(e1.join("src")).unwrap();
        let empty = open_folder(&e1, &ScanOptions::default()).unwrap();
        assert_eq!(empty.nodes.len(), 1);
        assert_eq!(empty.nodes[&empty.root_id].name, "e1");
        fs::write(e1.join("src/a.ts"), "export {};\n").unwrap();
        let snap = open_folder(&e1, &ScanOptions::default()).unwrap();
        assert!(snap.nodes.contains_key(&node_id("src/a.ts")));
        assert_eq!((snap.head.branch, snap.head.sha.as_str(), snap.truncated), (None, "", None));
    }
}
