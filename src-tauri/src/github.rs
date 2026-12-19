//! Open pull requests from GitHub, for the map's pull request layer.
//!
//! The repository comes from the `origin` remote (or the first remote on github.com). Signed in,
//! one GraphQL query brings every open PR with its review state, CI result and files. Signed out,
//! the REST API still lists a public repo's PRs; their files are fetched one PR at a time, when
//! the user looks at one (GitHub allows 60 signed-out requests an hour).
//!
//! The sign-in comes from, in order: a token the caller passes (VS Code's GitHub session, or one
//! pasted in the app's settings), `$GITHUB_TOKEN` / `$GH_TOKEN`, or the GitHub CLI (`gh auth token`).
//! `$GITLANDS_GITHUB_API` points at another API server (tests).

use crate::remote::parse_remote;
use crate::types::{GitHubRepo, PullChecks, PullFile, PullRequest, PullRequests, PullReview};
use crate::util::git_opt;
use anyhow::{anyhow, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Answers are reused this long, so several views asking at once cost one request.
const CACHE_FOR: Duration = Duration::from_secs(20);
/// `gh auth token` is asked again after this long (a new login, a logout).
const GH_TOKEN_FOR: Duration = Duration::from_secs(300);
const MAX_PULLS: u32 = 50;
const MAX_FILES: u32 = 100;

fn api_base() -> String {
    std::env::var("GITLANDS_GITHUB_API").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "https://api.github.com".into()).trim_end_matches('/').to_string()
}

/// The GitHub repository behind a remote URL (github.com only).
pub fn repo_from_url(url: &str) -> Option<GitHubRepo> {
    let spec = parse_remote(url)?;
    if !spec.host.eq_ignore_ascii_case("github.com") {
        return None;
    }
    match spec.segments.as_slice() {
        [owner, name] => Some(GitHubRepo { owner: owner.clone(), name: name.clone(), url: format!("https://github.com/{owner}/{name}") }),
        _ => None,
    }
}

/// The repo's GitHub repository: `origin` if it's on GitHub, else the first remote that is.
pub fn github_repo(root: &Path) -> Option<GitHubRepo> {
    if let Some(r) = git_opt(root, &["remote", "get-url", "origin"]).and_then(|u| repo_from_url(u.trim())) {
        return Some(r);
    }
    let remotes = git_opt(root, &["remote", "-v"])?;
    remotes.lines().filter_map(|l| l.split_whitespace().nth(1)).find_map(repo_from_url)
}

static GH_TOKEN: Mutex<Option<(Instant, Option<String>)>> = Mutex::new(None);

fn gh_cli_token() -> Option<String> {
    let mut cache = GH_TOKEN.lock().unwrap();
    if let Some((at, t)) = cache.as_ref() {
        if at.elapsed() < GH_TOKEN_FOR {
            return t.clone();
        }
    }
    let mut cmd = Command::new("gh");
    cmd.args(["auth", "token", "--hostname", "github.com"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let t = cmd.output().ok().filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).filter(|t| !t.is_empty());
    *cache = Some((Instant::now(), t.clone()));
    t
}

/// The token to use and where it came from.
fn find_token(given: Option<String>) -> Option<(String, &'static str)> {
    if let Some(t) = given.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) {
        return Some((t, "token"));
    }
    for var in ["GITHUB_TOKEN", "GH_TOKEN"] {
        if let Some(t) = std::env::var(var).ok().filter(|t| !t.trim().is_empty()) {
            return Some((t.trim().to_string(), "env"));
        }
    }
    gh_cli_token().map(|t| (t, "gh"))
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).http_status_as_error(false).build().into()
}

/// GitHub's answer as JSON, or an error that says what to do about it.
fn send(req: ureq::RequestBuilder<ureq::typestate::WithoutBody>, token: Option<&str>) -> Result<Value> {
    let req = req.header("Accept", "application/vnd.github+json").header("User-Agent", "Gitlands").header("X-GitHub-Api-Version", "2022-11-28");
    let req = match token {
        Some(t) => req.header("Authorization", format!("Bearer {t}")),
        None => req,
    };
    finish(req.call(), token.is_some())
}

