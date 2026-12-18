//! Commit history aggregation: churn, last commit and top authors per node.

use crate::config::{FILE_DETAILS_COMMITS, RECENT_COMMITS_FEED, TOP_AUTHORS_PER_NODE};
use crate::types::{AuthorInfo, AuthorShare, CommitInfo, FileDetails, HistoryOpts, HistorySummary, LastCommit, NodeHistory};
use crate::util::{git, node_id, parent_path};
use anyhow::Result;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

const FORMAT: &str = "--format=%x1e%H%x1f%an%x1f%ae%x1f%aI%x1f%s";

/// Parse `git log` output produced with [`FORMAT`] (optionally with `--name-only`).
pub fn parse_log(out: &str) -> Vec<CommitInfo> {
    out.split('\x1e')
        .filter(|c| !c.trim().is_empty())
        .filter_map(|chunk| {
            let mut lines = chunk.lines();
            let header = lines.next()?;
            let f: Vec<&str> = header.splitn(5, '\x1f').collect();
            if f.len() < 5 {
                return None;
            }
            let files = lines.map(str::trim).filter(|l| !l.is_empty()).map(str::to_string).collect();
            Some(CommitInfo {
                sha: f[0].to_string(),
                author: f[1].to_string(),
                email: f[2].to_string(),
                date: f[3].to_string(),
                summary: f[4].to_string(),
                files,
            })
        })
        .collect()
}

fn log(root: &Path, extra: &[&str]) -> Vec<CommitInfo> {
    let mut args = vec!["log", "--no-merges", FORMAT];
    args.extend_from_slice(extra);
    git(root, &args).map(|o| parse_log(&o)).unwrap_or_default()
}

/// All ancestor dir paths of a file path, including the root "".
fn ancestors(path: &str) -> Vec<&str> {
    let mut out = vec![];
    let mut p = path;
    while let Some(parent) = parent_path(p) {
        out.push(parent);
        p = parent;
    }
    out
}

fn to_last(c: &CommitInfo) -> LastCommit {
    LastCommit { sha: c.sha.clone(), author: c.author.clone(), date: c.date.clone(), summary: c.summary.clone() }
}

fn top_authors(counts: &HashMap<String, u32>) -> Vec<AuthorShare> {
    let total: u32 = counts.values().sum();
    let mut v: Vec<(&String, &u32)> = counts.iter().collect();
    v.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0)));
    v.into_iter()
        .take(TOP_AUTHORS_PER_NODE)
        .map(|(n, c)| AuthorShare { name: n.clone(), share: *c as f64 / total.max(1) as f64 })
        .collect()
}

pub fn summarize(commits: &[CommitInfo], since_days: u32) -> HistorySummary {
    let window_end = commits.first().map(|c| c.date.clone()).unwrap_or_default();
    let end = chrono::DateTime::parse_from_rfc3339(&window_end).ok();
    let in_window = |c: &CommitInfo| -> bool {
        match (end, chrono::DateTime::parse_from_rfc3339(&c.date).ok()) {
            (Some(e), Some(d)) => (e - d).num_seconds() <= since_days as i64 * 86_400,
            _ => false,
        }
    };

    let mut churn: HashMap<String, u32> = HashMap::new();
    let mut last: HashMap<String, LastCommit> = HashMap::new();
    let mut authors_by_node: HashMap<String, HashMap<String, u32>> = HashMap::new();
    let mut authors: HashMap<String, AuthorInfo> = HashMap::new();

    for c in commits {
        let a = authors
            .entry(c.author.clone())
            .or_insert_with(|| AuthorInfo { name: c.author.clone(), email: c.email.clone(), commits: 0 });
        a.commits += 1;
        let win = in_window(c);
        // A dir counts once per commit no matter how many of its files the commit touched.
        let mut touched: HashSet<String> = HashSet::new();
        for f in &c.files {
            touched.insert(f.clone());
            for d in ancestors(f) {
                touched.insert(d.to_string());
            }
        }
        for p in touched {
            let id = node_id(&p);
            if win {
                *churn.entry(id.clone()).or_default() += 1;
            }
            last.entry(id.clone()).or_insert_with(|| to_last(c));
            *authors_by_node.entry(id).or_default().entry(c.author.clone()).or_default() += 1;
        }
    }

    let mut nodes = BTreeMap::new();
    for (id, counts) in &authors_by_node {
        nodes.insert(
            id.clone(),
            NodeHistory {
                churn: churn.get(id).copied().unwrap_or(0),
                last_commit: last.get(id).cloned(),
                top_authors: top_authors(counts),
            },
        );
    }
    let mut authors: Vec<AuthorInfo> = authors.into_values().collect();
    authors.sort_by(|a, b| b.commits.cmp(&a.commits).then(a.name.cmp(&b.name)));

    HistorySummary {
        since_days,
        window_end,
        nodes,
        authors,
        recent_commits: commits.iter().take(RECENT_COMMITS_FEED).cloned().collect(),
    }
}

