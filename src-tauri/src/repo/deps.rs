//! The import graph ("trade routes"): which files use which. Imports are read with light,
//! per-language patterns (no full parsing) and resolved to files in the repo; anything that
//! resolves outside it (npm packages, the standard library, …) is external and dropped.
//!
//! Languages: TypeScript/JavaScript (relative paths, `@/` and `~/` aliases), Python (absolute and
//! relative), Rust (`mod`, `use crate::/self::/super::`, other crates in the workspace), Go
//! (packages via `go.mod`), Java/Kotlin (via `package` declarations), C/C++ (`#include`) and
//! Ruby (`require_relative`).

use crate::types::{DepEdge, DepGraph, ScanOptions};
use anyhow::Result;
use rayon::prelude::*;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;
use std::sync::LazyLock;

/// Imports live near the top of a file; don't read huge generated files whole.
const MAX_READ: u64 = 256 * 1024;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Lang {
    Js,
    Python,
    Rust,
    Go,
    Jvm,
    C,
    Ruby,
}

fn lang_of(path: &str) -> Option<Lang> {
    let name = path.rsplit('/').next().unwrap_or(path);
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase())?;
    Some(match ext.as_str() {
        "ts" | "tsx" | "mts" | "cts" | "js" | "jsx" | "mjs" | "cjs" | "vue" | "svelte" => Lang::Js,
        "py" | "pyi" => Lang::Python,
        "rs" => Lang::Rust,
        "go" => Lang::Go,
        "java" | "kt" | "kts" => Lang::Jvm,
        "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" | "hh" | "hxx" | "m" | "mm" => Lang::C,
        "rb" => Lang::Ruby,
        _ => return None,
    })
}

// ---------------------------------------------------------------------------------------
// Paths

fn dir_of(path: &str) -> &str {
    path.rsplit_once('/').map(|(d, _)| d).unwrap_or("")
}

fn join(dir: &str, rel: &str) -> String {
    if dir.is_empty() {
        rel.to_string()
    } else if rel.is_empty() {
        dir.to_string()
    } else {
        format!("{dir}/{rel}")
    }
}

/// `dir` + a relative path with `.` / `..`, normalized; None if it climbs out of the repo.
fn join_norm(dir: &str, rel: &str) -> Option<String> {
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for seg in rel.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            s => parts.push(s),
        }
    }
    Some(parts.join("/"))
}

/// What the resolver knows about the repo.
struct Index {
    files: HashSet<String>,
    /// Every directory that contains a file (at any depth).
    dirs: HashSet<String>,
    /// File name → paths (for `#include` lookups).
    by_name: HashMap<String, Vec<String>>,
    /// Java/Kotlin: fully qualified class name → file, package → directory.
    jvm_classes: HashMap<String, String>,
    jvm_packages: HashMap<String, String>,
    /// Go: (module path, directory of its go.mod), longest module first.
    go_mods: Vec<(String, String)>,
    /// Rust: crate name (as used in paths) → its `src` directory.
    rust_crates: HashMap<String, String>,
    /// Directories with a package.json or tsconfig.json (for `@/` aliases).
    js_roots: HashSet<String>,
}

impl Index {
    fn has(&self, p: &str) -> bool {
        self.files.contains(p)
    }
}

fn read_head(root: &Path, rel: &str, limit: u64) -> Option<String> {
    let f = std::fs::File::open(root.join(rel)).ok()?;
    let mut buf = Vec::new();
    f.take(limit).read_to_end(&mut buf).ok()?;
    if buf.contains(&0) {
        return None; // binary
    }
    Some(String::from_utf8_lossy(&buf).into_owned())
}

static RE_JVM_PACKAGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\s*package\s+([\w.]+)").unwrap());
static RE_GO_MODULE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\s*module\s+(\S+)").unwrap());

