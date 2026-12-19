//! Annotations (§6.6): notes pinned to files and folders. Kept on this computer by default
//! (next to the layout cache); "shared" notes live in the repo at `.gitlands/notes.json`, so a
//! team can commit them. If that file exists, it wins: a teammate's committed notes show up.

use crate::cache::repo_cache_dir;
use crate::types::{Note, NotesFile};
use crate::util::git_opt;
use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const SHARED_DIR: &str = ".gitlands";
pub const SHARED_FILE: &str = "notes.json";

#[derive(Serialize, Deserialize)]
struct Stored {
    version: u32,
    notes: Vec<Note>,
}

fn shared_path(root: &Path) -> PathBuf {
    root.join(SHARED_DIR).join(SHARED_FILE)
}

fn local_path(root: &Path) -> Result<PathBuf> {
    Ok(repo_cache_dir(root).ok_or_else(|| anyhow!("no cache folder on this computer"))?.join("notes.json"))
}

fn read(path: &Path) -> Result<Option<Vec<Note>>> {
    match std::fs::read_to_string(path) {
        Ok(s) => {
            let stored: Stored = serde_json::from_str(&s).with_context(|| format!("{} isn't a valid notes file", path.display()))?;
            Ok(Some(stored.notes))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Write atomically, sorted and pretty-printed so committed notes diff nicely.
fn write(path: &Path, mut notes: Vec<Note>) -> Result<()> {
    notes.sort_by(|a, b| a.path.cmp(&b.path).then(a.created.cmp(&b.created)).then(a.id.cmp(&b.id)));
    let dir = path.parent().ok_or_else(|| anyhow!("bad notes path"))?;
    std::fs::create_dir_all(dir)?;
    let mut json = serde_json::to_string_pretty(&Stored { version: 1, notes })?;
    json.push('\n');
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

fn remove(path: &Path) -> Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

pub fn load_notes(root: &Path) -> Result<NotesFile> {
    let author = git_opt(root, &["config", "user.name"]).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if let Some(notes) = read(&shared_path(root))? {
        return Ok(NotesFile { notes, shared: true, author });
    }
    let notes = read(&local_path(root)?)?.unwrap_or_default();
    Ok(NotesFile { notes, shared: false, author })
}

/// Save all notes, in the repo (`shared`) or on this computer. Switching moves them: the other
/// place is cleared, so there's only ever one set.
pub fn save_notes(root: &Path, notes: Vec<Note>, shared: bool) -> Result<()> {
    let repo_file = shared_path(root);
    let local = local_path(root)?;
    if shared {
        write(&repo_file, notes)?;
        remove(&local)?;
    } else {
        write(&local, notes)?;
        if repo_file.exists() {
            remove(&repo_file)?;
            // Tidy up the folder we made, if nothing else is in it.
            let _ = std::fs::remove_dir(root.join(SHARED_DIR));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, path: &str, text: &str) -> Note {
        Note { id: id.into(), path: path.into(), text: text.into(), author: Some("Ana".into()), created: "2024-12-01T10:00:00Z".into(), updated: None }
    }

    #[test]
    fn local_then_shared_and_back() {
        let repo = tempfile::tempdir().unwrap();
        let cache = tempfile::tempdir().unwrap();
        // The cache folder is per process here; the env var is read on every call.
        std::env::set_var("GITLANDS_CACHE_DIR", cache.path());
        let root = repo.path();

        assert_eq!(load_notes(root).unwrap().notes, vec![]);
        save_notes(root, vec![note("2", "src/b.ts", "B"), note("1", "src/a.ts", "A")], false).unwrap();
        let got = load_notes(root).unwrap();
        assert!(!got.shared);
        assert_eq!(got.notes.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), vec!["1", "2"]);
        assert!(!root.join(".gitlands").exists(), "local notes never touch the repo");

        save_notes(root, got.notes, true).unwrap();
        let text = std::fs::read_to_string(root.join(".gitlands/notes.json")).unwrap();
        assert!(text.starts_with("{\n  \"version\": 1,"), "{text}");
        let got = load_notes(root).unwrap();
        assert!(got.shared);
        assert_eq!(got.notes.len(), 2);

        save_notes(root, got.notes, false).unwrap();
        assert!(!root.join(".gitlands").exists());
        assert!(!load_notes(root).unwrap().shared);
        std::env::remove_var("GITLANDS_CACHE_DIR");
    }

    #[test]
    fn a_broken_file_is_an_error_not_an_empty_list() {
        let repo = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(repo.path().join(".gitlands")).unwrap();
        std::fs::write(repo.path().join(".gitlands/notes.json"), "{ nope").unwrap();
        assert!(load_notes(repo.path()).is_err());
    }
}
