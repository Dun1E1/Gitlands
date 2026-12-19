//! Repositories that aren't on disk: clone them (or fetch, if cloned before) into the app's cache
//! with the user's own `git`, so private repos use whatever sign-in git already has (Git
//! Credential Manager, SSH keys). Gitlands never sees a password.

use crate::types::{RemoteRepo, RepoEvent};
use crate::util::to_slash;
use crate::watch::Sink;
use anyhow::{anyhow, bail, Context, Result};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;

/// A parsed remote: the URL handed to git, and where its clone lives under the cache.
#[derive(Debug, Clone, PartialEq)]
pub struct RemoteSpec {
    pub url: String,
    pub host: String,
    /// Path segments after the host, without a trailing `.git` (e.g. ["owner", "repo"]).
    pub segments: Vec<String>,
}

impl RemoteSpec {
    pub fn name(&self) -> String {
        self.segments.join("/")
    }
}

/// Understand what the user typed: `https://host/owner/repo(.git)`, `http://…`, `ssh://[user@]host[:port]/path`,
/// `user@host:owner/repo` (scp style), `file:///path/to/repo`, `host.tld/owner/repo`, or `owner/repo` (GitHub).
pub fn parse_remote(input: &str) -> Option<RemoteSpec> {
    let s = input.trim().trim_end_matches('/');
    if s.is_empty() || s.chars().any(char::is_whitespace) {
        return None;
    }
    let (url, host, path) = if let Some(rest) = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://")) {
        let (authority, path) = rest.split_once('/')?;
        let host = authority.rsplit('@').next()?.split(':').next()?;
        (s.to_string(), host.to_string(), path.to_string())
    } else if let Some(rest) = s.strip_prefix("file://") {
        // file:///C:/code/repo → segments ["code", "repo"] (drive letters dropped).
        let path: Vec<&str> = rest.split('/').filter(|p| !p.is_empty() && !p.ends_with(':')).collect();
        (s.to_string(), "file".into(), path.join("/"))
    } else if let Some(rest) = s.strip_prefix("ssh://") {
        let (authority, path) = rest.split_once('/')?;
        let host = authority.rsplit('@').next()?.split(':').next()?;
        (s.to_string(), host.to_string(), path.to_string())
    } else if let Some((user_host, path)) = s.split_once(':').filter(|(uh, _)| uh.contains('@') && !uh.contains('/')) {
        let host = user_host.rsplit('@').next()?;
        (s.to_string(), host.to_string(), path.to_string())
    } else if s.contains(':') || s.contains('\\') || s.starts_with('.') || s.starts_with('/') || s.starts_with('~') {
        return None; // a local path, not a remote
    } else {
        let parts: Vec<&str> = s.split('/').collect();
        match parts.as_slice() {
            [owner, repo] => (format!("https://github.com/{owner}/{repo}"), "github.com".into(), format!("{owner}/{repo}")),
            [host, rest @ ..] if host.contains('.') && rest.len() >= 2 => (format!("https://{s}"), host.to_string(), rest.join("/")),
            _ => return None,
        }
    };
    let mut segments: Vec<String> = path.split('/').filter(|p| !p.is_empty()).map(str::to_string).collect();
    if let Some(last) = segments.last_mut() {
        if let Some(stripped) = last.strip_suffix(".git") {
            *last = stripped.to_string();
        }
    }
    let ok = |p: &str| !p.is_empty() && p != "." && p != ".." && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_.~".contains(c));
    if host.is_empty() || !ok(&host) || segments.is_empty() || !segments.iter().all(|p| ok(p)) {
        return None;
    }
    Some(RemoteSpec { url, host: host.to_ascii_lowercase(), segments })
}

/// The URL with any `user:token@` removed, safe to show and log.
pub fn redact(url: &str) -> String {
    for scheme in ["https://", "http://", "ssh://"] {
        if let Some(rest) = url.strip_prefix(scheme) {
            let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
            if let Some((user, host)) = authority.rsplit_once('@') {
                if scheme == "ssh://" && !user.contains(':') {
                    return url.to_string(); // ssh://git@host is a user name, not a secret
                }
                return format!("{scheme}{host}/{path}");
            }
        }
    }
    url.to_string()
}

