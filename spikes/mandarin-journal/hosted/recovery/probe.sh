# Read-only, run inside the standalone PostgreSQL service via railway ssh.
# Keep credentials, relation contents and raw tool diagnostics off stdout.
set -u
test -n "${PGDATA:-}" && test -d "$PGDATA" || exit 1
df -Pk "$PGDATA" | awk 'NR==2 {print "disk", $2, $4}'
psql -XqAtw -U postgres -d journal -v ON_ERROR_STOP=1 <<'SQL'
select 'pending ' || coalesce(extract(epoch from now()-min(modification)), 0)
from pg_ls_archive_statusdir() where name like '%.ready';
select 'wal ' || last_archived_wal || ' ' || extract(epoch from now()-last_archived_time)
       || ' ' || case when last_failed_time > last_archived_time then 'failed' else 'ok' end
from pg_stat_archiver where current_setting('archive_mode')='on' and not pg_is_in_recovery();
-- PITR starts before the application migrations on first install.
select to_regclass('control.worker_health') is not null as migrated \gset
\if :migrated
select 'worker ' || coalesce(extract(epoch from now()-max(polled_at))::text,'missing')
from control.worker_health;
select 'job ' || coalesce(extract(epoch from now()-min(available_at))::text,'empty')
from journal.jobs j where status in ('queued','running') and available_at <= now()
  and not coalesce((to_jsonb(j)->>'held')::boolean,false); -- also works before migration 006
\endif
SQL
if test -f "$PGDATA/.pgbackrest_gap_pending"; then echo 'gap yes'; else echo 'gap no'; fi
awk -F= '
  /^last_full_at=[0-9]+$/ { known=1 }
  /^last_full_failure_at=.+/ { failed=1 }
  END { if (failed) print "full failed"; else if (known) print "full ok" }
' "$PGDATA/.pgbackrest_backup_state"
# Use the image's actual per-cluster prefix, never a guessed bucket root.
test -n "${WAL_ARCHIVE_BUCKET:-}" || exit 0
PGBACKREST_REPO1_PATH=$(cat "$PGDATA/.pgbackrest_repo_path") || exit 0
test -n "$PGBACKREST_REPO1_PATH" || exit 0
export PGBACKREST_REPO1_PATH
if info=$(gosu postgres pgbackrest --stanza=main info --output=json); then
  printf 'repo %s\n' "$info"
fi
