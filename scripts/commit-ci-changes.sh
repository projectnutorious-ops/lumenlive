#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   ./scripts/commit-ci-changes.sh [branch-name]
#
# Requirements:
#   - Run from inside the Git checkout.
#   - Configure an authenticated GitHub remote named origin.
#   - Review the staged diff before using this script in a shared checkout.

repo_root=$(git rev-parse --show-toplevel 2>/dev/null) || {
  echo "Error: this directory is not inside a Git repository." >&2
  exit 1
}
cd "$repo_root"

remote=${REMOTE:-origin}
target_branch=${1:-ci/livekit-mysql-integration}
commit_message=${COMMIT_MESSAGE:-"Add LiveKit MySQL integration CI"}

case "$target_branch" in
  main|master|staging)
    echo "Error: refusing to commit directly to protected branch '$target_branch'." >&2
    exit 1
    ;;
esac

if ! git remote get-url "$remote" >/dev/null 2>&1; then
  echo "Error: Git remote '$remote' is not configured." >&2
  exit 1
fi

current_branch=$(git branch --show-current)
if [[ -z "$current_branch" ]]; then
  echo "Error: detached HEAD; check out a source branch before creating the CI branch." >&2
  exit 1
fi

if git show-ref --verify --quiet "refs/heads/$target_branch"; then
  git switch "$target_branch"
else
  git switch -c "$target_branch"
fi

git add \
  .github/workflows/livekit-reconcile-mysql.yml \
  server/live.reconcile.integration.test.ts \
  pnpm-lock.yaml

git diff --cached --check

if git diff --cached --quiet; then
  echo "No changes to commit in the selected CI files."
  exit 0
fi

echo "Staged changes:"
git diff --cached --stat
printf '\nReview the staged diff above before committing.\n'
git diff --cached -- .github/workflows/livekit-reconcile-mysql.yml server/live.reconcile.integration.test.ts pnpm-lock.yaml

if [[ "${CONFIRM_COMMIT:-}" != "yes" ]]; then
  echo "Commit not created. Re-run with CONFIRM_COMMIT=yes to commit and push." >&2
  exit 2
fi

git commit -m "$commit_message"
git push --set-upstream "$remote" "$target_branch"

echo "Committed and pushed '$target_branch' to '$remote'."
