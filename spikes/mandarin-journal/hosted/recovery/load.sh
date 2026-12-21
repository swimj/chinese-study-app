#!/usr/bin/env bash
# Offline only. Run from the Journal checkout on private encrypted storage.
set -euo pipefail
umask 077
exec 3>&2 2>/dev/null
stage=configuration
cleanup() {
  result=$?
  if [[ -n ${work:-} ]]; then rm -rf "$work"; fi
  if (( result )); then echo "Journal load failed during $stage" >&3; fi
}
work=
trap cleanup EXIT
[[ $# == 2 && -f $1 && -f $2 && $JOURNAL_SOCKET == /* && $TMPDIR == /* ]]
[[ $(pg_restore --version) == *" 17."* && $(psql --version) == *" 17."* ]]
unset PGHOSTADDR PGSERVICE
export PGOPTIONS='-c log_statement=none -c log_min_error_statement=panic -c log_min_messages=fatal'
export PGHOST=$JOURNAL_SOCKET PGPORT=5432 PGUSER=postgres PGDATABASE=journal
export PGPASSWORD=${JOURNAL_DB_PASSWORD:?} PGCONNECT_TIMEOUT=10
work=$(mktemp -d "$TMPDIR/load.XXXXXXXX")
stage=decryption
# Complete authenticated decryption and archive conversion before executing SQL.
age -d -i "$2" "$1" | pg_restore --file="$work/dump.sql"

stage=installation
# Reuse fresh bootstrap's role definitions and database privileges. Replace
# only its three freshly created schema objects with the dump's definitions.
psql -Xqw -1 -v ON_ERROR_STOP=1 -f hosted/recovery/empty.sql \
  -f hosted/storage/bootstrap.sql \
  -c 'reset role; drop table control.migrations; drop schema control, journal' \
  -f "$work/dump.sql" -f hosted/recovery/close.sql >/dev/null
echo 'Journal loaded closed. Run recovery check before opening.'
