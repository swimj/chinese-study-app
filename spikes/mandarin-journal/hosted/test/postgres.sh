#!/usr/bin/env bash
set -euo pipefail
[[ "$(postgres --version)" == *" 17."* ]] || { echo 'Put PostgreSQL 17 bin on PATH' >&2; exit 1; }
dir=$(mktemp -d /tmp/journal.XXXXXXXX)
cleanup() {
  for cluster in db restored gap unreachable final; do
    if [[ -e "$dir/$cluster/postmaster.pid" ]]; then
      pg_ctl -D "$dir/$cluster" -m immediate -w stop || return 1
    fi
  done
  rm -rf "$dir"
}
trap cleanup EXIT
# Private socket only. Never connect to a developer's existing database.
initdb -U postgres -A trust --no-locale -E UTF8 -D "$dir/db" >/dev/null
export JOURNAL_TEST_SOCKET="$dir"
if [[ ${1:-} == restore || ${1:-} == offsite ]]; then
  node hosted/test/restore.ts "$1"
  exit
fi
if [[ ${1:-} == pitr ]]; then
  node hosted/test/pitr.ts
  exit
fi
pg_ctl -D "$dir/db" -l "$dir/log" -o "-c listen_addresses='' -k $dir -p 5432" -w start || {
  cat "$dir/log"
  exit 1
}
if [[ ${1:-} == browser ]]; then
  bash hosted/build.sh "$dir/package"
  node hosted/test/browser.mjs
else
  node --test hosted/test/*.test.ts
fi