fn build_index(root: &Path, files: &[String]) -> Index {
    let mut idx = Index {
        files: files.iter().cloned().collect(),
        dirs: HashSet::new(),
        by_name: HashMap::new(),
        jvm_classes: HashMap::new(),
        jvm_packages: HashMap::new(),
        go_mods: vec![],
        rust_crates: HashMap::new(),
        js_roots: HashSet::new(),
    };
    for f in files {
        let mut d = dir_of(f);
        loop {
            if !idx.dirs.insert(d.to_string()) || d.is_empty() {
                break;
            }
            d = dir_of(d);
        }
        let name = f.rsplit('/').next().unwrap_or(f);
        idx.by_name.entry(name.to_string()).or_default().push(f.clone());
        match name {
            "package.json" | "tsconfig.json" | "jsconfig.json" => {
                idx.js_roots.insert(dir_of(f).to_string());
            }
            "go.mod" => {
                if let Some(m) = read_head(root, f, 8 * 1024).and_then(|s| RE_GO_MODULE.captures(&s).map(|c| c[1].to_string())) {
                    idx.go_mods.push((m, dir_of(f).to_string()));
                }
            }
            "Cargo.toml" => {
                if let Some(s) = read_head(root, f, 64 * 1024) {
                    let src = join(dir_of(f), "src");
                    for name in cargo_names(&s) {
                        idx.rust_crates.insert(name, src.clone());
                    }
                }
            }
            _ => {}
        }
    }
    idx.go_mods.sort_by_key(|m| std::cmp::Reverse(m.0.len()));
    // Java/Kotlin: a class is known by its package + file name.
    let jvm: Vec<(String, String)> = files
        .par_iter()
        .filter(|f| lang_of(f) == Some(Lang::Jvm))
        .filter_map(|f| {
            let head = read_head(root, f, 8 * 1024)?;
            let pkg = RE_JVM_PACKAGE.captures(&head)?[1].to_string();
            Some((pkg, f.clone()))
        })
        .collect();
    for (pkg, f) in jvm {
        let stem = f.rsplit('/').next().unwrap().split('.').next().unwrap().to_string();
        idx.jvm_classes.insert(format!("{pkg}.{stem}"), f.clone());
        idx.jvm_packages.entry(pkg).or_insert_with(|| dir_of(&f).to_string());
    }
    idx
}

/// Crate names a Cargo.toml defines, as Rust paths spell them (`-` → `_`).
fn cargo_names(toml: &str) -> Vec<String> {
    let mut out = vec![];
    let mut section = "";
    for line in toml.lines() {
        let l = line.trim();
        if l.starts_with('[') {
            section = if l == "[package]" { "package" } else if l == "[lib]" { "lib" } else { "" };
            continue;
        }
        if section.is_empty() {
            continue;
        }
        if let Some(v) = l.strip_prefix("name").map(str::trim_start).and_then(|r| r.strip_prefix('=')) {
            let v = v.trim().trim_matches('"').trim_matches('\'');
            if !v.is_empty() {
                out.push(v.replace('-', "_"));
            }
        }
    }
    out
}

// ---------------------------------------------------------------------------------------
// Source text

