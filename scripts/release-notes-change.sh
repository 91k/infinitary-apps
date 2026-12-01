#!/usr/bin/env bash
# The branch check's Release notes step (ci.yml; docs/release-notes.md, "The
# release check"): `release-notes.ts change` as the batch will read it, the
# branch merged onto main's current version, so a rule main gained after the
# branch left it refuses the change here rather than in its batch.
#
#   bash scripts/release-notes-change.sh <main>
#
# <main> is origin/main for a pushed branch, and HEAD^1 for a pull request's
# merge commit, which already holds main. The merge is written as objects
# only (git merge-tree) and checked out beside the working copy, so later
# steps still see the branch alone. It needs full history, a fetched <main>
# and plain Node; it takes about two seconds.
set -euo pipefail

main=${1:?usage: release-notes-change.sh <main>}

# Main is already in the branch: its own script and ledger are the merged ones.
if git merge-base --is-ancestor "$main" HEAD; then
  exec node scripts/release-notes.ts change --base "$main"
fi

# A branch that no longer merges onto main cannot join a batch as it is, so
# its own script reads it until it is brought up to date.
if ! tree=$(git merge-tree --write-tree --no-messages "$main" HEAD); then
  echo "::notice title=Release notes::This branch does not merge onto $main without conflicts, so its own release notes rules read it; bring it up to date to read it with main's."
  exec node scripts/release-notes.ts change --base "$main"
fi

# commit-tree needs a name; the commit is never pushed or kept.
merged=$(GIT_AUTHOR_NAME=ci GIT_AUTHOR_EMAIL=ci@localhost GIT_COMMITTER_NAME=ci GIT_COMMITTER_EMAIL=ci@localhost \
  git commit-tree "$tree" -p "$(git rev-parse "$main")" -p HEAD -m "The branch merged onto $main")
dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/release-notes.XXXXXX")
trap 'git worktree remove --force "$dir" >/dev/null 2>&1 || rm -rf "$dir"' EXIT
git worktree add --quiet --detach "$dir" "$merged"
# The merged script reads its own checkout's ledger and git history.
node "$dir/scripts/release-notes.ts" change --base "$main"
