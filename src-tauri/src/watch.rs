//! Debounced file-system watching → `RepoEvent`s.

use crate::config::{DEFAULT_EXCLUDED_DIRS, WATCH_DEBOUNCE_MS};
use crate::types::RepoEvent;
use crate::util::to_slash;
use notify::event::{AccessKind, AccessMode, EventKind};
use notify::RecursiveMode;
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

pub type Sink = Arc<dyn Fn(RepoEvent) + Send + Sync>;

type Handle = Debouncer<notify::RecommendedWatcher, RecommendedCache>;

static WATCHERS: LazyLock<Mutex<HashMap<String, Handle>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// What a changed path means for the map.
#[derive(Debug, PartialEq, Eq)]
pub enum Change {
    Worktree(String),
    Index,
    Head,
    Ignore,
}

pub struct Classifier {
    root: PathBuf,
    git_dir: PathBuf,
    gitignore: ignore::gitignore::Gitignore,
}

impl Classifier {
    pub fn new(root: &Path) -> Self {
        let mut b = ignore::gitignore::GitignoreBuilder::new(root);
        b.add(root.join(".gitignore"));
        let gitignore = b.build().unwrap_or_else(|_| ignore::gitignore::Gitignore::empty());
        Classifier { root: root.to_path_buf(), git_dir: root.join(".git"), gitignore }
    }

    pub fn classify(&self, p: &Path) -> Change {
        if let Ok(rel) = p.strip_prefix(&self.git_dir) {
            let rel = to_slash(rel);
            return if rel == "index" {
                Change::Index
            } else if rel == "HEAD" || rel == "packed-refs" || rel.starts_with("refs/") {
                Change::Head
            } else {
                Change::Ignore
            };
        }
        let Ok(rel) = p.strip_prefix(&self.root) else { return Change::Ignore };
        let rel_s = to_slash(rel);
        if rel_s.is_empty() || rel_s.split('/').any(|seg| DEFAULT_EXCLUDED_DIRS.contains(&seg)) {
            return Change::Ignore;
        }
        let is_dir = p.is_dir();
        if self.gitignore.matched_path_or_any_parents(rel, is_dir).is_ignore() {
            return Change::Ignore;
        }
        Change::Worktree(rel_s)
    }
}

/// Whether an event can mean the file's content changed. Linux (inotify) also reports files
/// being opened and read; passing those on would make every rescan (which reads files and
/// `.git/HEAD`) trigger the next one, forever. A close after writing is a real change.
pub fn is_change(kind: &EventKind) -> bool {
    match kind {
        EventKind::Access(AccessKind::Close(AccessMode::Write)) => true,
        EventKind::Access(_) => false,
        _ => true,
    }
}

/// Start (or restart) watching a repo root. Events are batched per debounce window.
pub fn watch_repo(root: &Path, sink: Sink) -> anyhow::Result<()> {
    let key = to_slash(root);
    let classifier = Classifier::new(root);
    let root_s = key.clone();
    let mut debouncer = new_debouncer(Duration::from_millis(WATCH_DEBOUNCE_MS), None, move |res: DebounceEventResult| {
        let Ok(events) = res else { return };
        let mut paths = BTreeSet::new();
        let (mut index, mut head) = (false, false);
        for ev in events.iter().filter(|ev| is_change(&ev.event.kind)) {
            for p in &ev.event.paths {
                match classifier.classify(p) {
                    Change::Worktree(rel) => {
                        paths.insert(rel);
                    }
                    Change::Index => index = true,
                    Change::Head => head = true,
                    Change::Ignore => {}
                }
            }
        }
        if head {
            sink(RepoEvent::HeadChanged { root: root_s.clone() });
        }
        if index {
            sink(RepoEvent::StatusChanged { root: root_s.clone() });
        }
        if !paths.is_empty() {
            sink(RepoEvent::FsChanged { root: root_s.clone(), paths: paths.into_iter().collect() });
        }
    })?;
    debouncer.watch(root, RecursiveMode::Recursive)?;
    WATCHERS.lock().unwrap().insert(key, debouncer);
    Ok(())
}

pub fn unwatch_repo(root: &Path) {
    WATCHERS.lock().unwrap().remove(&to_slash(root));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_are_not_changes() {
        use notify::event::{CreateKind, DataChange, ModifyKind};
        assert!(!is_change(&EventKind::Access(AccessKind::Open(AccessMode::Any))));
        assert!(!is_change(&EventKind::Access(AccessKind::Close(AccessMode::Read))));
        assert!(!is_change(&EventKind::Access(AccessKind::Read)));
        assert!(is_change(&EventKind::Access(AccessKind::Close(AccessMode::Write))));
        assert!(is_change(&EventKind::Modify(ModifyKind::Data(DataChange::Content))));
        assert!(is_change(&EventKind::Create(CreateKind::File)));
        assert!(is_change(&EventKind::Remove(notify::event::RemoveKind::File)));
    }

    #[test]
    fn classifies_paths() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join(".gitignore"), "*.log\nout/\n").unwrap();
        let c = Classifier::new(root);
        assert_eq!(c.classify(&root.join(".git/index")), Change::Index);
        assert_eq!(c.classify(&root.join(".git/HEAD")), Change::Head);
        assert_eq!(c.classify(&root.join(".git/refs/heads/main")), Change::Head);
        assert_eq!(c.classify(&root.join(".git/objects/ab/cd")), Change::Ignore);
        assert_eq!(c.classify(&root.join("src/a.ts")), Change::Worktree("src/a.ts".into()));
        assert_eq!(c.classify(&root.join("x.log")), Change::Ignore);
        assert_eq!(c.classify(&root.join("node_modules/a/b.js")), Change::Ignore);
        assert_eq!(c.classify(&root.join("out/z.js")), Change::Ignore);
    }
}