/// Where cloned repos live: `<cache>/Gitlands/remotes`. `GITLANDS_REMOTES_DIR` overrides it (tests).
pub fn remotes_dir() -> Result<PathBuf> {
    if let Some(d) = std::env::var_os("GITLANDS_REMOTES_DIR") {
        return Ok(PathBuf::from(d));
    }
    Ok(dirs::cache_dir().ok_or_else(|| anyhow!("no cache directory on this system"))?.join("Gitlands").join("remotes"))
}

pub fn clone_dir(spec: &RemoteSpec) -> Result<PathBuf> {
    let mut d = remotes_dir()?.join(&spec.host);
    for s in &spec.segments {
        d.push(s);
    }
    Ok(d)
}

// ---------------------------------------------------------------------------------------
// Running git with progress and cancellation.

static BUSY: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);
static CHILD: Mutex<Option<Child>> = Mutex::new(None);

/// Stop the clone or fetch in progress, if any.
pub fn cancel() {
    CANCEL.store(true, Ordering::SeqCst);
    if let Some(c) = CHILD.lock().unwrap().as_mut() {
        let _ = c.kill();
    }
}

fn git_cmd() -> Command {
    let mut cmd = Command::new("git");
    cmd.args(["-c", "color.ui=never"])
        // No hidden terminal prompt to hang on: GCM's own sign-in window still appears.
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C");
    // SSH: never prompt (there's no terminal), but accept a host's key the first time.
    if std::env::var_os("GIT_SSH_COMMAND").is_none() && !has_git_config("core.sshCommand") {
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

fn has_git_config(key: &str) -> bool {
    let mut c = Command::new("git");
    c.args(["config", "--get", key]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    c.output().map(|o| o.status.success() && !o.stdout.is_empty()).unwrap_or(false)
}

/// "Receiving objects:  45% (450/1000), 1.2 MiB" → ("Receiving objects", Some(45)).
pub fn parse_progress(line: &str) -> Option<(String, Option<u32>)> {
    let line = line.trim().trim_start_matches("remote:").trim();
    let (phase, rest) = line.split_once(':')?;
    if phase.is_empty() || phase.len() > 40 || !phase.chars().all(|c| c.is_ascii_alphabetic() || c == ' ') {
        return None;
    }
    // Only lines with a percentage count as progress; everything else (errors included) is kept as output.
    let (num, _) = rest.split_once('%')?;
    let pct = num.trim().parse::<u32>().ok().filter(|p| *p <= 100)?;
    Some((phase.trim().to_string(), Some(pct)))
}

/// Run git, streaming its progress to `sink`. Fails with git's last lines of output.
fn run_git(args: &[&str], cwd: Option<&Path>, url: &str, sink: Option<&Sink>) -> Result<()> {
    let mut cmd = git_cmd();
    if let Some(d) = cwd {
        cmd.current_dir(d);
    }
    let mut child = cmd
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .context("failed to run `git` — is it installed and on PATH?")?;
    let mut stderr = child.stderr.take().unwrap();
    *CHILD.lock().unwrap() = Some(child);

    // Read stderr on its own thread: after a cancel, helper processes may hold the pipe open.
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut line = Vec::new();
        while let Ok(n) = stderr.read(&mut buf) {
            if n == 0 {
                break;
            }
            for &b in &buf[..n] {
                if b == b'\r' || b == b'\n' {
                    if !line.is_empty() && tx.send(String::from_utf8_lossy(&line).into_owned()).is_err() {
                        return;
                    }
                    line.clear();
                } else {
                    line.push(b);
                }
            }
        }
        if !line.is_empty() {
            let _ = tx.send(String::from_utf8_lossy(&line).into_owned());
        }
    });

    let mut tail: Vec<String> = Vec::new();
    let mut last: Option<(String, Option<u32>)> = None;
    let status = loop {
        if CANCEL.load(Ordering::SeqCst) {
            if let Some(mut c) = CHILD.lock().unwrap().take() {
                let _ = c.kill();
                let _ = c.wait();
            }
            bail!("Cancelled.");
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(l) => {
                if let Some(p) = parse_progress(&l) {
                    if last.as_ref() != Some(&p) {
                        if let Some(s) = sink {
                            s(RepoEvent::CloneProgress { url: redact(url), phase: p.0.clone(), percent: p.1 });
                        }
                        last = Some(p);
                    }
                } else {
                    tail.push(l);
                    if tail.len() > 12 {
                        tail.remove(0);
                    }
                }
                continue;
            }
            Err(mpsc::RecvTimeoutError::Timeout) | Err(mpsc::RecvTimeoutError::Disconnected) => {}
        }
        let done = CHILD.lock().unwrap().as_mut().map(|c| c.try_wait()).transpose()?.flatten();
        if let Some(st) = done {
            // Drain whatever git printed last.
            while let Ok(l) = rx.recv_timeout(Duration::from_millis(50)) {
                if parse_progress(&l).is_none() {
                    tail.push(l);
                }
            }
            CHILD.lock().unwrap().take();
            break st;
        }
    };
    if !status.success() {
        bail!(explain_failure(url, &tail.join("\n")));
    }
    Ok(())
}

/// Turn git's error output into something a person can act on.
pub fn explain_failure(url: &str, stderr: &str) -> String {
    let shown = redact(url);
    let e = stderr.to_ascii_lowercase();
    let auth = [
        "authentication failed",
        "could not read username",
        "could not read password",
        "terminal prompts disabled",
        "permission denied",
        "repository not found",
        "not found",
        "403",
        "access denied",
        "host key verification failed",
    ];
    if e.contains("could not resolve host") || (e.contains("unable to access") && e.contains("resolve")) {
        return format!("Couldn't reach the server for {shown}. Check your internet connection and the address.");
    }
    if auth.iter().any(|k| e.contains(k)) {
        return format!(
            "Couldn't open {shown}. The address may be wrong, or the repository is private and git isn't signed in to it. \
             Gitlands uses your own git sign-in: run `git clone {shown}` in a terminal once (or sign in through Git Credential Manager), then try again."
        );
    }
    if e.contains("filename too long") {
        return format!(
            "Downloaded {shown}, but some of its file paths are too long for Windows to write. \
             Run `git config --global core.longpaths true` in a terminal, then try again."
        );
    }
    if e.contains("checkout failed") {
        // git's last lines are just "retry with git restore"; the first error says what went wrong.
        let first = stderr.lines().find(|l| l.trim_start().starts_with("error:") || l.trim_start().starts_with("fatal:"));
        let why = first.map(|l| format!(" ({})", l.trim())).unwrap_or_default();
        return format!("Downloaded {shown}, but some of its files couldn't be written to disk{why}.");
    }
    let detail = stderr.lines().rfind(|l| !l.trim().is_empty()).unwrap_or("unknown error").trim();
    format!("Couldn't download {shown}: {detail}")
}

struct BusyGuard;
impl Drop for BusyGuard {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::SeqCst);
    }
}