pub fn get_history(root: &Path, opts: &HistoryOpts) -> Result<HistorySummary> {
    let max = format!("--max-count={}", opts.max_commits.max(1));
    let commits = log(root, &[&max, "--name-only", "HEAD"]);
    Ok(summarize(&commits, opts.since_days))
}

/// First-parent history of HEAD, oldest first (for the timeline slider).
pub fn get_timeline(root: &Path, max_commits: u32) -> Result<Vec<CommitInfo>> {
    let max = format!("--max-count={}", max_commits.max(1));
    let mut v: Vec<CommitInfo> = git(root, &["log", "--first-parent", FORMAT, &max, "HEAD"])
        .map(|o| parse_log(&o))
        .unwrap_or_default();
    v.reverse();
    Ok(v)
}

pub fn get_file_details(root: &Path, path: &str) -> Result<FileDetails> {
    let n = format!("-n{}", FILE_DETAILS_COMMITS);
    let last_commits = log(root, &[&n, "--follow", "--name-only", "HEAD", "--", path]);
    let blame_summary = git(root, &["blame", "--line-porcelain", "-w", "HEAD", "--", path])
        .map(|o| {
            let mut counts: HashMap<String, u32> = HashMap::new();
            for l in o.lines() {
                if let Some(a) = l.strip_prefix("author ") {
                    *counts.entry(a.to_string()).or_default() += 1;
                }
            }
            let total: u32 = counts.values().sum();
            let mut v: Vec<AuthorShare> = counts
                .into_iter()
                .map(|(name, c)| AuthorShare { name, share: c as f64 / total.max(1) as f64 })
                .collect();
            v.sort_by(|a, b| b.share.total_cmp(&a.share).then(a.name.cmp(&b.name)));
            v
        })
        .unwrap_or_default();
    Ok(FileDetails { path: path.to_string(), last_commits, blame_summary })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(sha: &str, author: &str, date: &str, files: &[&str]) -> CommitInfo {
        CommitInfo {
            sha: sha.into(),
            author: author.into(),
            email: format!("{author}@x"),
            date: date.into(),
            summary: format!("commit {sha}"),
            files: files.iter().map(|s| s.to_string()).collect(),
        }
    }

    #[test]
    fn parses_log_output() {
        let out = "\x1eaaa\x1fAda\x1fada@x\x1f2024-01-02T00:00:00+00:00\x1fFix: a|b\n\nsrc/a.ts\nsrc/b.ts\n\x1ebbb\x1fBo\x1fbo@x\x1f2024-01-01T00:00:00+00:00\x1fInit\n\nREADME.md\n";
        let v = parse_log(out);
        assert_eq!(v.len(), 2);
        assert_eq!(v[0].summary, "Fix: a|b");
        assert_eq!(v[0].files, vec!["src/a.ts", "src/b.ts"]);
        assert_eq!(v[1].files, vec!["README.md"]);
    }

    #[test]
    fn aggregates_churn_and_authors() {
        let commits = vec![
            c("3", "Ada", "2024-03-01T00:00:00Z", &["src/a.ts", "src/b.ts"]),
            c("2", "Ada", "2024-02-25T00:00:00Z", &["src/a.ts"]),
            c("1", "Bo", "2023-01-01T00:00:00Z", &["src/a.ts", "README.md"]),
        ];
        let h = summarize(&commits, 30);
        let a = &h.nodes[&node_id("src/a.ts")];
        assert_eq!(a.churn, 2, "old commit is outside the 30-day window");
        assert_eq!(a.last_commit.as_ref().unwrap().sha, "3");
        assert_eq!(a.top_authors[0].name, "Ada");
        assert!((a.top_authors[0].share - 2.0 / 3.0).abs() < 1e-9);
        // The dir counts commit 3 once even though it touched two files.
        assert_eq!(h.nodes[&node_id("src")].churn, 2);
        assert_eq!(h.nodes[&node_id("")].churn, 2);
        assert_eq!(h.nodes[&node_id("README.md")].churn, 0);
        assert_eq!(h.authors[0].name, "Ada");
        assert_eq!(h.authors[0].commits, 2);
    }
}
