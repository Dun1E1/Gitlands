#!/usr/bin/env bash
# Build small, deterministic Git repos for tests and demos.
#
#   scripts/make-fixtures.sh [--out DIR] [sketch|medium|huge|all]   (default: sketch medium)
#
#   sketch  exactly the tree from the original drawing (A/B, A/C/D/F, A/C/E) with a small file
#           in each leaf, commits by two authors, one modified, one staged and one untracked
#           file, a `feature` branch and a linked worktree (`sketch-feature`).
#   medium  ~2k files across 6 languages, ~25 commits by 3 authors over ~4 months, one
#           submodule, plus ignored output dirs (dist/, node_modules/).
#   huge    ~100k files in one commit (perf runs only; not built by default).
#
# Everything is deterministic: fixed authors, dates and a seeded generator.
set -euo pipefail

OUT="$(cd "$(dirname "$0")/.." && pwd)/fixtures"
TARGETS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) TARGETS+=("$1"); shift ;;
  esac
done
[[ ${#TARGETS[@]} -eq 0 ]] && TARGETS=(sketch medium)
[[ " ${TARGETS[*]} " == *" all "* ]] && TARGETS=(sketch medium huge)
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL=/dev/null
G() { git -c init.defaultBranch=main -c core.autocrlf=false -c core.safecrlf=false \
        -c commit.gpgsign=false -c protocol.file.allow=always "$@"; }

# commit "<name>" "<email>" "<iso date>" "<message>"
commit() {
  GIT_AUTHOR_NAME="$1" GIT_AUTHOR_EMAIL="$2" GIT_AUTHOR_DATE="$3" \
  GIT_COMMITTER_NAME="$1" GIT_COMMITTER_EMAIL="$2" GIT_COMMITTER_DATE="$3" \
    G commit -q -m "$4"
}

ALICE=("Alice Example" "alice@example.com")
BOB=("Bob Example" "bob@example.com")
CHEN=("Chen Example" "chen@example.com")

make_sketch() {
  local d="$OUT/sketch"
  rm -rf "$d" "$OUT/sketch-feature"
  mkdir -p "$d" && cd "$d"
  G init -q
  mkdir -p A/B A/C/D/F A/C/E
  printf '# B\n\nNotes for region B.\n' > A/B/notes.md
  printf 'export const e = 1;\n' > A/C/E/e.ts
  G add -A && commit "${ALICE[@]}" "2024-03-01T10:00:00Z" "Found the lands of A, B and E"

  printf 'export function f(): number {\n  return 42;\n}\n' > A/C/D/F/f.ts
  G add -A && commit "${BOB[@]}" "2024-03-02T11:00:00Z" "Settle F deep in D"

  printf 'export const e = 2;\nexport const e2 = e * 2;\n' > A/C/E/e.ts
  G add -A && commit "${ALICE[@]}" "2024-03-03T12:00:00Z" "Grow E"

  # A feature branch + linked worktree for compare / archipelago views.
  G branch feature
  G worktree add -q "$OUT/sketch-feature" feature
  (
    cd "$OUT/sketch-feature"
    mkdir -p A/C/G
    printf 'export const g = "new";\n' > A/C/G/g.ts
    printf 'export const e = 3;\n' > A/C/E/e.ts
    G add -A && commit "${BOB[@]}" "2024-03-04T09:00:00Z" "Feature: found G, tweak E"
  )

  # Working-tree state: one modified, one staged, one untracked file.
  printf 'export function f(): number {\n  return 43; // modified\n}\n' > A/C/D/F/f.ts
  printf '# B\n\nNotes for region B.\n\nStaged line.\n' > A/B/notes.md
  G add A/B/notes.md
  printf 'export const scratch = true;\n' > A/C/E/scratch.ts
  echo "sketch: $d"
}

# Generate the medium/huge trees with one awk program (fast on every platform).
# gen <scale> <stage> : writes files introduced at <stage> and rewrites files changed at it.
gen() {
  awk -v SCALE="$1" -v STAGE="$2" -f "$SCRIPT_DIR/fixtures-gen.awk"
}

make_medium() {
  local d="$OUT/medium"
  rm -rf "$d"
  mkdir -p "$d" && cd "$d"
  G init -q
  local authors=(ALICE BOB CHEN)
  local stages=24
  for ((s = 0; s <= stages; s++)); do
    gen 1 "$s"
    if [[ $s -eq 12 ]]; then G rm -rq --ignore-unmatch engine/legacy || true; fi
    if [[ $s -eq 16 && -f gateway/README.md ]]; then G mv gateway/README.md gateway/GUIDE.md; fi
    G add -A
    local who="${authors[$((s % 3))]}[@]"
    local day=$((s * 5)) dom
    dom=$((day % 30 + 1)); ((dom > 28)) && dom=28
    local date
    date=$(printf '2024-%02d-%02dT%02d:00:00Z' $((1 + day / 30)) "$dom" $((9 + s % 8)))
    commit "${!who}" "$date" "Stage $s: grow the world"
  done
  if [[ -d "$OUT/sketch/.git" ]]; then
    G submodule add -q "$OUT/sketch" libs/sketch >/dev/null 2>&1 || true
    commit "${ALICE[@]}" "2024-05-30T10:00:00Z" "Add sketch as a submodule" || true
  fi
  # Ignored output that must not appear on the map.
  mkdir -p dist node_modules/leftpad
  echo "bundle" > dist/bundle.js
  echo "module.exports = 1" > node_modules/leftpad/index.js
  echo "medium: $d ($(G ls-files | wc -l | tr -d ' ') tracked files)"
}

make_huge() {
  local d="$OUT/huge"
  rm -rf "$d"
  mkdir -p "$d" && cd "$d"
  G init -q
  gen 50 0
  G add -A
  commit "${ALICE[@]}" "2024-01-01T09:00:00Z" "Huge world"
  echo "huge: $d ($(G ls-files | wc -l | tr -d ' ') tracked files)"
}

for t in "${TARGETS[@]}"; do
  case "$t" in
    sketch) make_sketch ;;
    medium) make_medium ;;
    huge) make_huge ;;
    *) echo "unknown fixture: $t" >&2; exit 2 ;;
  esac
done