/// Clone `input` (or fetch it, if it was cloned before) and return the local path to open.
pub fn clone_remote(input: &str, sink: Option<&Sink>) -> Result<String> {
    let spec = parse_remote(input).ok_or_else(|| {
        anyhow!("“{}” doesn't look like a repository address. Try https://github.com/owner/repo, git@github.com:owner/repo.git or owner/repo.", input.trim())
    })?;
    if BUSY.swap(true, Ordering::SeqCst) {
        bail!("Another repository is still downloading. Wait for it, or cancel it first.");
    }
    let _guard = BusyGuard;
    CANCEL.store(false, Ordering::SeqCst);

    let dir = clone_dir(&spec)?;
    if dir.join(".git").is_dir() {
        update(&spec, &dir, sink)?;
    } else {
        // Clone next to the target and move it into place, so an interrupted clone leaves nothing half-done.
        let partial = dir.with_file_name(format!("{}.partial", dir.file_name().unwrap().to_string_lossy()));
        let _ = std::fs::remove_dir_all(&partial);
        if dir.exists() {
            std::fs::remove_dir_all(&dir).with_context(|| format!("couldn't clear {}", dir.display()))?;
        }
        std::fs::create_dir_all(partial.parent().unwrap())?;
        // core.longpaths: Windows otherwise refuses paths over 260 characters, and the setting stays in the clone's config.
        let res = run_git(&["clone", "-c", "core.longpaths=true", "--progress", "--", &spec.url, &partial.to_string_lossy()], None, &spec.url, sink);
        if let Err(e) = res {
            let _ = std::fs::remove_dir_all(&partial);
            return Err(e);
        }
        std::fs::rename(&partial, &dir).with_context(|| format!("couldn't move the clone into {}", dir.display()))?;
    }
    Ok(to_slash(&dir))
}

