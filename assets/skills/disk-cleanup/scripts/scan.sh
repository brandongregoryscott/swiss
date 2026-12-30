#!/bin/bash
set -u

MIN_KB="${1:-512000}"
JOBS=6

list_paths() {
  local path
  for path in "$HOME"/* "$HOME"/.[!.]* "$HOME"/.cache/* "$HOME"/Library/* \
    "$HOME"/Library/Caches/* "$HOME/Library/Application Support"/* \
    "$HOME"/Library/Containers/* "$HOME"/Library/Developer/*/*; do
    [ -e "$path" ] && [ ! -L "$path" ] && [ "$path" != "$HOME/Library" ] && printf '%s\0' "$path"
  done
}

df -k "$HOME" | awk 'END { printf "disk\t%s\tavailable_kb=%s\n", $2, $4 }'
list_paths | xargs -0 -n 4 -P "$JOBS" du -skx 2>/dev/null |
  awk -F'\t' -v min="$MIN_KB" '$1 >= min { printf "path\t%s\t%s\n", $1, $2 }' |
  sort -t "$(printf '\t')" -k2,2nr
