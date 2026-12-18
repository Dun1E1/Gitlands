use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

/// FNV-1a 64-bit hash of a repo-relative path, as 16 lowercase hex chars.
/// Mirrored in `src/lib/hash.ts` — keep them identical.
pub fn node_id(path: &str) -> String {
    format!("{:016x}", fnv1a64(path.as_bytes()))
}

pub fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// Repo-relative path of the parent ("" for top-level entries). None for the root itself.
pub fn parent_path(path: &str) -> Option<&str> {
    if path.is_empty() {
        return None;
    }
    Some(match path.rfind('/') {
        Some(i) => &path[..i],
        None => "",
    })
}

pub fn file_name(path: &str) -> &str {
    match path.rfind('/') {
        Some(i) => &path[i + 1..],
        None => path,
    }
}

/// Normalize a filesystem path to "/" separators without the Windows verbatim prefix.
pub fn to_slash(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\\', "/");
    s.strip_prefix("//?/").map(str::to_string).unwrap_or(s)
}

/// Resolve the working-tree root of the repo that contains `path`.
pub fn discover_root(path: &Path) -> Result<PathBuf> {
    let abs = dunce_canonicalize(path).with_context(|| format!("path not found: {}", path.display()))?;
    let out = git(&abs, &["rev-parse", "--show-toplevel"])?;
    let top = out.trim();
    if top.is_empty() {
        bail!("not a git working tree: {}", abs.display());
    }
    Ok(dunce_canonicalize(Path::new(top))?)
}

/// Canonicalize without the `\\?\` prefix on Windows.
pub fn dunce_canonicalize(p: &Path) -> Result<PathBuf> {
    let c = std::fs::canonicalize(p)?;
    let s = c.to_string_lossy();
    if let Some(stripped) = s.strip_prefix(r"\\?\") {
        if !stripped.starts_with("UNC") {
            return Ok(PathBuf::from(stripped));
        }
    }
    Ok(c)
}

fn git_command(root: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(root)
        .args(["-c", "core.quotepath=off", "-c", "color.ui=never"])
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Run git and return raw output, failing on non-zero exit.
pub fn git_raw(root: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let out: Output = git_command(root)
        .args(args)
        .output()
        .context("failed to run `git` — is it installed and on PATH?")?;
    if !out.status.success() {
        bail!(
            "git {} failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(out.stdout)
}

pub fn git(root: &Path, args: &[&str]) -> Result<String> {
    Ok(String::from_utf8_lossy(&git_raw(root, args)?).into_owned())
}

/// Like `git` but returns None instead of failing (e.g. in an empty repo).
pub fn git_opt(root: &Path, args: &[&str]) -> Option<String> {
    git(root, args).ok()
}

/// Count lines the same way everywhere (scan and tree-at-commit): number of '\n',
/// plus one if the content doesn't end with a newline. Returns None for binary data.
pub fn count_lines(data: &[u8]) -> Option<u64> {
    let sniff = &data[..data.len().min(crate::config::BINARY_SNIFF_BYTES)];
    if sniff.contains(&0) {
        return None;
    }
    if data.is_empty() {
        return Some(0);
    }
    let n = data.iter().filter(|b| **b == b'\n').count() as u64;
    Some(if data.last() == Some(&b'\n') { n } else { n + 1 })
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

/// Language name from a file name (linguist-like, extension based).
pub fn language_for(name: &str) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    match lower.as_str() {
        "dockerfile" => return Some("Docker"),
        "makefile" | "gnumakefile" => return Some("Make"),
        "cmakelists.txt" => return Some("CMake"),
        "cargo.lock" | "package-lock.json" | "pnpm-lock.yaml" | "yarn.lock" | "poetry.lock"
        | "go.sum" | "gemfile.lock" | "composer.lock" | "bun.lockb" => return Some("Lockfile"),
        _ => {}
    }
    let ext = lower.rsplit_once('.').map(|(_, e)| e)?;
    Some(match ext {
        "ts" | "tsx" | "mts" | "cts" => "TypeScript",
        "js" | "jsx" | "mjs" | "cjs" => "JavaScript",
        "rs" => "Rust",
        "py" | "pyi" | "pyw" => "Python",
        "go" => "Go",
        "java" => "Java",
        "kt" | "kts" => "Kotlin",
        "c" | "h" => "C",
        "cc" | "cpp" | "cxx" | "hpp" | "hh" | "hxx" => "C++",
        "cs" => "C#",
        "rb" => "Ruby",
        "php" => "PHP",
        "swift" => "Swift",
        "scala" => "Scala",
        "lua" => "Lua",
        "sh" | "bash" | "zsh" | "fish" | "ps1" => "Shell",
        "md" | "mdx" | "markdown" | "rst" | "adoc" | "txt" => "Markdown",
        "json" | "jsonc" | "json5" => "JSON",
        "yaml" | "yml" => "YAML",
        "toml" => "TOML",
        "xml" | "ini" | "cfg" | "conf" | "properties" | "env" => "Config",
        "html" | "htm" => "HTML",
        "css" | "scss" | "sass" | "less" => "CSS",
        "vue" => "Vue",
        "svelte" => "Svelte",
        "sql" => "SQL",
        "png" | "jpg" | "jpeg" | "gif" | "svg" | "webp" | "ico" | "bmp" | "avif" => "Image",
        "ttf" | "otf" | "woff" | "woff2" => "Font",
        "mp3" | "wav" | "ogg" | "mp4" | "webm" | "mov" => "Media",
        "lock" => "Lockfile",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_stable() {
        // Pinned values: the TS mirror (src/lib/hash.test.ts) asserts the same ones.
        assert_eq!(node_id(""), "cbf29ce484222325");
        assert_eq!(node_id("A/C/D/F"), node_id("A/C/D/F"));
        assert_ne!(node_id("A"), node_id("B"));
    }

    #[test]
    fn line_counting() {
        assert_eq!(count_lines(b""), Some(0));
        assert_eq!(count_lines(b"a"), Some(1));
        assert_eq!(count_lines(b"a\n"), Some(1));
        assert_eq!(count_lines(b"a\nb"), Some(2));
        assert_eq!(count_lines(b"a\0b"), None);
    }

    #[test]
    fn paths() {
        assert_eq!(parent_path(""), None);
        assert_eq!(parent_path("a"), Some(""));
        assert_eq!(parent_path("a/b/c"), Some("a/b"));
        assert_eq!(file_name("a/b/c.ts"), "c.ts");
    }
}
