# Update the hosted Journal from the Mini

## One-time setup for an existing deployment

1. Wait for [Journal PostgreSQL](../../../.github/workflows/journal-postgres.yml)
   on main to publish `ghcr.io/swimj/mandarin-journal-main`. Check the package,
   source and full commit tag yourself before making it
   [public](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility).
   **That change cannot be undone.** This command and the trial need anonymous
   pulls. The workflow never contacts Railway.
2. Use Git, official Node 24.24.0, npm, Python 3 and Railway CLI 5.91.2.
   In a checkout containing the updater, run `npm ci` once in
   `spikes/mandarin-journal`. Register an [SSH key](https://docs.railway.com/cli/ssh).
   In a private terminal, link a directory **outside Git** to the existing
   project and environment. Check the selection against the Railway dashboard.

   ```sh
   umask 077
   mkdir -p ~/.config/mandarin-journal
   cd ~/.config/mandarin-journal
   chmod 700 .
   railway login
   railway link
   touch railway.json
   chmod 600 railway.json
   ```

3. Open that file in a private editor. Enter a JSON object with the following
   fields. Copy the existing values, including any private edits to the old
   target. Keep application credentials and model settings in Railway.

   | Field | Value |
   | --- | --- |
   | `projectId`, `environmentId` | Exact IDs from Railway, both strings |
   | `profile`, `domain` | `"trial"` and the generated bare hostname, or `"standard"` and the existing custom hostname |
   | `volumeSizeMB` | Existing volume size in whole MB as a number |
   | `migratorPassword` | Password for `journal_migrator` as a string |

   The updater looks up the running digest's revision label even for another
   public GHCR package. Only if that lookup is unavailable, verify the original
   build record yourself and add `adopted`, an object with `image` (full
   registry path pinned by digest) and `commit` (full main SHA). Keep that
   image available for rollback. Never guess the revision.

## After a merge

From `spikes/mandarin-journal` run

```sh
npm run update:hosted
```

The command uses the newest first-parent commit on main with a published
image. It clones into a private temporary directory. Your branch and local
edits stay put. Check the two running revisions, target, included changes
and database work. Answer **yes** once to proceed. Keep Railway changes
and other operators paused during the update. A live worker can call models
immediately. A migration or dictionary installation stops both services
and rules out going back. No copy is made or verified. If you need one,
decline and arrange it before proceeding.

- `npm run update:hosted -- --preview` checks without applying.
- `npm run update:hosted -- COMMIT` selects a published main commit by SHA.
- `npm run update:hosted -- --previous` returns to the preceding verified
  image after an image-only update. Keep the private update records.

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
