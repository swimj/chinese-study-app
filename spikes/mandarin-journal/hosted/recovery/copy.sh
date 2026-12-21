#!/usr/bin/env bash
# One short-lived service. Never publish a pipe whose producer may still fail.
set -euo pipefail
umask 077
stage=configuration
exec 3>&2 2>/dev/null
dir=
cleanup() {
  result=$?
  if [[ -n $dir ]]; then rm -rf "$dir"; fi
  if (( result )); then echo "Journal copy failed during $stage" >&3; fi
}
trap cleanup EXIT
: "${JOURNAL_DB_PASSWORD:?}" "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}"
: "${COPY_BUCKET:?}" "${COPY_REGION:?}"
[[ $COPY_ENDPOINT =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/?$ || $COPY_ENDPOINT =~ ^http://127\.0\.0\.1:[0-9]+$ ]]
[[ $COPY_RECIPIENT =~ ^age1[a-z0-9]{58}$ ]]
[[ $(pg_dump --version) == *" 17."* ]]
if [[ -n ${JOURNAL_SOCKET:-} ]]; then
  [[ $JOURNAL_SOCKET == /* && -z ${JOURNAL_DB_HOST:-} ]]
  export PGHOST=$JOURNAL_SOCKET
else
  [[ $JOURNAL_DB_HOST =~ ^[a-z0-9-]+\.railway\.internal$ ]]
  export PGHOST=$JOURNAL_DB_HOST
fi
unset PGHOSTADDR PGSERVICE PGOPTIONS
export PGUSER=journal_dump PGDATABASE=journal PGPORT=5432 PGCONNECT_TIMEOUT=10
export PGPASSWORD=$JOURNAL_DB_PASSWORD AWS_PAGER=''
dir=$(mktemp -d)

# Use the database clock just before the snapshot. Pause copies during
# maintenance. A deployment change during the dump invalidates the attempt.
stage=preflight
source_release() {
  psql -XAtqw -v ON_ERROR_STOP=1 -c "
    select deployment from (select * from control.activations order by sequence desc limit 1) latest
    where current_setting('server_version_num')::int between 170000 and 179999
      and recorded_at >= (select max(applied_at) from control.migrations)
      and not pg_is_in_recovery()
      and exists (select from control.restore where opened_timeline =
        left(pg_walfile_name(pg_current_wal_insert_lsn()),8))
      and exists (select from pg_roles where rolname=current_user and rolbypassrls
        and not (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolinherit)
        and not exists (select from pg_auth_members where member=pg_roles.oid))"
}
deployment=$(source_release)
# Operator sets this only after publishing the external activation timeline.
[[ $deployment =~ ^[0-9a-f-]{36}$ && $deployment == "$COPY_DEPLOYMENT" ]]
started=$(psql -XAtqw -c 'select floor(extract(epoch from clock_timestamp()))::bigint')
[[ $started =~ ^[0-9]{10}$ ]]

stage=dump/encryption
# pg_dump defaults to row_security=off. Never use --enable-row-security.
pg_dump -w --format=custom --lock-wait-timeout=60s | age -r "$COPY_RECIPIENT" -o "$dir/dump"
[[ -s $dir/dump && $(source_release) == "$deployment" ]]
unset PGPASSWORD JOURNAL_DB_PASSWORD

stage=upload
hash=$(openssl dgst -sha256 -binary < "$dir/dump" | openssl base64 -A)
key="daily/$started-$deployment-$(openssl rand -hex 16)"
put() {
  aws --endpoint-url "$COPY_ENDPOINT" --region "$COPY_REGION" s3api put-object \
    --bucket "$COPY_BUCKET" --if-none-match '*' "$@" >/dev/null
}
put --key "$key.age" --body "$dir/dump" --checksum-sha256 "$hash"
# A lost response to the data PUT can leave an orphan. Only paired objects count.
stage=receipt
put --key "$key.ok"
echo 'Journal copy complete'
