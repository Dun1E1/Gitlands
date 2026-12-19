#!/usr/bin/env bash
# Build small, deterministic Git repos for tests and demos.
#
#   scripts/make-fixtures.sh [--out DIR] [sketch|medium|demo|huge|all]   (default: sketch medium)
#
#   sketch  exactly the tree from the original drawing (A/B, A/C/D/F, A/C/E) with a small file
#           in each leaf, commits by two authors, one modified, one staged and one untracked
#           file, a `feature` branch and a linked worktree (`sketch-feature`).
#   medium  ~2k files across 6 languages, ~25 commits by 3 authors over ~4 months, one
#           submodule, plus ignored output dirs (dist/, node_modules/).
#   demo    a small realistic shop app for trying the app by hand: two islands (main + a
#           `feature/checkout` worktree), 3 months of history, every file status.
#   huge    ~100k files in one commit (perf runs only; not built by default).
#
# Everything is deterministic: fixed authors, dates and a seeded generator.
set -euo pipefail

OUT="$(cd "$(dirname "$0")/.." && pwd)/fixtures"
TARGETS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) TARGETS+=("$1"); shift ;;
  esac
done
[[ ${#TARGETS[@]} -eq 0 ]] && TARGETS=(sketch medium)
[[ " ${TARGETS[*]} " == *" all "* ]] && TARGETS=(sketch medium demo huge)
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL=/dev/null
G() { git -c init.defaultBranch=main -c core.autocrlf=false -c core.safecrlf=false \
        -c commit.gpgsign=false -c protocol.file.allow=always "$@"; }

# wipe <dir>... : delete fixture folders. If one can't be removed (on Windows, another program
# may have it open, e.g. an editor watching it), empty it instead.
wipe() {
  local d
  for d in "$@"; do
    rm -rf "$d" 2>/dev/null || find "$d" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
  done
}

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
  wipe "$d" "$OUT/sketch-feature"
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
  wipe "$d"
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
  wipe "$d"
  mkdir -p "$d" && cd "$d"
  G init -q
  gen 50 0
  G add -A
  commit "${ALICE[@]}" "2024-01-01T09:00:00Z" "Huge world"
  echo "huge: $d ($(G ls-files | wc -l | tr -d ' ') tracked files)"
}

# ---------------------------------------------------------------------------------------------
# demo: a small, realistic-looking shop app for trying every view by hand. Two islands (the
# main worktree + a linked `feature/checkout` worktree), ~3 months of history by three authors
# with clear owners and a few hot files, every file status (modified, staged, untracked,
# deleted, renamed, conflicted) and branches to compare.

DEMO_N=0
# unit <ext> <name> : one small, unique chunk of code/text in the file's language
unit() {
  DEMO_N=$((DEMO_N + 1))
  local n=$DEMO_N id="${2//[^a-zA-Z0-9]/_}"
  case "$1" in
    ts|tsx) printf 'export function %s%d(input: number): number {\n  // step %d of %s\n  const next = input * 2 + %d;\n  return next > 1000 ? next %% 1000 : next;\n}\n\n' "$id" "$n" "$n" "$2" "$n" ;;
    go) printf 'func %s%d(input int) int {\n\t// step %d of %s\n\treturn input*2 + %d\n}\n\n' "$id" "$n" "$n" "$2" "$n" ;;
    py) printf 'def %s_%d(value):\n    """Step %d of %s."""\n    return value * 2 + %d\n\n\n' "$id" "$n" "$n" "$2" "$n" ;;
    md) printf '## %s, part %d\n\nNotes on %s. Keep this section short and up to date.\n\n' "$2" "$n" "$2" ;;
    yaml|yml) printf '%s_%d:\n  replicas: %d\n  image: shop/%s:%d\n' "$id" "$n" $((n % 3 + 1)) "$id" "$n" ;;
    tf) printf 'resource "null_resource" "%s_%d" {\n  triggers = { step = "%d" }\n}\n\n' "$id" "$n" "$n" ;;
    csv) printf '%d,%s,%d.%02d\n' "$n" "$id" $((n % 90 + 10)) $((n % 100)) ;;
    json) printf '  "%s_%d": %d,\n' "$id" "$n" "$n" ;;
    *) printf '%s line %d\n' "$2" "$n" ;;
  esac
}
# imports <path> : the demo's import lines for a file (its "trade routes" on the map)
imports() {
  case "$1" in
    web/src/main.tsx) printf "import { App } from './App';\n\n" ;;
    web/src/App.tsx) printf "import { Header } from './components/Header';\nimport { Footer } from './components/Footer';\nimport { Home } from './pages/Home';\nimport { Product } from './pages/Product';\nimport { Checkout } from './pages/Checkout';\n\n" ;;
    web/src/components/Header.tsx) printf "import { Button } from './Button';\nimport { Cart } from './Cart';\nimport { useAuth } from '../hooks/useAuth';\n\n" ;;
    web/src/components/ProductCard.tsx) printf "import { Button } from './Button';\nimport type { Product } from '../api/products';\nimport { useCart } from '../hooks/useCart';\n\n" ;;
    web/src/components/Cart.tsx) printf "import { Button } from './Button';\nimport { useCart } from '../hooks/useCart';\n\n" ;;
    web/src/pages/Home.tsx) printf "import { ProductCard } from '../components/ProductCard';\nimport { listProducts } from '../api/products';\n\n" ;;
    web/src/pages/Product.tsx) printf "import { ProductCard } from '../components/ProductCard';\nimport { getProduct } from '../api/products';\nimport { Button } from '../components/Button';\n\n" ;;
    web/src/pages/Checkout.tsx) printf "import { Cart } from '../components/Cart';\nimport { createOrder } from '../api/orders';\nimport { useCart } from '../hooks/useCart';\nimport { useAuth } from '../hooks/useAuth';\n\n" ;;
    web/src/pages/Payment.tsx) printf "import { createOrder } from '../api/orders';\nimport { useCart } from '../hooks/useCart';\nimport { Button } from '../components/Button';\n\n" ;;
    web/src/pages/Receipt.tsx) printf "import { useCart } from '../hooks/useCart';\n\n" ;;
    web/src/api/products.ts | web/src/api/orders.ts) printf "import { request } from './client';\n\n" ;;
    web/src/hooks/useCart.ts) printf "import { createOrder } from '../api/orders';\n\n" ;;
    web/src/hooks/useCart.test.ts) printf "import { useCart } from './useCart';\n\n" ;;
    web/src/hooks/useAuth.ts) printf "import { request } from '../api/client';\n\n" ;;
    server/cmd/server/main.go) printf 'import (\n\t"net/http"\n\n\t"harbor/server/internal/auth"\n\t"harbor/server/internal/orders"\n\t"harbor/server/internal/products"\n)\n\n' ;;
    server/internal/orders/orders.go) printf 'import (\n\t"harbor/server/internal/auth"\n\t"harbor/server/internal/products"\n)\n\n' ;;
    server/internal/payments/payments.go) printf 'import "harbor/server/internal/orders"\n\n' ;;
    ml/recommender/model.py) printf 'from .features import build_features\n\n' ;;
    ml/recommender/train.py) printf 'from recommender.model import Model\nfrom recommender import features\n\n' ;;
    ml/recommender/test_model.py) printf 'from .model import Model\n\n' ;;
  esac
}
# put <path> <units> : (re)write a file with a header and <units> chunks
put() {
  local f="$1" ext="${1##*.}" name
  name="$(basename "$1")"; name="${name%%.*}"
  mkdir -p "$(dirname "$f")"
  case "$ext" in
    ts|tsx) { printf '// %s\n\n' "$f"; imports "$f"; } > "$f" ;;
    go) { printf 'package %s\n\n' "$(basename "$(dirname "$f")")"; imports "$f"; } > "$f" ;;
    py) { printf '"""%s"""\n\n' "$f"; imports "$f"; } > "$f" ;;
    md) printf '# %s\n\n' "$name" > "$f" ;;
    csv) printf 'id,name,price\n' > "$f" ;;
    *) : > "$f" ;;
  esac
  local i; for ((i = 0; i < $2; i++)); do unit "$ext" "$name" >> "$f"; done
}
# grow <path> <units> : append <units> chunks (a change that adds lines)
grow() {
  local ext="${1##*.}" name i
  name="$(basename "$1")"; name="${name%%.*}"
  for ((i = 0; i < $2; i++)); do unit "$ext" "$name" >> "$1"; done
}
# binary <path> <bytes> : a small binary file (images)
binary() {
  mkdir -p "$(dirname "$1")"
  { printf '\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR'; head -c "$2" /dev/zero; } > "$1"
}
taxline() { # pricing.go keeps one line that the hotfix branch and main both change
  sed -i.bak "s/^const taxRate = .*/const taxRate = $2/" "$1" && rm -f "$1.bak"
}