/// Bring an earlier clone up to date with its remote's default branch.
fn update(spec: &RemoteSpec, dir: &Path, sink: Option<&Sink>) -> Result<()> {
    let d = Some(dir);
    // The address may carry a new token; keep origin pointed at what the user typed.
    run_git(&["remote", "set-url", "origin", &spec.url], d, &spec.url, None)?;
    run_git(&["fetch", "--progress", "--prune", "--tags", "--force", "origin"], d, &spec.url, sink)?;
    // The default branch may have changed upstream; this is a no-op network check otherwise.
    let _ = run_git(&["remote", "set-head", "origin", "--auto"], d, &spec.url, None);
    // Clones made before Gitlands set this would fail to check out long paths on Windows.
    run_git(&["config", "core.longpaths", "true"], d, &spec.url, None)?;
    // This clone belongs to Gitlands (nobody edits it), so match the remote's default branch exactly.
    let upstream = crate::util::git(dir, &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "origin/HEAD".into());
    let branch = upstream.strip_prefix("origin/").filter(|b| *b != "HEAD").unwrap_or("main").to_string();
    run_git(&["checkout", "--force", "--quiet", "-B", &branch, &upstream], d, &spec.url, None)?;
    Ok(())
}

// ---------------------------------------------------------------------------------------
// Repos cloned earlier.

/// Every repo under the remotes folder, most recently updated first.
pub fn list_remotes() -> Result<Vec<RemoteRepo>> {
    let base = remotes_dir()?;
    let mut out = vec![];
    if !base.is_dir() {
        return Ok(out);
    }
    fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
        if dir.join(".git").is_dir() {
            out.push(dir.to_path_buf());
            return;
        }
        if depth == 0 {
            return;
        }
        if let Ok(rd) = std::fs::read_dir(dir) {
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() && !p.to_string_lossy().ends_with(".partial") {
                    walk(&p, depth - 1, out);
                }
            }
        }
    }
    let mut dirs = vec![];
    walk(&base, 16, &mut dirs);
    for d in dirs {
        let url = crate::util::git(&d, &["config", "--get", "remote.origin.url"]).map(|s| redact(s.trim())).unwrap_or_default();
        let rel = d.strip_prefix(&base).unwrap_or(&d);
        let name = to_slash(rel).split_once('/').map(|(_, n)| n.to_string()).unwrap_or_default();
        let modified = std::fs::metadata(d.join(".git").join("FETCH_HEAD"))
            .or_else(|_| std::fs::metadata(d.join(".git").join("HEAD")))
            .and_then(|m| m.modified())
            .ok()
            .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339());
        out.push(RemoteRepo { url, name, path: to_slash(&d), updated_at: modified });
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

