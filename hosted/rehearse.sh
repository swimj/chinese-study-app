#!/usr/bin/env bash
# From the Journal package. The sealed set has a separate lifetime.
set -euo pipefail
umask 077
ulimit -c 0
source hosted/test/cluster.sh
refuse() { echo 'Refused rehearsal command or session.' >&2; exit 1; }

# Start each command in a clean environment, including pg's connection
# defaults, PostgreSQL startup options and any local Journal overrides.
if [[ ${1:-} != --clean ]]; then
  exec env -i PATH="$PATH" HOME="$HOME" bash hosted/rehearse.sh --clean "$@"
fi
shift
action=${1:-}
if [[ "$action" == create ]]; then
  [[ $# == 2 && -n "$2" ]] || refuse
  dir=$(new_cluster_directory)
  # Only an unsuccessful, still-empty setup is automatically discarded.
  abort_setup() {
    if [[ -f "$dir/db/postmaster.pid" ]]; then
      pg_ctl -D "$dir/db" -m fast -w stop >/dev/null || return 1
    fi
    rm -rf "$dir"
  }
  trap abort_setup EXIT
  mkdir "$dir/scratch"
  start_cluster "$dir" /dev/null >/dev/null
  export JOURNAL_TEST_SOCKET="$dir" JOURNAL_SOCKET="$dir" JOURNAL_DB_PASSWORD=unused
  node hosted/test/database.ts v1
  node hosted/import/rehearsal.ts create "$2"
  touch "$dir/rehearsal"
  trap - EXIT
  echo "$dir"
  exit
fi

dir=${2:-}
[[ "$dir" =~ ^/tmp/journal\.[a-zA-Z0-9]{8}$ && -O "$dir" && ! -L "$dir" &&
   -f "$dir/rehearsal" && ! -L "$dir/rehearsal" &&
   -d "$dir/db" && ! -L "$dir/db" && -d "$dir/scratch" && ! -L "$dir/scratch" ]] || refuse
export JOURNAL_SOCKET="$dir" JOURNAL_DB_PASSWORD=unused TMPDIR="$dir/scratch"
case "$action" in
  status) [[ $# == 2 ]] || refuse ;;
  verify)
    [[ "${3:-}" == /* && ( $# == 3 || ( $# == 4 && "${4:-}" == --summary ) ) ]] || refuse ;;
  destroy)
    [[ $# == 2 ]] || refuse
    if [[ -e "$dir/db/postmaster.pid" ]]; then
      pg_ctl -D "$dir/db" -m fast -w stop >/dev/null
    fi
    rm -rf "$dir/db" "$dir/scratch"
    rm "$dir/rehearsal"
    rmdir "$dir"
    echo 'Rehearsal database and scratch space removed.'
    exit ;;
  *) refuse ;;
esac
node hosted/import/rehearsal.ts "$action" "${3:-}" "${4:-}"
