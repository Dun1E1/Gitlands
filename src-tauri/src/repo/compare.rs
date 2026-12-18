//! `base…head` comparison for the branch-compare view.

use crate::types::{CompareResult, RefInfo, Rename};
use crate::util::git_raw;
use anyhow::Result;
use std::path::Path;

pub fn parse_name_status_z(base: &str, head: &str, out: &str) -> CompareResult {
    let mut r = CompareResult { base: base.into(), head: head.into(), ..Default::default() };
    let mut it = out.split('\0').filter(|s| !s.is_empty());
    while let Some(code) = it.next() {
        match code.as_bytes().first() {
            Some(b'A') => r.added.extend(it.next().map(str::to_string)),
            Some(b'D') => r.removed.extend(it.next().map(str::to_string)),
            Some(b'M') | Some(b'T') => r.modified.extend(it.next().map(str::to_string)),
            Some(b'R') => {
                if let (Some(from), Some(to)) = (it.next(), it.next()) {
                    r.renamed.push(Rename { from: from.into(), to: to.into() });
                }
            }
            Some(b'C') => {
                // Copy: the destination is new.
                let _src = it.next();
                r.added.extend(it.next().map(str::to_string));
            }
            _ => {
                it.next();
            }
        }
    }
    r.added.sort();
    r.removed.sort();
    r.modified.sort();
    r
}

/// Three-dot compare: changes on `head` since it diverged from `base` (what a PR shows).
pub fn compare_refs(root: &Path, base: &str, head: &str) -> Result<CompareResult> {
    let range = format!("{base}...{head}");
    let out = git_raw(root, &["diff", "--name-status", "-z", "-M", "--no-ext-diff", &range, "--"])?;
    Ok(parse_name_status_z(base, head, &String::from_utf8_lossy(&out)))
}

pub fn list_refs(root: &Path) -> Result<Vec<RefInfo>> {
    let out = git_raw(
        root,
        &["for-each-ref", "--sort=-committerdate", "--format=%(refname)%09%(objectname)", "refs/heads", "refs/remotes", "refs/tags"],
    )?;
    let mut v = vec![];
    for line in String::from_utf8_lossy(&out).lines() {
        let Some((name, sha)) = line.split_once('\t') else { continue };
        let (kind, short) = if let Some(s) = name.strip_prefix("refs/heads/") {
            ("branch", s)
        } else if let Some(s) = name.strip_prefix("refs/remotes/") {
            if s.ends_with("/HEAD") {
                continue;
            }
            ("remote", s)
        } else if let Some(s) = name.strip_prefix("refs/tags/") {
            ("tag", s)
        } else {
            continue;
        };
        v.push(RefInfo { name: short.into(), sha: sha.into(), kind: kind.into() });
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_name_status() {
        let out = "M\0src/a.ts\0A\0src/new.ts\0D\0old.md\0R087\0x.ts\0y.ts\0";
        let r = parse_name_status_z("main", "feat", out);
        assert_eq!(r.modified, vec!["src/a.ts"]);
        assert_eq!(r.added, vec!["src/new.ts"]);
        assert_eq!(r.removed, vec!["old.md"]);
        assert_eq!(r.renamed, vec![Rename { from: "x.ts".into(), to: "y.ts".into() }]);
    }
}
