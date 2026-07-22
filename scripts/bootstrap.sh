#!/usr/bin/env bash
#
# scripts/bootstrap.sh
#
# Install dependencies and build the arc-route monorepo from a clean clone.
#
#   ./scripts/bootstrap.sh            # install + build
#   ./scripts/bootstrap.sh --no-build # install only
#   ./scripts/bootstrap.sh --check    # install + build + lint + test
#
# Exits non-zero on any failure. Requires Node >= 20 and pnpm >= 9.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

# --- preflight ---------------------------------------------------------------
log() { printf '\033[1;34m[bootstrap]\033[0m %s\n' "$*"; }
err() { printf '\033[1;31m[bootstrap]\033[0m %s\n' "$*" >&2; }

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || { err "Required command not found: $1"; exit 1; }
}

require_cmd node
require_cmd pnpm

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  err "Node >= 20 required (have v$(node -v))."
  exit 1
fi

log "Node $(node -v) / pnpm $(pnpm -v) at $REPO_ROOT"

# --- parse flags -------------------------------------------------------------
DO_BUILD=1
DO_CHECK=0
for arg in "$@"; do
  case "$arg" in
    --no-build) DO_BUILD=0 ;;
    --check)    DO_CHECK=1 ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *) err "Unknown flag: $arg"; exit 2 ;;
  esac
done

# --- install -----------------------------------------------------------------
log "Installing dependencies (pnpm install)"
pnpm install --frozen-lockfile

# --- build -------------------------------------------------------------------
if [ "$DO_BUILD" -eq 1 ]; then
  log "Building workspace (pnpm build)"
  pnpm build
fi

# --- optional verification ---------------------------------------------------
if [ "$DO_CHECK" -eq 1 ]; then
  log "Running lint (pnpm lint)"
  pnpm lint
  log "Running tests (pnpm test)"
  pnpm test
fi

log "Done. Next: pnpm dev  |  pnpm test  |  pnpm --filter @arc-route/simulator sim -- --from ethereum --to optimism"