/// Delete a cloned repo to free disk space. Only paths inside the remotes folder are accepted.
pub fn remove_remote(path: &str) -> Result<()> {
    let base = crate::util::dunce_canonicalize(&remotes_dir()?)?;
    let target = crate::util::dunce_canonicalize(Path::new(path))?;
    if target == base || !target.starts_with(&base) || !target.join(".git").is_dir() {
        bail!("{path} isn't a repository Gitlands downloaded");
    }
    crate::watch::unwatch_repo(&target);
    std::fs::remove_dir_all(&target).with_context(|| format!("couldn't delete {}", target.display()))?;
    // Tidy up now-empty owner/host folders.
    let mut p = target.parent();
    while let Some(d) = p {
        if d == base || std::fs::remove_dir(d).is_err() {
            break;
        }
        p = d.parent();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(s: &str) -> Option<(String, String, String)> {
        parse_remote(s).map(|r| (r.url.clone(), r.host.clone(), r.name()))
    }

    #[test]
    fn parses_remote_addresses() {
        let gh = |n: &str| Some((format!("https://github.com/{n}"), "github.com".to_string(), n.to_string()));
        assert_eq!(spec("octo/hello"), gh("octo/hello"));
        assert_eq!(
            spec("https://github.com/octo/hello.git"),
            Some(("https://github.com/octo/hello.git".into(), "github.com".into(), "octo/hello".into()))
        );
        assert_eq!(spec("https://gitlab.com/group/sub/proj/"), Some(("https://gitlab.com/group/sub/proj".into(), "gitlab.com".into(), "group/sub/proj".into())));
        assert_eq!(
            spec("git@github.com:octo/hello.git"),
            Some(("git@github.com:octo/hello.git".into(), "github.com".into(), "octo/hello".into()))
        );
        assert_eq!(
            spec("ssh://git@example.org:2222/team/app.git"),
            Some(("ssh://git@example.org:2222/team/app.git".into(), "example.org".into(), "team/app".into()))
        );
        assert_eq!(
            spec("codeberg.org/owner/repo"),
            Some(("https://codeberg.org/owner/repo".into(), "codeberg.org".into(), "owner/repo".into()))
        );
        assert_eq!(spec("https://x-access-token:SECRET@github.com/o/r").map(|s| s.1), Some("github.com".into()));
        assert_eq!(spec("file:///C:/code/my-repo").map(|s| (s.1, s.2)), Some(("file".into(), "code/my-repo".into())));
    }

    #[test]
    fn rejects_local_paths_and_junk() {
        for s in ["", "C:\\code\\repo", "C:/code/repo", "./repo", "../repo", "/home/me/repo", "~/repo", "just-a-name", "a b/c", "https://github.com/", "https://github.com/o/.."] {
            assert_eq!(parse_remote(s), None, "{s:?}");
        }
    }

    #[test]
    fn redacts_credentials() {
        assert_eq!(redact("https://user:tok@github.com/o/r.git"), "https://github.com/o/r.git");
        assert_eq!(redact("https://tok@github.com/o/r"), "https://github.com/o/r");
        assert_eq!(redact("ssh://git@host/o/r"), "ssh://git@host/o/r");
        assert_eq!(redact("git@github.com:o/r.git"), "git@github.com:o/r.git");
    }

    #[test]
    fn parses_git_progress() {
        assert_eq!(parse_progress("Receiving objects:  45% (450/1000), 1.20 MiB | 2.00 MiB/s"), Some(("Receiving objects".into(), Some(45))));
        assert_eq!(parse_progress("remote: Counting objects: 100% (12/12), done."), Some(("Counting objects".into(), Some(100))));
        assert_eq!(parse_progress("remote: Enumerating objects: 1234, done."), None);
        assert_eq!(parse_progress("Cloning into 'x'..."), None);
        assert_eq!(parse_progress("fatal: repository 'https://github.com/o/r/' not found"), None);
    }

    #[test]
    fn explains_failures() {
        assert!(explain_failure("https://t@github.com/o/r", "fatal: Authentication failed for 'https://github.com/o/r/'").contains("private"));
        assert!(!explain_failure("https://t@github.com/o/r", "fatal: Authentication failed").contains("t@"));
        assert!(explain_failure("https://nope.invalid/o/r", "fatal: unable to access 'x': Could not resolve host: nope.invalid").contains("internet"));
        // Checkout failures: git's last line ("retry with git restore") isn't the reason.
        let tail = "error: unable to create file src/a.cs: Filename too long\nwarning: Clone succeeded, but checkout failed.\nand retry with 'git restore --source=HEAD :/'";
        assert!(explain_failure("https://github.com/o/r", tail).contains("too long"));
        let bad = "error: invalid path 'a/aux:b'\nfatal: unable to checkout working tree\nwarning: Clone succeeded, but checkout failed.";
        assert!(explain_failure("https://github.com/o/r", bad).contains("(error: invalid path 'a/aux:b')"));
    }
}
