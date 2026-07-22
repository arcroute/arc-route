#!/usr/bin/env bash
#
# scripts/check-clean.sh
#
# Verify the working tree is clean and the codebase passes local gates.
# Intended to run locally before pushing, and in CI as a fast guard.
#
#   ./scripts/check-clean.sh
#
# Checks performed (in order, fail-fast):
#   1. git tree has no uncommitted changes
#   2. pnpm build succeeds
#   3. pnpm lint passes (biome)
#   4. pnpm typecheck passes
#   5. pnpm test passes
#
# Exits non-zero if any check fails.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

log() { printf '\033[1;34m[check-clean]\033[0m %s\n' "$*"; }
err() { printf '\033[1;31m[check-clean]\033[0m %s\n' "$*" >&2; }

if [ ! -d ".git" ]; then
  err "Not a git repository (no .git at $REPO_ROOT)."
  exit 1
fi

# --- 1. clean tree -----------------------------------------------------------
log "Checking for uncommitted changes"
if [ -n "$(git status --porcelain)" ]; then
  err "Working tree is dirty:"
  git status --porcelain >&2
  err "Commit or stash your changes before running check-clean."
  exit 1
fi

# --- 2. build ----------------------------------------------------------------
log "Building (pnpm build)"
pnpm build

# --- 3. lint -----------------------------------------------------------------
log "Linting (pnpm lint)"
pnpm lint

# --- 4. typecheck ------------------------------------------------------------
log "Typechecking (pnpm typecheck)"
pnpm typecheck

# --- 5. tests ----------------------------------------------------------------
log "Testing (pnpm test)"
pnpm test

log "All checks passed. Tree is clean."
