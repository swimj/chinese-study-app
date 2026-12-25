# After a local load

[Load a whole Mini copy](RECOVERY.md#load-one-copy-locally) into a fresh
private cluster. Leave the original service alone. With web and worker off,
inspect the migration versions, expected account and image counts and pending
work privately as administrator. Keep query results out of logs.

```sh
psql -X -h "$dir" -U postgres -d journal
```

Quit with `\q`. Stop the private cluster with
`pg_ctl -D "$dir/db" -m fast -w stop`. Its files remain private in `$dir`.

Only for a separately authorized reopening, review access bindings, old
sessions, queued requests, possible duplicate provider calls, worker settings
and release compatibility first. Secure the logins and connection rules.
The operator must explicitly grant database access, for example
`GRANT CONNECT ON DATABASE journal TO journal_web, journal_worker`.
Starting services can then immediately admit learners and dispatch work.

Full service drills and single-learner restore come later. Neither blocks
daily use, an authorized move or invitations. The prototype restore checks
remain disabled. [Import](IMPORT.md) transfers a stopped local journal into
an empty account.
