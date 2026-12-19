//! Light Git actions from the map (§6.6): stage and unstage, diffs, and reading a file for the
//! read-only viewer. Uses the user's `git`, like `status`. No commit, push or anything that
//! rewrites history.

use crate::types::{FileContent, FileDiff};
use crate::util::{git, git_opt, git_raw};
use anyhow::{bail, Context, Result};
use std::io::Read;
use std::path::Path;

/// Files bigger than this are cut off in the viewer.
const MAX_VIEW: usize = 4 * 1024 * 1024;
/// Diffs bigger than this are cut off.
const MAX_DIFF: usize = 2 * 1024 * 1024;

/// A repo-relative path that stays inside the repo ("" = the whole repo).
fn check_path(path: &str) -> Result<&str> {
    let p = path.trim_matches('/');
    if p.starts_with('/') || p.contains(':') && cfg!(windows) || p.split('/').any(|s| s == "..") || p.contains('\\') {
        bail!("not a path inside the repository: {path}");
    }
    Ok(p)
}

/// A pathspec that means exactly this path (no glob characters, no magic).
fn literal(path: &str) -> String {
    if path.is_empty() {
        ":(literal).".into()
    } else {
        format!(":(literal){path}")
    }
}

fn pathspecs(paths: &[String]) -> Result<Vec<String>> {
    if paths.is_empty() {
        bail!("nothing to stage");
    }
    paths.iter().map(|p| check_path(p).map(literal)).collect()
}

fn run_with_paths(root: &Path, args: &[&str], paths: &[String]) -> Result<()> {
    let specs = pathspecs(paths)?;
    let mut all: Vec<&str> = args.to_vec();
    all.push("--");
    all.extend(specs.iter().map(String::as_str));
    git_raw(root, &all)?;
    Ok(())
}

/// `git add -A` the paths (files or folders): new, changed and deleted files alike. For a
/// conflicted file this marks the conflict as resolved.
pub fn stage_paths(root: &Path, paths: &[String]) -> Result<()> {
    run_with_paths(root, &["add", "-A"], paths)
}

/// Take the paths out of the index again, keeping the working-tree changes.
pub fn unstage_paths(root: &Path, paths: &[String]) -> Result<()> {
    if git_opt(root, &["rev-parse", "--verify", "-q", "HEAD"]).is_some() {
        run_with_paths(root, &["restore", "--staged"], paths)
    } else {
        // Before the first commit there's nothing to restore from: just forget the files.
        run_with_paths(root, &["rm", "--cached", "-r", "-q"], paths)
    }
}

fn is_binary(data: &[u8]) -> bool {
    data[..data.len().min(8000)].contains(&0)
}

fn content(path: &str, rev: Option<String>, mut data: Vec<u8>, size: u64) -> FileContent {
    if is_binary(&data) {
        return FileContent { path: path.into(), rev, text: None, binary: true, size, truncated: false };
    }
    let truncated = data.len() > MAX_VIEW;
    if truncated {
        data.truncate(MAX_VIEW);
        // Don't end mid-line.
        if let Some(nl) = data.iter().rposition(|b| *b == b'\n') {
            data.truncate(nl + 1);
        }
    }
    FileContent { path: path.into(), rev, text: Some(String::from_utf8_lossy(&data).into_owned()), binary: false, size, truncated }
}

/// A file's text for the viewer: from the working tree, or as it was at `rev` (a commit).
pub fn read_file(root: &Path, path: &str, rev: Option<String>) -> Result<FileContent> {
    let path = check_path(path)?;
    if path.is_empty() {
        bail!("pick a file to view");
    }
    if let Some(r) = rev.as_deref() {
        if r.starts_with('-') || r.contains(':') {
            bail!("not a commit: {r}");
        }
        let data = git_raw(root, &["show", &format!("{r}:{path}")]).with_context(|| format!("{path} didn't exist at {r}"))?;
        let size = data.len() as u64;
        return Ok(content(path, rev, data, size));
    }
    let abs = root.join(path);
    let meta = std::fs::metadata(&abs).with_context(|| format!("{path} isn't on disk (deleted?)"))?;
    if !meta.is_file() {
        bail!("{path} is not a file");
    }
    let mut data = Vec::new();
    std::fs::File::open(&abs)?.take(MAX_VIEW as u64 + 1).read_to_end(&mut data)?;
    Ok(content(path, None, data, meta.len()))
}

/// Images bigger than this aren't shown in a Markdown preview.
const MAX_IMAGE: usize = 8 * 1024 * 1024;

/// An image in the repo as a `data:` URL, for Markdown previews (working tree, or at `rev`).
pub fn read_image(root: &Path, path: &str, rev: Option<String>) -> Result<String> {
    use base64::Engine;
    let path = check_path(path)?;
    let ext = path.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        // Shown with <img>, where an SVG's scripts never run.
        "svg" => "image/svg+xml",
        _ => bail!("{path} isn't an image"),
    };
    let data = match rev.as_deref() {
        Some(r) if r.starts_with('-') || r.contains(':') => bail!("not a commit: {r}"),
        Some(r) => git_raw(root, &["show", &format!("{r}:{path}")]).with_context(|| format!("{path} didn't exist at {r}"))?,
        None => {
            let mut data = Vec::new();
            std::fs::File::open(root.join(path)).with_context(|| format!("{path} isn't on disk"))?.take(MAX_IMAGE as u64 + 1).read_to_end(&mut data)?;
            data
        }
    };
    if data.len() > MAX_IMAGE {
        bail!("{path} is too big to preview");
    }
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(data)))
}

fn untracked(root: &Path, path: &str) -> bool {
    git_opt(root, &["ls-files", "--others", "--exclude-standard", "--", &literal(path)]).is_some_and(|s| !s.trim().is_empty())
}

