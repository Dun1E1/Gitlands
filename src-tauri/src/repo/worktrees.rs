//! `git worktree list` → islands of the archipelago view.

use crate::types::Worktree;
use crate::util::{dunce_canonicalize, git, to_slash};
use anyhow::Result;
use std::path::Path;

pub fn parse_worktree_list(out: &str) -> Vec<Worktree> {
    let mut v = vec![];
    for (i, block) in out.split("\n\n").filter(|b| !b.trim().is_empty()).enumerate() {
        let mut wt = Worktree {
            path: String::new(),
            head: String::new(),
            branch: None,
            is_main: i == 0,
            locked: false,
            prunable: false,
        };
        let mut bare = false;
        for line in block.lines() {
            if let Some(p) = line.strip_prefix("worktree ") {
                wt.path = p.replace('\\', "/");
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                wt.head = h.to_string();
            } else if let Some(b) = line.strip_prefix("branch ") {
                wt.branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).to_string());
            } else if line.starts_with("locked") {
                wt.locked = true;
            } else if line.starts_with("prunable") {
                wt.prunable = true;
            } else if line == "bare" {
                bare = true;
            }
        }
        if !bare && !wt.path.is_empty() {
            v.push(wt);
        }
    }
    v
}

pub fn list_worktrees(root: &Path) -> Result<Vec<Worktree>> {
    let mut v = parse_worktree_list(&git(root, &["worktree", "list", "--porcelain"])?);
    for wt in &mut v {
        if let Ok(c) = dunce_canonicalize(Path::new(&wt.path)) {
            wt.path = to_slash(&c);
        }
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain() {
        let out = "worktree /r/main\nHEAD aaa\nbranch refs/heads/main\n\nworktree /r/feat\nHEAD bbb\nbranch refs/heads/feat/x\nlocked\n\nworktree /r/det\nHEAD ccc\ndetached\n\n";
        let v = parse_worktree_list(out);
        assert_eq!(v.len(), 3);
        assert!(v[0].is_main);
        assert_eq!(v[1].branch.as_deref(), Some("feat/x"));
        assert!(v[1].locked);
        assert_eq!(v[2].branch, None);
    }
}