/// Drop `//` and `/* */` comments (C-family languages), keeping string literals intact.
pub fn strip_c_comments(src: &str) -> String {
    let b = src.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    let mut quote: Option<u8> = None;
    while i < b.len() {
        let c = b[i];
        if let Some(q) = quote {
            out.push(c);
            if c == b'\\' && i + 1 < b.len() {
                out.push(b[i + 1]);
                i += 2;
                continue;
            }
            if c == q || (c == b'\n' && q != b'`') {
                quote = None;
            }
            i += 1;
            continue;
        }
        if c == b'/' && i + 1 < b.len() && b[i + 1] == b'/' {
            while i < b.len() && b[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if c == b'/' && i + 1 < b.len() && b[i + 1] == b'*' {
            i += 2;
            while i + 1 < b.len() && !(b[i] == b'*' && b[i + 1] == b'/') {
                if b[i] == b'\n' {
                    out.push(b'\n');
                }
                i += 1;
            }
            i += 2;
            continue;
        }
        if c == b'"' || c == b'\'' || c == b'`' {
            // A lone apostrophe in Rust lifetimes ('a) isn't a string: only quote if it closes soon.
            if c == b'\'' && !(i + 2 < b.len() && (b[i + 2] == b'\'' || (b[i + 1] == b'\\' && i + 3 < b.len()))) {
                out.push(c);
                i += 1;
                continue;
            }
            quote = Some(c);
        }
        out.push(c);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ---------------------------------------------------------------------------------------
// TypeScript / JavaScript

static RE_JS_FROM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\b(?:import|export)\b[^;'"`]*?\bfrom\s*['"]([^'"\n]+)['"]"#).unwrap());
static RE_JS_SIDE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?m)^\s*import\s*['"]([^'"\n]+)['"]"#).unwrap());
static RE_JS_CALL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\b(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)"#).unwrap());

const JS_EXTS: &[&str] = &["ts", "tsx", "mts", "cts", "d.ts", "js", "jsx", "mjs", "cjs", "vue", "svelte", "json"];

fn js_specs(src: &str) -> Vec<String> {
    let src = strip_c_comments(src);
    let mut out = vec![];
    for re in [&*RE_JS_FROM, &*RE_JS_SIDE, &*RE_JS_CALL] {
        out.extend(re.captures_iter(&src).map(|c| c[1].to_string()));
    }
    out
}

fn js_file(idx: &Index, base: &str) -> Option<String> {
    if idx.has(base) {
        return Some(base.to_string());
    }
    for ext in JS_EXTS {
        let p = format!("{base}.{ext}");
        if idx.has(&p) {
            return Some(p);
        }
    }
    for ext in JS_EXTS {
        let p = format!("{base}/index.{ext}");
        if idx.has(&p) {
            return Some(p);
        }
    }
    // ESM style: "./foo.js" written for foo.ts.
    for (js, ts) in [(".js", &["ts", "tsx"][..]), (".jsx", &["tsx"][..]), (".mjs", &["mts"][..]), (".cjs", &["cts"][..])] {
        if let Some(stem) = base.strip_suffix(js) {
            for e in ts {
                let p = format!("{stem}.{e}");
                if idx.has(&p) {
                    return Some(p);
                }
            }
        }
    }
    None
}

fn resolve_js(idx: &Index, file: &str, spec: &str) -> Option<String> {
    let dir = dir_of(file);
    if spec.starts_with("./") || spec.starts_with("../") || spec == "." || spec == ".." {
        return js_file(idx, &join_norm(dir, spec)?);
    }
    let alias = spec.strip_prefix("@/").or_else(|| spec.strip_prefix("~/"))?;
    // `@/x` is usually `<package>/src/x`: try from the nearest package root up.
    let mut d = dir;
    loop {
        if idx.js_roots.contains(d) {
            for base in [join(&join(d, "src"), alias), join(d, alias)] {
                if let Some(p) = js_file(idx, &base) {
                    return Some(p);
                }
            }
        }
        if d.is_empty() {
            return None;
        }
        d = dir_of(d);
    }
}

// ---------------------------------------------------------------------------------------
// Python

static RE_PY_IMPORT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^[ \t]*import[ \t]+([\w.]+(?:[ \t]+as[ \t]+\w+)?(?:[ \t]*,[ \t]*[\w.]+(?:[ \t]+as[ \t]+\w+)?)*)").unwrap());
static RE_PY_FROM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^[ \t]*from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n#]*)").unwrap());

fn py_module(idx: &Index, base: &str) -> Option<String> {
    [format!("{base}.py"), format!("{base}.pyi"), join(base, "__init__.py")].into_iter().find(|p| idx.has(p))
}

/// `a.b.c` under `base`: the longest prefix that is a module.
fn py_dotted(idx: &Index, base: &str, dotted: &str) -> Option<String> {
    let segs: Vec<&str> = dotted.split('.').filter(|s| !s.is_empty()).collect();
    (1..=segs.len()).rev().find_map(|k| py_module(idx, &join(base, &segs[..k].join("/"))))
}

fn resolve_py(idx: &Index, file: &str, module: &str, names: &[&str]) -> Vec<String> {
    let dots = module.chars().take_while(|c| *c == '.').count();
    let rest = &module[dots..];
    let bases: Vec<String> = if dots > 0 {
        let mut d = dir_of(file).to_string();
        for _ in 1..dots {
            if d.is_empty() {
                return vec![];
            }
            d = dir_of(&d).to_string();
        }
        vec![d]
    } else {
        // Absolute: from the file's own folder up to the repo root, then `src/`.
        let mut v = vec![];
        let mut d = dir_of(file);
        loop {
            v.push(d.to_string());
            if d.is_empty() {
                break;
            }
            d = dir_of(d);
        }
        v.push("src".into());
        v
    };
    let rest_path = rest.replace('.', "/");
    for base in &bases {
        let pkg = join(base, &rest_path);
        // `from pkg import sub` may name submodules.
        let subs: Vec<String> = names.iter().filter_map(|n| py_module(idx, &join(&pkg, n))).collect();
        if !subs.is_empty() {
            return subs;
        }
        if !rest.is_empty() {
            if let Some(p) = py_dotted(idx, base, rest) {
                return vec![p];
            }
        } else if let Some(p) = py_module(idx, base) {
            return vec![p];
        }
    }
    vec![]
}

fn py_targets(idx: &Index, file: &str, src: &str) -> (usize, Vec<String>) {
    let mut found = 0;
    let mut out = vec![];
    for c in RE_PY_IMPORT.captures_iter(src) {
        for part in c[1].split(',') {
            let m = part.split_whitespace().next().unwrap_or("");
            if m.is_empty() {
                continue;
            }
            found += 1;
            out.extend(resolve_py(idx, file, m, &[]));
        }
    }
    for c in RE_PY_FROM.captures_iter(src) {
        found += 1;
        let names: Vec<&str> = c[2]
            .trim_matches(|ch: char| ch == '(' || ch == ')' || ch.is_whitespace())
            .split(',')
            .filter_map(|n| n.split_whitespace().next())
            .filter(|n| *n != "*" && n.chars().all(|ch| ch.is_alphanumeric() || ch == '_'))
            .collect();
        out.extend(resolve_py(idx, file, &c[1], &names));
    }
    (found, out)
}

// ---------------------------------------------------------------------------------------
// Rust

static RE_RS_MOD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;").unwrap());
static RE_RS_USE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+([^;]+);").unwrap());

/// Expand a use tree (`crate::{a::{b, c}, d as e}`) into paths.
pub fn expand_use_tree(tree: &str) -> Vec<Vec<String>> {
    fn split_top(s: &str) -> Vec<&str> {
        let mut out = vec![];
        let (mut depth, mut start) = (0, 0);
        for (i, ch) in s.char_indices() {
            match ch {
                '{' => depth += 1,
                '}' => depth -= 1,
                ',' if depth == 0 => {
                    out.push(&s[start..i]);
                    start = i + 1;
                }
                _ => {}
            }
        }
        out.push(&s[start..]);
        out
    }
    fn go(prefix: &[String], s: &str, out: &mut Vec<Vec<String>>) {
        let s = s.trim();
        if s.is_empty() {
            return;
        }
        if let Some(open) = s.find('{') {
            let close = s.rfind('}').unwrap_or(s.len());
            let head = s[..open].trim().trim_end_matches("::");
            let mut p = prefix.to_vec();
            p.extend(head.split("::").map(str::trim).filter(|x| !x.is_empty()).map(String::from));
            for part in split_top(&s[open + 1..close]) {
                go(&p, part, out);
            }
            return;
        }
        let s = s.split(" as ").next().unwrap_or(s).trim();
        let mut p = prefix.to_vec();
        for seg in s.split("::").map(str::trim) {
            if seg.is_empty() || seg == "*" || seg == "self" {
                continue;
            }
            p.push(seg.to_string());
        }
        if !p.is_empty() {
            out.push(p);
        }
    }
    let mut out = vec![];
    go(&[], tree, &mut out);
    out
}

/// The module file for directory-style module path `base` (`base.rs` or `base/mod.rs`).
fn rs_module_file(idx: &Index, base: &str) -> Option<String> {
    [format!("{base}.rs"), join(base, "mod.rs")].into_iter().find(|p| idx.has(p))
}

/// Longest prefix of `segs` under `base` that names a module file.
fn rs_resolve(idx: &Index, base: &str, segs: &[String]) -> Option<String> {
    (1..=segs.len()).rev().find_map(|k| rs_module_file(idx, &join(base, &segs[..k].join("/"))))
}

/// Where a file's child modules live, and its crate's `src` directory.
fn rs_dirs(idx: &Index, file: &str) -> (String, Option<String>) {
    let dir = dir_of(file);
    let name = file.rsplit('/').next().unwrap_or(file);
    let stem = name.trim_end_matches(".rs");
    let is_root_like = matches!(name, "mod.rs" | "lib.rs" | "main.rs") || dir.ends_with("tests") || dir.ends_with("examples") || dir.ends_with("benches") || name == "build.rs";
    let moddir = if is_root_like { dir.to_string() } else { join(dir, stem) };
    // The crate's src dir: the nearest ancestor `src` that has a lib.rs or main.rs.
    let mut d = dir;
    let src = loop {
        if d.rsplit('/').next() == Some("src") && (idx.has(&join(d, "lib.rs")) || idx.has(&join(d, "main.rs"))) {
            break Some(d.to_string());
        }
        if d.is_empty() {
            break None;
        }
        d = dir_of(d);
    };
    (moddir, src)
}

fn rs_crate_root_file(idx: &Index, src: &str) -> Option<String> {
    [join(src, "lib.rs"), join(src, "main.rs")].into_iter().find(|p| idx.has(p))
}

fn rs_targets(idx: &Index, file: &str, src_text: &str) -> (usize, Vec<String>) {
    let text = strip_c_comments(src_text);
    let (moddir, src) = rs_dirs(idx, file);
    let mut found = 0;
    let mut out = vec![];
    for c in RE_RS_MOD.captures_iter(&text) {
        found += 1;
        out.extend(rs_module_file(idx, &join(&moddir, &c[1])));
    }
    for c in RE_RS_USE.captures_iter(&text) {
        for path in expand_use_tree(&c[1]) {
            found += 1;
            let (first, rest) = path.split_first().unwrap();
            let rest = rest.to_vec();
            let target = match first.as_str() {
                "crate" => src.as_deref().and_then(|s| rs_resolve(idx, s, &rest).or_else(|| rs_crate_root_file(idx, s))),
                "self" => rs_resolve(idx, &moddir, &rest),
                "super" => {
                    // Each leading `super` climbs one module.
                    let mut base = dir_of(&moddir).to_string();
                    let mut segs = rest.as_slice();
                    while segs.first().map(String::as_str) == Some("super") {
                        base = dir_of(&base).to_string();
                        segs = &segs[1..];
                    }
                    rs_resolve(idx, &base, segs).or_else(|| rs_module_file(idx, &base))
                }
                name => {
                    if let Some(s) = idx.rust_crates.get(name) {
                        rs_resolve(idx, s, &rest).or_else(|| rs_crate_root_file(idx, s))
                    } else {
                        // 2018 "uniform paths": a child module of the current one.
                        rs_resolve(idx, &moddir, &path)
                    }
                }
            };
            out.extend(target);
        }
    }
    (found, out)
}

// ---------------------------------------------------------------------------------------
// Go

static RE_GO_BLOCK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)\bimport\s*\(([^)]*)\)").unwrap());
static RE_GO_SINGLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?m)^\s*import\s+(?:[\w.]+\s+)?"([^"]+)""#).unwrap());
static RE_GO_SPEC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""([^"]+)""#).unwrap());

fn go_targets(idx: &Index, src: &str) -> (usize, Vec<String>) {
    let text = strip_c_comments(src);
    let mut specs = vec![];
    for c in RE_GO_BLOCK.captures_iter(&text) {
        specs.extend(RE_GO_SPEC.captures_iter(&c[1]).map(|s| s[1].to_string()));
    }
    specs.extend(RE_GO_SINGLE.captures_iter(&text).map(|c| c[1].to_string()));
    let mut out = vec![];
    for spec in &specs {
        for (module, dir) in &idx.go_mods {
            let rest = if spec == module {
                Some("")
            } else {
                spec.strip_prefix(module.as_str()).and_then(|r| r.strip_prefix('/'))
            };
            if let Some(rest) = rest {
                let d = join(dir, rest);
                if idx.dirs.contains(&d) {
                    out.push(d);
                }
                break;
            }
        }
    }
    (specs.len(), out)
}

// ---------------------------------------------------------------------------------------
// Java / Kotlin

static RE_JVM_IMPORT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^\s*import\s+(?:static\s+)?(\w+(?:\.\w+)*)(\.\*)?").unwrap());

fn jvm_targets(idx: &Index, src: &str) -> (usize, Vec<String>) {
    let mut found = 0;
    let mut out = vec![];
    for c in RE_JVM_IMPORT.captures_iter(src) {
        found += 1;
        let name = &c[1];
        if c.get(2).is_some() {
            if let Some(d) = idx.jvm_packages.get(name) {
                out.push(d.clone());
                continue;
            }
        }
        // a.b.C, or a.b.C.member / a.b.C.Inner: the longest prefix that is a class.
        let segs: Vec<&str> = name.split('.').collect();
        if let Some(p) = (1..=segs.len()).rev().find_map(|k| idx.jvm_classes.get(&segs[..k].join("."))) {
            out.push(p.clone());
        }
    }
    (found, out)
}

// ---------------------------------------------------------------------------------------
// C / C++

static RE_C_INCLUDE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?m)^\s*#\s*include\s*([<"])([^>"\n]+)[>"]"#).unwrap());

fn common_prefix_len(a: &str, b: &str) -> usize {
    a.split('/').zip(b.split('/')).take_while(|(x, y)| x == y).count()
}

fn c_targets(idx: &Index, file: &str, src: &str) -> (usize, Vec<String>) {
    let mut found = 0;
    let mut out = vec![];
    for c in RE_C_INCLUDE.captures_iter(src) {
        found += 1;
        let spec = c[2].trim();
        if &c[1] == "\"" {
            if let Some(p) = join_norm(dir_of(file), spec).filter(|p| idx.has(p)) {
                out.push(p);
                continue;
            }
        }
        // Include paths (-I): any file whose path ends with the spec; the nearest one wins.
        let name = spec.rsplit('/').next().unwrap_or(spec);
        let suffix = format!("/{spec}");
        let best = idx
            .by_name
            .get(name)
            .into_iter()
            .flatten()
            .filter(|p| p.as_str() == spec || p.ends_with(&suffix))
            .max_by_key(|p| (common_prefix_len(dir_of(file), dir_of(p)), std::cmp::Reverse(p.len())));
        out.extend(best.cloned());
    }
    (found, out)
}

// ---------------------------------------------------------------------------------------
// Ruby

static RE_RB_REL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?m)^\s*require_relative\s*\(?\s*['"]([^'"]+)['"]"#).unwrap());

fn rb_targets(idx: &Index, file: &str, src: &str) -> (usize, Vec<String>) {
    let mut found = 0;
    let mut out = vec![];
    for c in RE_RB_REL.captures_iter(src) {
        found += 1;
        if let Some(base) = join_norm(dir_of(file), &c[1]) {
            out.extend([base.clone(), format!("{base}.rb")].into_iter().find(|p| idx.has(p)));
        }
    }
    (found, out)
}

// ---------------------------------------------------------------------------------------

fn targets_of(idx: &Index, root: &Path, file: &str) -> Option<(usize, Vec<String>)> {
    let lang = lang_of(file)?;
    let src = read_head(root, file, MAX_READ)?;
    Some(match lang {
        Lang::Js => {
            let specs = js_specs(&src);
            (specs.len(), specs.iter().filter_map(|s| resolve_js(idx, file, s)).collect())
        }
        Lang::Python => py_targets(idx, file, &src),
        Lang::Rust => rs_targets(idx, file, &src),
        Lang::Go => go_targets(idx, &src),
        Lang::Jvm => jvm_targets(idx, &src),
        Lang::C => c_targets(idx, file, &src),
        Lang::Ruby => rb_targets(idx, file, &src),
    })
}

/// The import graph of the working tree.
pub fn get_dependencies(root: &Path, opts: &ScanOptions) -> Result<DepGraph> {
    let files = super::scan::list_files(root, opts);
    Ok(graph_for(root, &files))
}

pub fn graph_for(root: &Path, files: &[String]) -> DepGraph {
    let idx = build_index(root, files);
    let per_file: Vec<(String, usize, Vec<String>)> = files
        .par_iter()
        .filter_map(|f| targets_of(&idx, root, f).map(|(n, t)| (f.clone(), n, t)))
        .collect();
    let mut counts: HashMap<(String, String), u32> = HashMap::new();
    let (mut imports, mut resolved, mut scanned) = (0u32, 0u32, 0u32);
    for (from, n, targets) in per_file {
        scanned += 1;
        imports += n as u32;
        for to in targets {
            // A file inside a Go package importing that same package isn't a route.
            if to == from || dir_of(&from) == to {
                continue;
            }
            resolved += 1;
            *counts.entry((from.clone(), to)).or_default() += 1;
        }
    }
    let mut edges: Vec<DepEdge> = counts.into_iter().map(|((from, to), count)| DepEdge { from, to, count }).collect();
    edges.sort_by(|a, b| a.from.cmp(&b.from).then(a.to.cmp(&b.to)));
    DepGraph { edges, files_scanned: scanned, imports, resolved }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(files: &[(&str, &str)]) -> (tempfile::TempDir, Vec<String>) {
        let dir = tempfile::tempdir().unwrap();
        for (p, s) in files {
            let abs = dir.path().join(p);
            std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
            std::fs::write(abs, s).unwrap();
        }
        (dir, files.iter().map(|(p, _)| p.to_string()).collect())
    }

    fn edges(files: &[(&str, &str)]) -> Vec<(String, String)> {
        let (dir, list) = repo(files);
        graph_for(dir.path(), &list).edges.into_iter().map(|e| (e.from, e.to)).collect()
    }

    fn e(a: &str, b: &str) -> (String, String) {
        (a.into(), b.into())
    }

    #[test]
    fn typescript_imports() {
        let got = edges(&[
            ("web/package.json", "{}"),
            (
                "web/src/App.tsx",
                "import React from 'react';\nimport { Header } from \"./components/Header\";\nimport type { T } from '../src/types';\n// import { Old } from './old';\nexport * from './util/index.js';\nconst L = lazy(() => import('./pages/Home'));\nimport '@/styles.css';\n",
            ),
            ("web/src/components/Header.tsx", "export const Header = 1;"),
            ("web/src/types.ts", ""),
            ("web/src/old.ts", ""),
            ("web/src/util/index.ts", ""),
            ("web/src/pages/Home/index.tsx", ""),
            ("web/src/styles.css", ""),
        ]);
        assert_eq!(
            got,
            vec![
                e("web/src/App.tsx", "web/src/components/Header.tsx"),
                e("web/src/App.tsx", "web/src/pages/Home/index.tsx"),
                e("web/src/App.tsx", "web/src/styles.css"),
                e("web/src/App.tsx", "web/src/types.ts"),
                e("web/src/App.tsx", "web/src/util/index.ts"),
            ]
        );
    }

    #[test]
    fn python_imports() {
        let got = edges(&[
            ("ml/recommender/__init__.py", ""),
            ("ml/recommender/model.py", "from .features import build\nimport numpy as np\n"),
            ("ml/recommender/features.py", ""),
            ("ml/train.py", "import recommender.model\nfrom recommender import features, missing\nimport os, sys\n"),
            ("ml/recommender/sub/deep.py", "from .. import model\nfrom ..features import x\n"),
        ]);
        assert_eq!(
            got,
            vec![
                e("ml/recommender/model.py", "ml/recommender/features.py"),
                e("ml/recommender/sub/deep.py", "ml/recommender/features.py"),
                e("ml/recommender/sub/deep.py", "ml/recommender/model.py"),
                e("ml/train.py", "ml/recommender/features.py"),
                e("ml/train.py", "ml/recommender/model.py"),
            ]
        );
    }

    #[test]
    fn rust_imports() {
        let got = edges(&[
            ("core/Cargo.toml", "[package]\nname = \"my-core\"\n\n[lib]\nname = \"core_lib\"\n"),
            ("core/src/lib.rs", "pub mod api;\nmod repo;\nuse crate::repo::{scan, status::Report};\n// mod gone;\n"),
            ("core/src/api.rs", "use super::repo::scan::walk;\nuse std::path::Path;\nuse crate::Thing;\n"),
            ("core/src/repo/mod.rs", "pub mod scan;\npub mod status;\n"),
            ("core/src/repo/scan.rs", "use super::status;\nfn f<'a>(x: &'a str) {}\n"),
            ("core/src/repo/status.rs", ""),
            ("core/src/main.rs", "use core_lib::api;\nuse my_core::repo::scan;\n"),
        ]);
        assert_eq!(
            got,
            vec![
                e("core/src/api.rs", "core/src/lib.rs"),
                e("core/src/api.rs", "core/src/repo/scan.rs"),
                e("core/src/lib.rs", "core/src/api.rs"),
                e("core/src/lib.rs", "core/src/repo/mod.rs"),
                e("core/src/lib.rs", "core/src/repo/scan.rs"),
                e("core/src/lib.rs", "core/src/repo/status.rs"),
                e("core/src/main.rs", "core/src/api.rs"),
                e("core/src/main.rs", "core/src/repo/scan.rs"),
                e("core/src/repo/mod.rs", "core/src/repo/scan.rs"),
                e("core/src/repo/mod.rs", "core/src/repo/status.rs"),
                e("core/src/repo/scan.rs", "core/src/repo/status.rs"),
            ]
        );
    }

    #[test]
    fn go_java_c_ruby_imports() {
        let got = edges(&[
            ("server/go.mod", "module harbor/server\n\ngo 1.22\n"),
            ("server/cmd/main.go", "package main\n\nimport (\n\t\"fmt\"\n\tp \"harbor/server/internal/products\"\n)\nimport \"harbor/server/internal/auth\"\n"),
            ("server/internal/products/products.go", "package products\nimport \"harbor/server/internal/products\"\n"),
            ("server/internal/auth/auth.go", "package auth\n"),
            ("app/src/dev/a/Main.java", "package dev.a;\nimport dev.b.Util;\nimport static dev.b.Util.helper;\nimport dev.c.*;\nimport java.util.List;\n"),
            ("app/src/dev/b/Util.java", "package dev.b;\n"),
            ("app/src/dev/c/Thing.kt", "package dev.c\n"),
            ("fw/src/main.c", "#include \"util.h\"\n#include <stdio.h>\n#include <net/socket.h>\n"),
            ("fw/src/util.h", ""),
            ("fw/include/net/socket.h", ""),
            ("lib/a.rb", "require_relative 'b'\nrequire 'json'\n"),
            ("lib/b.rb", ""),
        ]);
        assert_eq!(
            got,
            vec![
                e("app/src/dev/a/Main.java", "app/src/dev/b/Util.java"),
                e("app/src/dev/a/Main.java", "app/src/dev/c"),
                e("fw/src/main.c", "fw/include/net/socket.h"),
                e("fw/src/main.c", "fw/src/util.h"),
                e("lib/a.rb", "lib/b.rb"),
                e("server/cmd/main.go", "server/internal/auth"),
                e("server/cmd/main.go", "server/internal/products"),
            ]
        );
    }

    #[test]
    fn counts_repeated_imports_and_stats() {
        let (dir, list) = repo(&[("a.ts", "import './b';\nimport { x } from './b';\nimport 'react';\n"), ("b.ts", "")]);
        let g = graph_for(dir.path(), &list);
        assert_eq!(g.edges.len(), 1);
        assert_eq!(g.edges[0].count, 2);
        assert_eq!((g.files_scanned, g.imports, g.resolved), (2, 3, 2));
    }

    #[test]
    fn use_trees() {
        let p = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            expand_use_tree("crate::{a::{b, c as d}, e::*, self}"),
            vec![p(&["crate", "a", "b"]), p(&["crate", "a", "c"]), p(&["crate", "e"]), p(&["crate"])]
        );
        assert_eq!(expand_use_tree("std::io::Read"), vec![p(&["std", "io", "Read"])]);
    }

    #[test]
    fn strips_comments_not_strings() {
        assert_eq!(strip_c_comments("a // x\nb /* y\nz */ c \"// keep\""), "a \nb \n c \"// keep\"");
        assert_eq!(strip_c_comments("fn f<'a>(x: &'a str) // c"), "fn f<'a>(x: &'a str) ");
    }
}
