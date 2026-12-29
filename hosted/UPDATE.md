# Update the hosted Journal from the Mini

[Set up the Mini once](MINI.md) for both commands. Before the first update
to a release built from the repository root, pull main and run `npm ci` there.
An updater from a nested checkout cannot prepare that release and stops
before changing either service. The current updater can also prepare older,
nested releases.

## After a merge

**Save before every migration or dictionary installation.** An image-only
update can skip the save. If unsure, save first. Keep other operators and
Railway changes paused throughout. From the repository root run

```sh
python3 hosted/recovery/mini.py save
```

Wait for exit zero and **Saved and checked** with a new path and byte count.
On failure, stop and [check the backup](RECOVERY.md#save). On success, run

```sh
npm run update:hosted
```

The command uses the newest first-parent commit on main with a published
image. It clones into a private temporary directory. Your branch and local
edits stay put. Check the two running revisions, target, included changes
and database work. **Answer yes once** to proceed. The updater never makes
or checks a backup. Decline if database work is pending and you skipped
the save. A migration or dictionary installation stops both services
and rules out going back. A live worker can call models immediately.

- `npm run update:hosted -- --preview` checks without applying.
- `npm run update:hosted -- COMMIT` selects a published main commit by SHA.
- `npm run update:hosted -- --previous` returns to the preceding verified
  image after an image-only update. Keep the private update records.
  Before targeting an older definition without the invitation key rule,
  [remove the optional web key](RAILWAY.md#enable-invitations-on-web).

On the **first real update**, look for the intended commit, both digests
matching, web `/health` returning `ok` and **Worker ready**. Confirm both
active deployments in Railway, then open the Journal, sign in and check
an existing entry and Practice. A working sign-in page alone is insufficient.

## If the update stops

The updater checks for staged changes during preview and again after **yes**.
If database work delays an image change, it checks again just before applying
the plan. For a missing or `null` count it reads the patch. An empty
`STAGED` record is normal.

- **Railway has staged changes.** Review them privately with whoever staged
  them. Retry once they are resolved.
- **Couldn't tell whether changes are staged in Railway.** Check the CLI login
  and connection. Wait for any changes in progress to finish, then retry.

If database work has started, keep stopped services down. Deploying staged
changes could start the old version against the updated database.

Check the private deployment history and logs. Rerun the same command.
An unfinished update pins its target in `pending.json`. The updater checks
what is running and what PostgreSQL has committed. It skips completed work.
A stopped service already configured for the new image can restart from
that pinned source. A successful check moves the record to `last.json`.

If an image-only rollout fails, `npm run update:hosted -- --previous`
can restore the last working image while that update is pending.
If migration fails, leave both services stopped. The schema can advance
before dictionary installation fails. Resolve the cause and retry the same
release. Never force the previous image, edit the migration history or
repeat bootstrap. For unexpected plans, a changed link, unresolved rollout
or unknown digest, check the link, staged changes, deployment status and
private settings before retrying. Keep the original volume attached.
