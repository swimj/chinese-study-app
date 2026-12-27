# Save the hosted Journal on the Mini

[Set up the Mini once](MINI.md) and follow the [backup and update steps](UPDATE.md#after-a-merge)
before database changes. Saving is read-only on Railway. Web and worker
can stay up. Verify a successful hosted save before beta invitations.
Tell early users this is a beta and their data could be lost.

## Save

With `~/.config/mandarin-journal/railway.json` present, save checks that
directory's Railway link against the same project and environment as
update. It ignores the checkout's link and needs no migrator password.
If the file is absent, save uses the current directory's link. Check that
link first. Run this from `spikes/mandarin-journal` or use the script's
full path from another directory.

```sh
python3 hosted/recovery/mini.py save
```

Expect **Saved and checked** with a new UTC path and byte count. Both
save and load first check that `pg_restore` can read a gzip sample offline.

Save runs PostgreSQL 17 `pg_dump` as the administrator over the database
service's local socket. It compares the remote SHA-256 with the file on the Mini and
runs the entire archive through `pg_restore`. This checks the transfer and
readability. Only a load exercises replay.

The last five successful copies live in `~/.mandarin-journal-copies/`.
Each private folder contains `journal.dump` and its receipt. Keep them
together. Ignore any hidden partial folders. Copies are **unencrypted** and
include every learner's images and pending work. There is no schedule.
Changes since the last snapshot can be lost. Losing the Mini loses the
copies. Service settings, login passwords and external services are outside
the dump.

## Load one copy locally

Use only your own trusted archive. Loading can execute SQL as administrator.
Use a **new** socket-only PostgreSQL 17 cluster on the encrypted Mini with
no Journal roles, no inherited PostgreSQL settings and no web or worker.
For example, create an empty destination once in a clean shell.

```sh
dir=$(mktemp -d "$HOME/journal-restore.XXXXXXXX")
initdb -D "$dir/db" -U postgres -A trust -E UTF8 --no-locale \
  -c dynamic_shared_memory_type=mmap -c listen_addresses= -c "unix_socket_directories=$dir"
pg_ctl -D "$dir/db" -l /dev/null -w start
createdb -h "$dir" -U postgres journal
```

Substitute the printed archive path. The last argument is the private
socket directory. Never target the running service.

```sh
python3 hosted/recovery/mini.py load "$HOME/.mandarin-journal-copies/CHOSEN/journal.dump" "$dir"
```

Expect **Loaded journal. Application connections are disabled.** Load
recreates the Journal roles without passwords and restores in one
transaction. The restored database denies application connections even
for enabled accounts. Any process running as your Mac user can connect as
administrator via the private socket. [Inspect and stop it](RESTORE.md)
before considering a separate cutover.
