# Save the hosted Journal on the Mini

The owner uses the hosted Journal daily. It contains private data and
has no backup yet. **Run the first save before the next update that
changes the database.** Repeat before every database-changing update.
Saving is read-only on Railway. Web and worker can stay up.

Verify a successful hosted save before beta invitations. Tell early users
this is a beta and their data could be lost.

## Save

Use a private terminal in the Railway-linked `spikes/mandarin-journal`
directory with the usual Python 3 and Railway login. Confirm the intended
project and environment. Turn on FileVault and keep the home folder out of
sync services. Put PostgreSQL 17 tools with gzip support on PATH (`pg_restore`
for save, plus `psql`, `initdb`, `pg_ctl` and `createdb` for local recovery).
The minor version can differ from the server's. Both commands first check
that `pg_restore` can read an entire gzip-compressed sample offline.
With Homebrew, install `postgresql@17` and add
`export PATH="$(brew --prefix postgresql@17)/bin:$PATH"` to the shell profile.

```sh
python3 hosted/recovery/mini.py save
```

On the first real run and every update, require exit zero and **Saved and
checked** with a new UTC path and byte count. Stop the update on failure.
Follow the command's advice before retrying.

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
