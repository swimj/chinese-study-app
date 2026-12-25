#!/usr/bin/env bash
set -euo pipefail
[[ "$(postgres --version)" == *" 17."* ]] || { echo 'Put PostgreSQL 17 bin on PATH' >&2; exit 1; }
dir=$(mktemp -d /tmp/journal.XXXXXXXX)
cleanup() {
  for cluster in db; do
    if [[ -e "$dir/$cluster/postmaster.pid" ]]; then
      pg_ctl -D "$dir/$cluster" -m immediate -w stop || return 1
    fi
  done
  # Firefox can give these temporary macOS home folders a deny-delete ACL.
  if [[ $(uname) == Darwin ]]; then
    for folder in "$dir/home/Downloads" "$dir/home/Library/Application Support" "$dir/home/Library"; do
      if [[ -d "$folder" && ! -L "$folder" ]]; then chmod -N "$folder"; fi
    done
  fi
  rm -rf "$dir"
}
trap cleanup EXIT
# Private socket only. Never connect to a developer's existing database.
initdb -c dynamic_shared_memory_type=mmap -U postgres -A trust --no-locale -E UTF8 -D "$dir/db" >/dev/null
export JOURNAL_TEST_SOCKET="$dir"
pg_ctl -D "$dir/db" -l "$dir/log" -o "-c listen_addresses='' -k $dir -p 5432" -w start || {
  cat "$dir/log"
  exit 1
}
if [[ $(uname) == Darwin ]]; then
  export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}"
else
  export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
fi
export HOME="$dir/home" JOURNAL_HOME="$dir/home" JOURNAL_LANGUAGE_RELEASE=seed
mkdir -p "$HOME"
if [[ $(uname) == Darwin ]]; then export CFFIXED_USER_HOME="$HOME"; fi
unset OPENAI_API_KEY OPENROUTER_API_KEY
case "${1:-test}" in
  test|browser) node hosted/test/database.ts v1 ;;
  *) node hosted/test/database.ts ;;
esac
case "${1:-test}" in
  scenarios) JOURNAL_SCENARIOS=postgres npm run test:scenarios ;;
  test) node --test hosted/test/*.test.ts hosted/test/isolation.test.mjs ;;
  browser)
    export JOURNAL_SCENARIOS=postgres
    JOURNAL_PHONE=1 node --test scenarios/browser.test.mjs
    node --test hosted/test/screens.test.mjs ;;
  benchmark) node hosted/test/benchmark.ts && node --test hosted/test/benchmark-http.mjs ;;
  *) echo "Retired rehearsal or unsupported mode. See hosted/RUNBOOK.md." >&2; exit 1 ;;
esac