fn finish(resp: std::result::Result<ureq::http::Response<ureq::Body>, ureq::Error>, signed_in: bool) -> Result<Value> {
    let mut resp = resp.map_err(|e| anyhow!("Couldn't reach GitHub: {e}"))?;
    let status = resp.status().as_u16();
    let remaining = resp.headers().get("x-ratelimit-remaining").and_then(|v| v.to_str().ok()).map(str::to_string);
    let body: Value = resp.body_mut().read_json().unwrap_or(Value::Null);
    let message = body.get("message").and_then(Value::as_str).unwrap_or("").to_string();
    match status {
        200..=299 => Ok(body),
        401 => Err(anyhow!("GitHub didn't accept the sign-in (it may have expired). Sign in again.")),
        403 | 429 if remaining.as_deref() == Some("0") => Err(anyhow!(if signed_in {
            "GitHub's request limit is used up for now. Try again in a few minutes."
        } else {
            "GitHub's limit for signed-out requests (60 an hour) is used up. Sign in to GitHub to see more."
        })),
        404 if !signed_in => Err(anyhow!("GitHub doesn't show this repository without a sign-in (it may be private). Sign in to GitHub to see its pull requests.")),
        404 => Err(anyhow!("GitHub can't find this repository with the current sign-in.")),
        _ => Err(anyhow!("GitHub answered {status}{}", if message.is_empty() { String::new() } else { format!(": {message}") })),
    }
}

static CACHE: Mutex<Option<HashMap<String, (Instant, PullRequests)>>> = Mutex::new(None);

/// The open pull requests of the repo's GitHub repository.
pub fn get_pull_requests(root: &Path, token: Option<String>) -> Result<PullRequests> {
    let Some(repo) = github_repo(root) else {
        return Ok(PullRequests { repo: None, pulls: vec![], signed_in: None });
    };
    let token = find_token(token);
    let key = format!("{}/{}|{}", repo.owner, repo.name, token.as_ref().map_or("", |t| t.0.as_str()));
    if let Some((at, hit)) = CACHE.lock().unwrap().get_or_insert_with(HashMap::new).get(&key) {
        if at.elapsed() < CACHE_FOR {
            return Ok(hit.clone());
        }
    }
    let pulls = match &token {
        Some((t, _)) => graphql_pulls(&repo, t)?,
        None => rest_pulls(&repo)?,
    };
    let out = PullRequests { repo: Some(repo), pulls, signed_in: token.map(|t| t.1.to_string()) };
    CACHE.lock().unwrap().get_or_insert_with(HashMap::new).insert(key, (Instant::now(), out.clone()));
    Ok(out)
}

/// The files of one pull request (signed out, or to refresh one PR).
pub fn get_pull_files(root: &Path, number: u32, token: Option<String>) -> Result<Vec<PullFile>> {
    let repo = github_repo(root).ok_or_else(|| anyhow!("This repository has no GitHub remote."))?;
    let token = find_token(token);
    let url = format!("{}/repos/{}/{}/pulls/{number}/files?per_page={MAX_FILES}", api_base(), repo.owner, repo.name);
    let body = send(agent().get(&url), token.as_ref().map(|t| t.0.as_str()))?;
    let files: Vec<RestFile> = serde_json::from_value(body)?;
    Ok(files.into_iter().map(|f| PullFile { path: f.filename, additions: f.additions, deletions: f.deletions, change: f.status }).collect())
}

#[derive(Deserialize)]
struct RestFile {
    filename: String,
    #[serde(default)]
    additions: u32,
    #[serde(default)]
    deletions: u32,
    #[serde(default)]
    status: String,
}