/// The changes to one file: staged (index vs HEAD) or unstaged (working tree vs index), as a
/// unified diff. An untracked file shows as entirely added.
pub fn get_diff(root: &Path, path: &str, staged: bool) -> Result<FileDiff> {
    let path = check_path(path)?;
    let mut text = if !staged && untracked(root, path) {
        let data = std::fs::read(root.join(path))?;
        if is_binary(&data) {
            format!("diff --git a/{path} b/{path}\nnew file\nBinary files /dev/null and b/{path} differ\n")
        } else {
            let body = String::from_utf8_lossy(&data);
            let lines: Vec<&str> = body.lines().collect();
            let mut t = format!("diff --git a/{path} b/{path}\nnew file\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{} @@\n", lines.len());
            for l in lines {
                t.push('+');
                t.push_str(l);
                t.push('\n');
            }
            t
        }
    } else {
        let mut args = vec!["diff", "--no-color", "--no-ext-diff", "-M"];
        if staged {
            args.push("--cached");
        }
        let spec = literal(path);
        args.extend(["--", spec.as_str()]);
        git(root, &args)?
    };
    let binary = text.lines().any(|l| l.starts_with("Binary files "));
    let truncated = text.len() > MAX_DIFF;
    if truncated {
        let mut cut = MAX_DIFF;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(text[..cut].rfind('\n').map_or(cut, |n| n + 1));
    }
    Ok(FileDiff { path: path.into(), staged, text, binary, truncated })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repo::status::get_status;
    use std::process::Command;

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let git = |args: &[&str]| {
            let ok = Command::new("git")
                .current_dir(dir.path())
                .args(["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
                .args(args)
                .status()
                .unwrap()
                .success();
            assert!(ok, "git {args:?}");
        };
        git(&["init", "-q"]);
        std::fs::create_dir_all(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("src/a.ts"), "one\ntwo\n").unwrap();
        std::fs::write(dir.path().join("b [x].md"), "# b\n").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "first"]);
        dir
    }

    fn flags(root: &Path, path: &str) -> Option<(bool, bool)> {
        get_status(root).unwrap().entries.iter().find(|e| e.path == path).map(|e| (e.staged, e.unstaged))
    }

    #[test]
    fn stage_and_unstage() {
        let d = repo();
        let root = d.path();
        std::fs::write(root.join("src/a.ts"), "one\nTWO\n").unwrap();
        std::fs::write(root.join("src/new.ts"), "new\n").unwrap();
        std::fs::write(root.join("b [x].md"), "# b!\n").unwrap();
        assert_eq!(flags(root, "src/a.ts"), Some((false, true)));

        // A folder at once, and a name with glob characters taken literally.
        stage_paths(root, &["src".into(), "b [x].md".into()]).unwrap();
        assert_eq!(flags(root, "src/a.ts"), Some((true, false)));
        assert_eq!(flags(root, "src/new.ts"), Some((true, false)));
        assert_eq!(flags(root, "b [x].md"), Some((true, false)));

        // Partly staged: both flags.
        std::fs::write(root.join("src/a.ts"), "one\nTWO\nthree\n").unwrap();
        assert_eq!(flags(root, "src/a.ts"), Some((true, true)));

        unstage_paths(root, &["src/a.ts".into(), "src/new.ts".into()]).unwrap();
        assert_eq!(flags(root, "src/a.ts"), Some((false, true)));
        assert_eq!(flags(root, "src/new.ts"), Some((false, true)));
        // The working-tree edit is kept.
        assert_eq!(std::fs::read_to_string(root.join("src/a.ts")).unwrap(), "one\nTWO\nthree\n");
    }

    #[test]
    fn diffs() {
        let d = repo();
        let root = d.path();
        std::fs::write(root.join("src/a.ts"), "one\nTWO\n").unwrap();
        let un = get_diff(root, "src/a.ts", false).unwrap();
        assert!(un.text.contains("-two\n+TWO\n"), "{}", un.text);
        assert!(get_diff(root, "src/a.ts", true).unwrap().text.is_empty());
        stage_paths(root, &["src/a.ts".into()]).unwrap();
        assert!(get_diff(root, "src/a.ts", true).unwrap().text.contains("+TWO"));

        std::fs::write(root.join("src/new.ts"), "x\ny").unwrap();
        let new = get_diff(root, "src/new.ts", false).unwrap();
        assert!(new.text.ends_with("@@ -0,0 +1,2 @@\n+x\n+y\n"), "{}", new.text);
    }

    #[test]
    fn reads_files_now_and_then() {
        let d = repo();
        let root = d.path();
        std::fs::write(root.join("src/a.ts"), "changed\n").unwrap();
        assert_eq!(read_file(root, "src/a.ts", None).unwrap().text.as_deref(), Some("changed\n"));
        assert_eq!(read_file(root, "src/a.ts", Some("HEAD".into())).unwrap().text.as_deref(), Some("one\ntwo\n"));
        std::fs::write(root.join("img.bin"), [0u8, 1, 2, 3]).unwrap();
        let bin = read_file(root, "img.bin", None).unwrap();
        assert!(bin.binary && bin.text.is_none() && bin.size == 4);
        assert!(read_file(root, "../outside.txt", None).is_err());
        std::fs::write(root.join("dot.png"), [137u8, 80, 78, 71]).unwrap();
        assert_eq!(read_image(root, "dot.png", None).unwrap(), "data:image/png;base64,iVBORw==");
        assert!(read_image(root, "src/a.ts", None).is_err());
        assert!(read_image(root, "../x.png", None).is_err());
        assert!(read_file(root, "src/a.ts", Some("--output=x".into())).is_err());
        assert!(stage_paths(root, &["../x".into()]).is_err());
    }
}
