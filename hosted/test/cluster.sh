# Shared by the test harness and the offline import rehearsal. Callers own
# the lifetime of the new private directory. Never use an existing cluster.
new_cluster_directory() {
  for binary in postgres initdb pg_ctl; do
    [[ "$("$binary" --version)" == *" 17."* ]] || { echo 'Put PostgreSQL 17 bin on PATH' >&2; return 1; }
  done
  mktemp -d /tmp/journal.XXXXXXXX
}

start_cluster() {
  local root=$1 log=$2
  initdb -c dynamic_shared_memory_type=mmap -U postgres -A trust --no-locale -E UTF8 -D "$root/db" >/dev/null
  pg_ctl -D "$root/db" -l "$log" -o "-c listen_addresses='' -k $root -p 5432" -w start || {
    if [[ "$log" != /dev/null ]]; then cat "$log"; fi
    return 1
  }
}