#[derive(Deserialize)]
struct RestPull {
    number: u32,
    title: String,
    html_url: String,
    #[serde(default)]
    draft: bool,
    updated_at: String,
    user: Option<RestUser>,
    base: RestRef,
    head: RestRef,
}

#[derive(Deserialize)]
struct RestUser {
    login: String,
}

#[derive(Deserialize)]
struct RestRef {
    #[serde(rename = "ref")]
    name: String,
}

fn rest_pulls(repo: &GitHubRepo) -> Result<Vec<PullRequest>> {
    let url = format!("{}/repos/{}/{}/pulls?state=open&sort=updated&direction=desc&per_page={MAX_PULLS}", api_base(), repo.owner, repo.name);
    let pulls: Vec<RestPull> = serde_json::from_value(send(agent().get(&url), None)?)?;
    Ok(pulls
        .into_iter()
        .map(|p| PullRequest {
            number: p.number,
            title: p.title,
            author: p.user.map(|u| u.login),
            url: p.html_url,
            draft: p.draft,
            base: p.base.name,
            head: p.head.name,
            updated_at: p.updated_at,
            additions: None,
            deletions: None,
            changed_files: None,
            review: None,
            checks: None,
            files: None,
        })
        .collect())
}

const QUERY: &str = "query($owner: String!, $name: String!, $pulls: Int!, $files: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: $pulls, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number title url isDraft updatedAt baseRefName headRefName
        additions deletions changedFiles reviewDecision
        author { login }
        files(first: $files) { nodes { path additions deletions changeType } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}";

fn graphql_pulls(repo: &GitHubRepo, token: &str) -> Result<Vec<PullRequest>> {
    let body = json!({ "query": QUERY, "variables": { "owner": repo.owner, "name": repo.name, "pulls": MAX_PULLS, "files": MAX_FILES } });
    let resp = agent()
        .post(format!("{}/graphql", api_base()))
        .header("User-Agent", "Gitlands")
        .header("Authorization", format!("Bearer {token}"))
        .send_json(&body);
    parse_graphql(finish(resp, true)?)
}

