#!/usr/bin/env bash
# One-time move of ignored files in the operator's primary checkout.
set -euo pipefail
old=${1:?Pass the previous Journal directory relative to the repository root}
stop_move() { echo "$*" >&2; exit 1; }

[[ -d .git && -f hosted/update/main.ts && $(git branch --show-current) == main ]] ||
  stop_move 'Run from the primary checkout on main after pulling the move.'
status=$(git status --porcelain)
[[ -z "$status" ]] || stop_move 'Start with a clean checkout.'
[[ ! -L "$old" && ! -L "$old/language-assets" && ! -e "$old/package.json" ]] ||
  stop_move 'Check the previous directory. It should only contain leftover local files.'

# Check every destination before moving anything. Never merge directories.
paths=(.env .env.keys .local language-assets/.cache)
for file in "${paths[@]}"; do
  [[ ! -L "$old/$file" && ! -L "$file" ]] || stop_move "Check the symlink at $file before moving."
  [[ ! -e "$old/$file" || ! -e "$file" ]] ||
    stop_move "Both locations contain $file. Preserve the root copy elsewhere privately, then retry."
done

# npm ci removes an existing node_modules. Leave any previous install intact.
if [[ -e node_modules || -L node_modules ]]; then
  npm ls --depth=0 >/dev/null || stop_move 'Move the existing node_modules aside and retry.'
else
  npm ci
fi

for file in "${paths[@]}"; do
  if [[ -e "$old/$file" ]]; then
    mv -n "$old/$file" "$file"
    [[ ! -e "$old/$file" ]] || stop_move "Could not move $file without overwriting."
    echo "Moved $file"
  fi
done
python3 language-assets/tools/fetch_release.py v1
npm run check
echo 'Journal files and dependencies ready at the repository root.'