make_demo() {
  local d="$OUT/demo" wt="$OUT/demo-checkout"
  wipe "$d" "$wt"
  mkdir -p "$d" && cd "$d"
  G init -q
  DEMO_N=0

  # -- Sep: foundations ---------------------------------------------------------------------
  printf '# Harbor Shop\n\nA tiny shop: web front end, Go API, recommendations in Python.\n' > README.md
  printf 'MIT License\n\nCopyright (c) 2024 Harbor Shop\n' > LICENSE
  printf 'node_modules/\ndist/\n__pycache__/\n*.log\n' > .gitignore
  printf 'build:\n\tcd web && npm run build\n\tcd server && go build ./...\n' > Makefile
  mkdir -p web
  printf '{\n  "name": "harbor-web",\n  "private": true,\n  "version": "0.1.0"\n}\n' > web/package.json
  put web/tsconfig.json 6
  put web/src/main.tsx 3
  put web/src/App.tsx 6
  put web/src/components/Button.tsx 4
  put web/src/components/Header.tsx 8
  put web/src/components/Footer.tsx 5
  put web/src/pages/Home.tsx 10
  binary web/public/logo.png 2400
  binary web/public/hero.png 9000
  G add -A && commit "${ALICE[@]}" "2024-09-02T09:30:00Z" "Scaffold the web app"

  mkdir -p server && printf 'module harbor/server\n\ngo 1.22\n' > server/go.mod
  put server/cmd/server/main.go 9
  put server/internal/products/products.go 14
  { printf 'package products\n\nconst taxRate = 0.17\n\n'; for i in 1 2 3 4 5 6 7 8; do unit go pricing; done; } > server/internal/products/pricing.go
  put server/internal/products/products_test.go 7
  G add -A && commit "${BOB[@]}" "2024-09-04T14:10:00Z" "Products API with pricing"

  put infra/docker-compose.yml 6
  put infra/k8s/web.yaml 5
  put infra/k8s/server.yaml 6
  put infra/k8s/legacy.yaml 4
  G add -A && commit "${CHEN[@]}" "2024-09-09T10:00:00Z" "Containers and k8s manifests"

  put web/src/api/client.ts 8
  put web/src/api/products.ts 9
  put web/src/components/ProductCard.tsx 12
  put web/src/pages/Product.tsx 14
  G add -A && commit "${ALICE[@]}" "2024-09-16T11:20:00Z" "Product pages"

  put server/internal/orders/orders.go 16
  put server/internal/orders/orders_test.go 9
  put server/internal/auth/auth.go 11
  put server/internal/auth/tokens.go 7
  put server/internal/auth/auth_test.go 6
  G add -A && commit "${BOB[@]}" "2024-09-23T16:45:00Z" "Orders and auth"

  # -- Oct: recommendations, cart, docs ------------------------------------------------------
  put ml/requirements.txt 4
  put ml/recommender/model.py 18
  put ml/recommender/features.py 12
  put ml/recommender/train.py 10
  put ml/recommender/test_model.py 6
  put ml/data/sample.csv 40
  G add -A && commit "${CHEN[@]}" "2024-10-01T09:00:00Z" "First recommendation model"

  put web/src/components/Cart.tsx 14
  put web/src/hooks/useCart.ts 9
  put web/src/hooks/useCart.test.ts 6
  put web/src/hooks/useAuth.ts 7
  G add -A && commit "${ALICE[@]}" "2024-10-07T13:00:00Z" "Cart and hooks"

  put docs/architecture.md 8
  put docs/api.md 10
  put docs/onboarding.md 6
  G add -A && commit "${BOB[@]}" "2024-10-14T15:30:00Z" "Write the docs"

  put infra/terraform/main.tf 9
  put infra/terraform/variables.tf 5
  G add -A && commit "${CHEN[@]}" "2024-10-21T10:15:00Z" "Terraform for the cluster"

  put web/src/pages/Checkout.tsx 16
  put web/src/api/orders.ts 8
  G add -A && commit "${ALICE[@]}" "2024-10-28T12:00:00Z" "Checkout page"

  # A hand-written tour (and one stale stop, to show the warning).
  cat > .gitlands.yml <<'YAML'
tours:
  - name: How an order flows
    description: From the shop window to the database, in five stops.
    stops:
      - path: web/src/pages/Product.tsx
        note: Customers browse here. Each product card has an "add to cart" button.
      - path: web/src/components/Cart.tsx
        title: The cart
        note: The cart keeps its items in the useCart hook, so the header badge and checkout see the same list.
      - path: web/src/api/orders.ts
        note: Checkout sends the order to the Go server through this small API client.
      - path: server/internal/orders
        title: The order office
        note: The server checks the order, asks pricing for the total and stores it.
      - path: server/internal/products/pricing.go
        note: Tax and discounts live here. Careful, the hotfix/prices branch changes the tax rate too!
      - path: web/src/pages/Basket.tsx
        note: (Renamed long ago; Gitlands warns about stops that no longer exist.)
YAML
  G add -A && commit "${BOB[@]}" "2024-10-29T09:00:00Z" "Add a guided tour of the order flow"

  # -- Nov–Dec: steady work, with Cart, orders, pricing and the model as hot spots -----------
  local plan=(
    "BOB|2024-11-04T10:00:00Z|Order totals use pricing|server/internal/orders/orders.go:3 server/internal/products/pricing.go:2"
    "ALICE|2024-11-08T14:00:00Z|Cart quantity controls|web/src/components/Cart.tsx:4 web/src/hooks/useCart.ts:2"
    "CHEN|2024-11-12T09:30:00Z|Better features|ml/recommender/features.py:4 ml/recommender/model.py:3"
    "BOB|2024-11-15T16:00:00Z|Fix cart rounding (pairing with Alice)|web/src/components/Cart.tsx:2 server/internal/orders/orders.go:2"
    "ALICE|2024-11-19T11:00:00Z|Header shows the cart badge|web/src/components/Header.tsx:3 web/src/components/Cart.tsx:2"
    "CHEN|2024-11-22T10:00:00Z|Retrain nightly|ml/recommender/train.py:3 infra/k8s/server.yaml:2"
    "BOB|2024-11-26T15:00:00Z|Token refresh|server/internal/auth/tokens.go:4 server/internal/auth/auth_test.go:2"
    "ALICE|2024-11-29T13:30:00Z|Checkout validation|web/src/pages/Checkout.tsx:4 web/src/api/orders.ts:2"
  )
  local step who date msg files f
  for step in "${plan[@]}"; do
    IFS='|' read -r who date msg files <<< "$step"
    for f in $files; do grow "${f%%:*}" "${f##*:}"; done
    G add -A
    local a="${who}[@]"; commit "${!a}" "$date" "$msg"
  done

  # A hotfix branch that changes the tax rate (main changes the same line later → conflict).
  G branch hotfix/prices
  # The feature branch starts here; its worktree is the second island.
  G branch feature/checkout

  plan=(
    "ALICE|2024-12-03T10:00:00Z|Cart remembers items|web/src/components/Cart.tsx:3 web/src/hooks/useCart.ts:3"
    "CHEN|2024-12-05T09:00:00Z|Model v2|ml/recommender/model.py:5 ml/recommender/test_model.py:2"
    "BOB|2024-12-09T14:00:00Z|Orders pagination|server/internal/orders/orders.go:4 server/internal/orders/orders_test.go:3 docs/api.md:2"
    "ALICE|2024-12-12T16:00:00Z|Product card polish|web/src/components/ProductCard.tsx:3 web/src/components/Cart.tsx:2"
    "CHEN|2024-12-16T11:00:00Z|Recommendations on the home page|ml/recommender/model.py:2 web/src/pages/Home.tsx:3"
  )
  for step in "${plan[@]}"; do
    IFS='|' read -r who date msg files <<< "$step"
    for f in $files; do grow "${f%%:*}" "${f##*:}"; done
    G add -A
    local a="${who}[@]"; commit "${!a}" "$date" "$msg"
  done
  taxline server/internal/products/pricing.go 0.16
  G add -A && commit "${BOB[@]}" "2024-12-17T09:00:00Z" "Lower the tax rate to 0.16"

  # hotfix/prices: a conflicting change to the same line.
  G checkout -q hotfix/prices
  taxline server/internal/products/pricing.go 0.18
  G add -A && commit "${CHEN[@]}" "2024-12-10T08:00:00Z" "Hotfix: tax rate 0.18"
  G checkout -q main

  # feature/checkout in a linked worktree: new payments area, deleted footer, renamed docs.
  G worktree add -q "$wt" feature/checkout
  (
    cd "$wt"
    put server/internal/payments/payments.go 14
    put server/internal/payments/stripe.go 10
    put server/internal/payments/payments_test.go 8
    G add -A && commit "${BOB[@]}" "2024-12-04T10:00:00Z" "Payments service"
    put web/src/pages/Payment.tsx 15
    grow web/src/components/Cart.tsx 3
    G rm -q web/src/components/Footer.tsx
    G add -A && commit "${ALICE[@]}" "2024-12-06T15:00:00Z" "Payment page; drop the old footer"
    G mv docs/api.md docs/api-reference.md
    grow docs/api-reference.md 3
    G add -A && commit "${BOB[@]}" "2024-12-11T12:00:00Z" "Document the payments API"
    # Uncommitted work on the feature island too.
    grow web/src/pages/Payment.tsx 2
    put web/src/pages/Receipt.tsx 6
  )

  # Main island working tree: one of each status.
  # conflicted: pricing.go (merge needs an identity even though it stops on the conflict)
  GIT_AUTHOR_NAME="${BOB[0]}" GIT_AUTHOR_EMAIL="${BOB[1]}" \
  GIT_COMMITTER_NAME="${BOB[0]}" GIT_COMMITTER_EMAIL="${BOB[1]}" \
    G merge -q --no-edit hotfix/prices >/dev/null 2>&1 || true
  grow web/src/components/Header.tsx 2                             # modified
  grow server/internal/orders/orders.go 1                          # modified
  grow docs/onboarding.md 2 && G add docs/onboarding.md            # staged
  put web/src/components/Toast.tsx 5                               # untracked
  rm infra/k8s/legacy.yaml                                         # deleted
  echo "demo: $d (+ worktree $wt), $(G ls-files | sort -u | wc -l | tr -d ' ') tracked files"
}

for t in "${TARGETS[@]}"; do
  case "$t" in
    sketch) make_sketch ;;
    medium) make_medium ;;
    huge) make_huge ;;
    demo) make_demo ;;
    *) echo "unknown fixture: $t" >&2; exit 2 ;;
  esac
done