/// Pull requests from the GraphQL answer (separate from the request, for tests).
pub fn parse_graphql(body: Value) -> Result<Vec<PullRequest>> {
    if let Some(errors) = body.get("errors").and_then(Value::as_array).filter(|e| !e.is_empty()) {
        let msg = errors.iter().filter_map(|e| e.get("message").and_then(Value::as_str)).collect::<Vec<_>>().join("; ");
        if body.pointer("/data/repository").is_none_or(Value::is_null) {
            return Err(anyhow!("GitHub couldn't show this repository's pull requests: {msg}"));
        }
    }
    let nodes = body.pointer("/data/repository/pullRequests/nodes").and_then(Value::as_array).cloned().unwrap_or_default();
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let n = |v: &Value, k: &str| v.get(k).and_then(Value::as_u64).map(|x| x as u32);
    Ok(nodes
        .iter()
        .map(|p| PullRequest {
            number: n(p, "number").unwrap_or(0),
            title: s(p, "title"),
            author: p.pointer("/author/login").and_then(Value::as_str).map(str::to_string),
            url: s(p, "url"),
            draft: p.get("isDraft").and_then(Value::as_bool).unwrap_or(false),
            base: s(p, "baseRefName"),
            head: s(p, "headRefName"),
            updated_at: s(p, "updatedAt"),
            additions: n(p, "additions"),
            deletions: n(p, "deletions"),
            changed_files: n(p, "changedFiles"),
            review: match p.get("reviewDecision").and_then(Value::as_str) {
                Some("APPROVED") => Some(PullReview::Approved),
                Some("CHANGES_REQUESTED") => Some(PullReview::ChangesRequested),
                Some("REVIEW_REQUIRED") => Some(PullReview::ReviewRequired),
                _ => None,
            },
            checks: match p.pointer("/commits/nodes/0/commit/statusCheckRollup/state").and_then(Value::as_str) {
                Some("SUCCESS") => Some(PullChecks::Success),
                Some("FAILURE" | "ERROR") => Some(PullChecks::Failure),
                Some("PENDING" | "EXPECTED") => Some(PullChecks::Pending),
                _ => None,
            },
            files: Some(
                p.pointer("/files/nodes")
                    .and_then(Value::as_array)
                    .map(|fs| {
                        fs.iter()
                            .map(|f| PullFile { path: s(f, "path"), additions: n(f, "additions").unwrap_or(0), deletions: n(f, "deletions").unwrap_or(0), change: s(f, "changeType").to_lowercase() })
                            .collect()
                    })
                    .unwrap_or_default(),
            ),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_github_repository_of_a_remote() {
        let r = |u: &str| repo_from_url(u).map(|r| format!("{}/{} {}", r.owner, r.name, r.url));
        assert_eq!(r("https://github.com/octo/hello.git"), Some("octo/hello https://github.com/octo/hello".into()));
        assert_eq!(r("git@github.com:octo/hello.git"), Some("octo/hello https://github.com/octo/hello".into()));
        assert_eq!(r("ssh://git@github.com/octo/hello"), Some("octo/hello https://github.com/octo/hello".into()));
        assert_eq!(r("https://gitlab.com/octo/hello"), None);
        assert_eq!(r("https://github.com/octo"), None);
        assert_eq!(r("C:/code/hello"), None);
    }

    #[test]
    fn reads_pull_requests_from_graphql() {
        let body = json!({ "data": { "repository": { "pullRequests": { "nodes": [{
            "number": 7, "title": "Add a cart", "url": "https://github.com/o/r/pull/7", "isDraft": false,
            "updatedAt": "2026-12-01T10:00:00Z", "baseRefName": "main", "headRefName": "cart",
            "additions": 30, "deletions": 4, "changedFiles": 2, "reviewDecision": "CHANGES_REQUESTED",
            "author": { "login": "alice" },
            "files": { "nodes": [
                { "path": "web/cart.ts", "additions": 25, "deletions": 0, "changeType": "ADDED" },
                { "path": "web/app.ts", "additions": 5, "deletions": 4, "changeType": "MODIFIED" }
            ] },
            "commits": { "nodes": [{ "commit": { "statusCheckRollup": { "state": "FAILURE" } } }] }
        }, {
            "number": 8, "title": "Draft", "url": "u", "isDraft": true, "updatedAt": "", "baseRefName": "main", "headRefName": "x",
            "additions": 0, "deletions": 0, "changedFiles": 0, "reviewDecision": null, "author": null,
            "files": { "nodes": [] }, "commits": { "nodes": [{ "commit": { "statusCheckRollup": null } }] }
        }] } } } });
        let pulls = parse_graphql(body).unwrap();
        assert_eq!(pulls.len(), 2);
        let p = &pulls[0];
        assert_eq!((p.number, p.author.as_deref(), p.review, p.checks), (7, Some("alice"), Some(PullReview::ChangesRequested), Some(PullChecks::Failure)));
        let files = p.files.as_ref().unwrap();
        assert_eq!((files[0].path.as_str(), files[0].change.as_str(), files[1].deletions), ("web/cart.ts", "added", 4));
        assert_eq!((pulls[1].draft, pulls[1].review, pulls[1].checks, pulls[1].author.clone()), (true, None, None, None));
    }

    #[test]
    fn graphql_errors_become_messages() {
        let err = parse_graphql(json!({ "data": { "repository": null }, "errors": [{ "message": "Could not resolve to a Repository" }] })).unwrap_err();
        assert!(err.to_string().contains("Could not resolve"), "{err}");
    }

    #[test]
    fn a_given_token_wins() {
        assert_eq!(find_token(Some("  abc  ".into())).map(|t| (t.0, t.1)), Some(("abc".into(), "token")));
    }
}
