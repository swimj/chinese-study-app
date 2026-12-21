#!/usr/bin/env bash
# Linux Docker, cgroup v2. Run from spikes/mandarin-journal.
set -euo pipefail
dir=$(mktemp -d /tmp/journal.XXXXXXXX)
export JOURNAL_TEST_SOCKET="$dir"
name=${dir##*/}
net=${name,,}
export JOURNAL_TEST_NETWORK=$net
cleanup() {
  docker stop "$net-db" >/dev/null 2>&1 || true
  docker rm -fv "$net-db" >/dev/null 2>&1 || true
  docker ps -aq --filter "label=journal-test=$net" | xargs -r docker rm -fv >/dev/null
  docker ps -aq --filter "network=$net" | xargs -r docker rm -fv >/dev/null
  docker network rm "$net" >/dev/null
  docker image rm "$net:fixture" >/dev/null || true
  rm -rf "$dir"
}
docker network create "$net" >/dev/null
trap cleanup EXIT
docker build -t "$net:fixture" .
# Exercise the actual packaged operator, bootstrap and language files.
package=$(docker create --network "$net" "$net:fixture")
docker cp "$package:/journal" "$dir/package"
docker rm "$package" >/dev/null

pg=$(node --input-type=module -e "import { postgresImage } from './.railway/railway.ts'; console.log(postgresImage)")
export POSTGRES_PASSWORD=$(openssl rand -hex 32)
start_db() {
  docker run -d --name "$net-db" --network "$net" --network-alias postgres.railway.internal \
    -e POSTGRES_PASSWORD -e PGDATA=/var/lib/postgresql/data/pgdata \
    -e POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 "$@" >/dev/null
  for attempt in {1..60}; do
    if docker exec "$net-db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then return; fi
    sleep 1
  done
  echo 'PostgreSQL startup failed' >&2
  exit 1
}

# Keep the storage suite's local trust socket inside the private fixture directory.
mkdir "$dir/socket"
start_db -e POSTGRES_DB=fixture -v "$dir/socket:/var/run/postgresql" "$pg"
ln -s "$dir/socket/.s.PGSQL.5432" "$dir/.s.PGSQL.5432"
node --test hosted/test/*.test.ts
docker stop "$net-db" >/dev/null
docker rm -fv "$net-db" >/dev/null

# A successful login to the wrong major must fail before reading any migrations.
start_db -e POSTGRES_DB=journal \
  postgres:16-bookworm@sha256:13549a9e842d6c688c77087e518976f54fa998fb961eeb642e9f86ff0af27caa
worker_password=$(openssl rand -hex 32)
printf "create role journal_worker login password '%s';\n" "$worker_password" |
  docker exec -i "$net-db" psql -X -U postgres -d journal -v ON_ERROR_STOP=1
if JOURNAL_DB_PASSWORD="$worker_password" docker run --rm --network "$net" \
    -e JOURNAL_DB_PASSWORD -e JOURNAL_DB_HOST=postgres.railway.internal \
    "$net:fixture" ./node hosted/run-worker.ts >"$dir/refusal" 2>&1; then exit 1; fi
grep -q 'Error: Expected PostgreSQL 17 and the designated login' "$dir/refusal"
docker rm -fv "$net-db" >/dev/null

# Give each role a stable network namespace. Replacing Docker interfaces while
# Chromium is active can abort even loopback HTTPS with ERR_NETWORK_CHANGED.
# The actual web and worker containers still start and die independently.
docker run -d --name "$net-web" --network "$net" -p 127.0.0.1:8787:8080 "$net:fixture" sleep infinity >/dev/null
docker run -d --name "$net-run-worker" --network "$net" "$net:fixture" sleep infinity >/dev/null

# Operator connects on loopback like the SSH tunnel. Apps get only private DNS.
start_db -p 127.0.0.1::5432 -e POSTGRES_DB=journal "$pg"
export JOURNAL_TUNNEL_PORT=$(docker port "$net-db" 5432/tcp | cut -d: -f2)
node hosted/test/browser.mjs
