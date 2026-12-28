#!/bin/sh
# Parse every tracked .psm file of a repository and list the ones with errors.
#
#     scripts/parse-repo.sh ../prismio
#
# tests/neg_* are fixtures the compiler refuses. Those refused by its lexer or
# parser are expected to fail here; any other file in the list is a grammar bug.
set -eu
repo=${1:?usage: scripts/parse-repo.sh <prismio checkout>}
here=$(cd "$(dirname "$0")/.." && pwd)
list=$(mktemp)
trap 'rm -f "$list"' EXIT
repo=$(cd "$repo" && pwd)
git -C "$repo" ls-files '*.psm' | sed "s|^|$repo/|" > "$list"
cd "$here"
npx tree-sitter parse --paths "$list" --quiet --stat || true
