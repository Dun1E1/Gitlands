# Deterministic world generator for scripts/make-fixtures.sh.
#   awk -v SCALE=1 -v STAGE=<n> -f fixtures-gen.awk
# Writes every file introduced at STAGE and rewrites files "edited" at STAGE.
# SCALE=1 → ~2k files (medium); SCALE=50 → ~100k files (huge, all at stage 0).
# Uses a Park–Miller generator (exact in double precision, so identical on every awk).

function rnd() { SEED = (SEED * 16807) % 2147483647; return SEED / 2147483647 }
function rint(lo, hi) { return lo + int(rnd() * (hi - lo + 1)) }
function pick(arr, n) { return arr[rint(1, n)] }
function seedfrom(s,   i, h) { h = 7; for (i = 1; i <= length(s); i++) h = (h * 31 + index(CHARS, substr(s, i, 1))) % 2147483646; return h + 1 }

function ensure_dir(path,   d) {
  d = path; sub(/\/[^\/]*$/, "", d)
  if (d != path && !(d in MADE)) { MADE[d] = 1; system("mkdir -p '" d "'") }
}

function body(lang, name, n, ver,   s, k) {
  s = ""
  if (lang == "ts") { for (k = 1; k <= n; k++) s = s "export const " name "_" k " = " (k * ver) ";\n" }
  else if (lang == "rs") { s = "//! " name "\n"; for (k = 1; k < n; k++) s = s "pub fn " name "_" k "() -> u32 { " (k * ver) " }\n" }
  else if (lang == "py") { s = "\"\"\"" name "\"\"\"\n"; for (k = 1; k < n; k++) s = s "def " name "_" k "():\n    return " (k * ver) "\n" }
  else if (lang == "go") { s = "package " name "\n"; for (k = 1; k < n; k++) s = s "func F" k "() int { return " (k * ver) " }\n" }
  else if (lang == "java") { s = "class " name " {\n"; for (k = 1; k < n; k++) s = s "  int m" k "() { return " (k * ver) "; }\n"; s = s "}\n" }
  else if (lang == "c") { for (k = 1; k <= n; k++) s = s "int " name "_" k "(void) { return " (k * ver) "; }\n" }
  else if (lang == "md") { s = "# " name "\n\n"; for (k = 1; k < n; k++) s = s "Line " k " of the " name " guide (rev " ver ").\n" }
  else { s = "{\n  \"name\": \"" name "\",\n  \"rev\": " ver "\n}\n" }
  return s
}

# Emit one file. intro: stage it first appears. Rewritten at stages where its hash says so.
function emit(path, lang, name, lines, intro,   ver, s, edited) {
  NFILES++
  if (SCALE > 1) intro = 0
  if (intro > STAGE) return
  # Removed / renamed by make-fixtures.sh at these stages; never recreate them.
  if (STAGE >= 12 && path ~ /^engine\/legacy\//) return
  if (STAGE >= 16 && path == "gateway/README.md") return
  edited = 0
  for (s = intro + 1; s <= STAGE; s++) if ((seedfrom(path) + s * 7919) % 11 == 0) edited = s
  if (intro == STAGE || edited == STAGE) {
    ver = STAGE + 1
    ensure_dir(path)
    printf "%s", body(lang, name, lines + (edited == STAGE ? STAGE % 7 + 1 : 0), ver) > path
    close(path)
  }
}

BEGIN {
  CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-./"
  SEED = 20240101
  nw = split("auth api core util models views storage net cache render parser cli config events metrics search queue jobs users billing mail pdf images maps sync audit admin theme i18n plugins", W, " ")
  nf = split("handler service store client server router helper loader writer reader codec index main types schema state worker pool retry token session", F, " ")

  # Countries: dir, language, extension, module count, test style
  nl = split("web:ts:ts:9 engine:rs:rs:7 ml:py:py:7 gateway:go:go:6 android:java:java:6 firmware:c:c:5", L, " ")
  for (i = 1; i <= nl; i++) {
    split(L[i], p, ":"); top = p[1]; lang = p[2]; ext = p[3]; mods = p[4] * (SCALE > 1 ? 6 : 1)
    if (top == "engine") emit("engine/legacy/old_core.rs", "rs", "old_core", 40, 0)
    for (m = 1; m <= mods; m++) {
      mod = pick(W, nw) (SCALE > 1 || m > nw ? m : "")
      if (mod in USED) mod = mod m; USED[mod] = 1
      base = (lang == "java") ? top "/src/main/java/dev/world/" mod : (lang == "ts" ? top "/src/" mod : top "/" mod)
      subs = rint(0, 3) * (SCALE > 1 ? 4 : 1)
      for (sidx = 0; sidx <= subs; sidx++) {
        dir = (sidx == 0) ? base : base "/" pick(W, nw) sidx
        nfiles = rint(5, 30) * (SCALE > 1 ? 2 : 1)
        intro = rint(0, 20)
        for (f = 1; f <= nfiles; f++) {
          name = pick(F, nf) f
          lines = rint(4, 30) * rint(1, 12)
          fi = intro + (f % 4)
          emit(dir "/" name "." ext, lang, name, lines, fi)
          if (f % 3 == 0) {
            if (lang == "ts") emit(dir "/" name ".test.ts", "ts", name "_test", rint(5, 60), fi)
            else if (lang == "py") emit(dir "/test_" name ".py", "py", "test_" name, rint(5, 60), fi)
            else if (lang == "go") emit(dir "/" name "_test.go", "go", name, rint(5, 60), fi)
          }
        }
      }
      if (lang == "rs") emit(top "/tests/" mod "_it.rs", "rs", mod "_it", rint(10, 80), rint(0, 20))
      if (lang == "java") emit(top "/src/test/java/dev/world/" mod "/" mod "Test.java", "java", mod "Test", rint(10, 80), rint(0, 20))
    }
    emit(top "/README.md", "md", top, rint(10, 60), 0)
  }
  emit("README.md", "md", "medium", 40, 0)
  emit("docs/architecture.md", "md", "architecture", 120, 2)
  emit("docs/guides/getting-started.md", "md", "getting_started", 80, 4)
  emit("docs/guides/contributing.md", "md", "contributing", 50, 6)
  emit("package.json", "json", "medium", 0, 0)
  emit("web/package.json", "json", "web", 0, 0)
  emit("engine/Cargo.toml", "json", "engine", 0, 0)
  emit("ml/pyproject.toml", "json", "ml", 0, 1)
  emit("gateway/go.mod", "json", "gateway", 0, 3)
  emit(".github/workflows/ci.yml", "json", "ci", 0, 5)
  if (STAGE == 0) { print "dist/\nnode_modules/\n*.log" > ".gitignore"; close(".gitignore") }
}
