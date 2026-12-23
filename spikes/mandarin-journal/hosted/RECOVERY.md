# Back up and check the hosted Journal

Use this with the [Singapore checklist](RAILWAY.md) from
`spikes/mandarin-journal`. Keep the project synthetic. **Do not rely on
hosted writes until a timed [full restore](RESTORE.md) passes on Railway
and the [daily independent copy](OFFSITE.md) has been restored elsewhere.**
Railway PITR targets five minutes of possible loss and four hours to restore.
For account loss allow about a day of writes. The database
holds all learner data including screenshots. The operator separately keeps
the runnable images, language files and activation timeline.

## Enable PITR

Railway's [PITR documentation](https://docs.railway.com/volumes/point-in-time-recovery)
and [Postgres CLI](https://docs.railway.com/cli/postgres) describe continuous
WAL upload via pgBackRest, weekly fulls and daily differentials. Four fulls
are retained, roughly four weeks at maturity. Coverage starts at the first
usable base and can have gaps. Storage and upload egress cost money. Ordinary
[volume schedules](https://docs.railway.com/volumes/backups) have different
retention and cannot supply this coverage.

1. Confirm the linked project, environment, operator SSH access, single
   private postgres service, mounted volume, SCRAM and role checks in the
   checklist. Keep web and worker down. Use the official `postgres-ssl:17`
   major tag with its own entrypoint. No minor pin, frozen database digest
   or custom start command. Review image changes manually, including patches.
2. The [IaC reference](https://docs.railway.com/infrastructure-as-code/reference)
   and pinned SDK have no PITR switch. [The definition](../.railway/railway.ts)
   leaves only `postgres/WAL_ARCHIVE_*` to Railway. In postgres → Backups →
   **Enable PITR**, confirm. Inspect the staged bucket and variables and
   deploy the changes, allowing for a database restart. Alternatively use
   `railway postgres pitr enable --service postgres` once. Check that only
   postgres references the private Postgres-PITR bucket. Inspect its region,
   cost, permissions and absence of lifecycle rules. Never share its variables.
3. Wait for the initial full, run `railway postgres pitr status --service postgres`
   privately and inspect the Backups picker for the right WAL history.
   Check for an advancing range and compare it with the [checks below](#routine-checks).
   Before the first app deployment, worker, job and web checks can be missing.
   Run `railway config plan` before subsequent applies. Stop if it changes
   the bucket, WAL references, volume, network exposure or unrelated secrets.

## Protect the archive

Treat the bucket writer as able to read, overwrite and delete every backup.
This includes postgres, anyone with the credentials, and anyone who can
extract them through variables, SSH or changing deployed code. Restrict
project, deployment, bucket and shell access to the owner. Keep recovery
access and operator secrets separately protected. No bucket access belongs
in shared variables, web, worker, app builds, Git or release metadata.

Railway restores alongside the source, leaving the original running. The
sibling normally reads only and has archiving off, **but its recovery variables
reference the source writer**. The PITR page describes no read-only choice.
[General buckets](https://docs.railway.com/storage-buckets#read-only-credentials)
now offer an optional second, read-only key. Verify support on the actual
PITR bucket. Do not assume the restore uses it.

- Keep the sibling private, operators only, without apps, public endpoints
  or `WAL_ARCHIVE_*`. Before first boot inspect staged variables. If supported,
  use Credentials → Add read-only credentials, then replace
  `WAL_RECOVER_FROM_KEY` and `WAL_RECOVER_FROM_SECRET` with references to
  that bucket's `READ_ONLY_ACCESS_KEY_ID` and `READ_ONLY_SECRET_ACCESS_KEY`.
  Check for any other writer references. If substitution is unavailable,
  assume full write capability throughout replay. For a drill requiring a
  read-only credential from boot, stop until that isolation is available.
- After confirmed promotion and the
  [first restore check](RESTORE.md#railway-rehearsal-and-incident-procedure),
  remove all source bucket references,
  `WAL_RECOVER_FROM_*` and `POSTGRES_RECOVERY_TARGET_*` from the sibling.
  Redeploy it. Verify `show archive_mode` is off, no active restore or
  archive command targets the source and no source credentials remain in
  variables or generated files. See the [image wrapper](https://github.com/railwayapp-templates/postgres-ssl/blob/e6c59ff6007a536bc45cee44e5b108e95cfa7173/wrapper.sh#L1409-L1455).
  If exposed, rotate the writer on the **source** with maintenance planned
  and recheck delivery. Give any continuing sibling its own PITR bucket.

### Loss of resources or access

- Dropping the SQL database loses current rows. Earlier archived points may
  still work. Losing the service or volume stops delivery and risks all
  undelivered WAL. The bucket is a separate resource. Railway makes no
  promise here that deleting the source preserves a usable picker or
  reattaches the archive. Preserve the bucket and contact support promptly.
  [Volume deletion](https://docs.railway.com/volumes/reference) has an email
  restoration link during a deletion period of up to 48 hours.
- **Disabling standalone PITR stages deletion of its bucket.** Deploying
  removes PITR access. [Bucket deletion](https://docs.railway.com/storage-buckets#deleting-a-bucket)
  has a documented 52-hour undo through project history. This does not
  guarantee PITR reconnection. Deleted individual objects are unrecoverable.
- [Project deletion](https://docs.railway.com/projects#deleting-a-project)
  removes services and environments. [Account deletion](https://docs.railway.com/access/accounts#deleting-an-account)
  removes associated project data. Treat both as loss of all hosted copies.
  Account lockout, billing suspension or a Railway outage can make every
  point inaccessible until access returns. Escalate immediately to Railway.
  Use the [offsite procedure](OFFSITE.md#restore-into-a-fresh-cluster) for
  account loss. Release files alone cannot replace the database.

## Record a deployment

Use one operator, one dedicated archive per database history and one
maintenance window per deployment, including repeat deployments. Use a
private encrypted filesystem on the operator machine or a durable mount
outside all services and checkouts, with atomic rename and protected
snapshots. Keep the whole timeline and files, including the last activation
before the oldest recoverable time. No automatic pruning. Keep credentials,
live files and dumps out. Run commands with tracing off and `umask 077`.

Use an approved registry reachable from Railway, Docker Buildx and
Skopeo. [Private registry pulls](https://docs.railway.com/builds/private-registries) require
Pro. Configure pull access through Railway, never in the app environment.
For a public package verify anonymous pull access. Verify support for digest
references and any required private pulls before proceeding.
The default GitHub source is for unarchived synthetic development only.
Independent Railway builds from one commit cannot establish byte identity.

For the [sign-in trial](RAILWAY.md#choose-the-deployment-profile), use the
tested branch commit. Only local edits to `.railway/target.ts` are permitted.
Set the profile and hostname before preparing. Keep the release archive even
without PITR. On first install the empty web service has no running app.
Skip copy operations and keep both apps offline through activation.

For a public trial on GitHub Container Registry, use a dedicated package.
Review the build inputs before publishing. Check an anonymous pull after
publication. An Actions build may already be public. If the package is
private and public distribution is approved, the owner can
[make it public](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)
and retry the anonymous pull. GitHub makes this visibility change permanent.
For private operation use a new package and verify both services can pull
from it before [retiring the trial package](https://docs.github.com/en/packages/learn-github-packages/deleting-and-restoring-a-package).

1. From a clean reviewed checkout with `npm ci`, type check and verified
   v1 assets, build once without credentials. Set `REPO` to the authorized
   registry path without tag. Use a fresh staging directory. The source
   for the PostgreSQL copy must be the **observed running linux/amd64
   manifest digest**, not a tag lookup after the fact. Set `PG_DIGEST` to
   that `sha256:…` value. If only an index digest is known, inspect that
   exact index with `skopeo inspect --raw` and confirm the platform child.
   Stop if identity cannot be verified.

   In a private terminal, inspect the successful deployment with
   `railway deployment list -s postgres --limit 1 --json` when it is the
   latest deployment. This output contains identifiers. Confirm the
   status and inspect `meta.imageDigest`. With an index, select the single
   linux/amd64 child. Copy by digest, check the downloaded manifest and
   retain the child digest for the operator commands.

   A one-off GitHub Actions job can run the Buildx command on a standard
   Linux runner. Check out the exact tested commit, verify the clean tree and
   set the revision label from that checkout. Give the job only contents read
   and packages write. Use GitHub's job credential for registry login only.
   If the runner pushed the image, skip the local build command. Compare
   the runner's digest with the local Skopeo copy before proceeding.

   ```sh
   export JOURNAL_RELEASE_ARCHIVE=/mnt/operator/journal-releases
   IMAGES=$(mktemp -d)
   REV=$(git rev-parse HEAD)
   docker buildx build --platform linux/amd64 --provenance=false --sbom=false \
     --label "org.opencontainers.image.revision=$REV" --push -t "$REPO:$REV" .
   ```

   After publication and the pull access check, run locally in the same shell
   with the archive, staging directory and tested revision set as above.

   ```sh
   skopeo copy --preserve-digests "docker://$REPO:$REV" "dir:$IMAGES/app"
   APP_DIGEST=$(skopeo manifest-digest "$IMAGES/app/manifest.json")
   printf '%s@%s\n' "$REPO" "$APP_DIGEST"
   skopeo copy --preserve-digests \
     "docker://ghcr.io/railwayapp-templates/postgres-ssl@$PG_DIGEST" "dir:$IMAGES/postgres"
   ```

   Compare the pushed digest with `APP_DIGEST`. Put the printed reference
   in `appImage` and set the public hostname in [target.ts](../.railway/target.ts)
   locally. Verify the profile, domain and image before `prepare`. Render
   the local graph with the SDK to catch a bad trial target before opening
   a maintenance interval. Both services must use that image. Keep the
   same commit through activation.

   ```sh
   node --input-type=module -e "
     import definition from './.railway/railway.ts';
     import { createRailwayContext, project } from 'railway/iac';
     await definition(createRailwayContext({ command: 'plan' }), project);"
   ```
2. Pause and drain the copy job if present, stop both processes, close ingress and
   open the [operator tunnel](RAILWAY.md#owner-checklist-for-a-new-project).
   Confirm the target and mounted archive directory. Prepare before changing
   schema. The operator checks the image manifests, revision label and blobs,
   records the live server version, and copies only named inputs. Inspect
   `<deployment>/release.json` and confirm durable storage before migration.

   ```sh
   node --env-file=/etc/journal/migrator.env hosted/recovery/cli.ts prepare "$PG_DIGEST" "$IMAGES"
   node --env-file=/etc/journal/migrator.env hosted/operator.ts migrate
   node --env-file=/etc/journal/migrator.env hosted/recovery/cli.ts activate "$PG_DIGEST"
   ```

3. Activation verifies archived bytes, migrations, server and prior receipts,
   commits the ID and manifest hash to `control.activations`, then publishes
   the first safe millisecond after commit in `timeline.json`. Keep writes
   closed until this succeeds. On interruption inspect the latest receipt
   privately and retry the same pending activation. Never edit a receipt
   to force a match. If publishing already succeeded, check the timeline
   before retrying. A failed deployment leaves maintenance in force until
   reconciled. Preserve all evidence.
4. For standard, set COPY_DEPLOYMENT to the verified published activation
   UUID when configuring copy and resume its schedule. For both profiles
   return to the Railway checklist. Confirm running
   image digests and public settings
   match the record before allowing requests. Keep automatic updates off.
   A changed PostgreSQL build or service configuration needs a new record.
   Exclude any interval of uncertain deployment identity from lookup bounds.
   Retain the rendered public settings via the archived IaC plus the recorded
   profile, domain and image. Older records without a profile use `standard`.
   Recreate secrets separately. Protect the archive against
   modification. SHA-256 detects corruption but cannot authenticate a
   malicious replacement of the entire timeline.

### Find a matching release

Read the current Backups range on the correct history. Supply one known
continuous interval containing no gaps, converting all times to UTC with
milliseconds. Never extrapolate from retention, latest commit or timeout.
For example, with the mounted archive and no database credentials, run

```sh
node hosted/recovery/cli.ts lookup 2026-12-18T10:30:00.000Z \
  2026-12-01T09:00:00.000Z 2026-12-20T14:00:00.000Z
```

Bounds are inclusive. Without bounds the command can identify a candidate
but reports unknown coverage. Outside, unknown, no activation, maintenance
and missing or mismatched files all exit nonzero. Compare the chosen ID and
manifest SHA with the restored receipt before use. This offline check trusts
the supplied interval and does not test WAL continuity or start a restore.

## Routine checks

Run from the linked operator checkout with the Railway CLI, SSH access and
public HTTPS origin. Use a dedicated linked environment and synchronized
clock. **Trial only** — Run the command below without copy credentials.
Expect a nonzero exit with missing backup, WAL and offsite evidence. Record
each state and investigate any storage, web, worker or queue issue separately.
If the filesystem reports a 500 MB trial volume, even an empty one cannot
meet the 1 GiB free-space threshold. Check actual free space and Railway
usage before continuing. Leave the warning and threshold in place.
**Standard** — Install the AWS CLI. In the operator environment set COPY_ENDPOINT,
COPY_REGION and COPY_BUCKET plus the [list-only credential](OFFSITE.md#set-up-once).
Schedule this command externally if desired and watch its exit status.

```sh
JOURNAL_ORIGIN=https://journal.example.com node hosted/recovery/cli.ts status
```

Exit zero requires every check to pass. Any `unknown` or `attention` exits
nonzero. The [probe](recovery/probe.sh) uses private SSH, the database
service's local socket and its existing pgBackRest configuration. It
returns only aggregate measurements to the [status command](recovery/status.ts).
Keep raw shell output and service logs private. Do not log environment
variables, HTTP requests, authentication data, job IDs or payloads.

| Signal | Investigate when |
| --- | --- |
| Daily offsite copy | Missing pair, invalid time, failed listing or age over 26 hours. Check `offsiteAgeSeconds` and encrypted `offsiteBytes`. Follow [copy diagnostics](OFFSITE.md#set-up-once). |
| Completed backups | pgBackRest reports an error, the image records a failed full, latest good backup exceeds 26 hours or latest full exceeds eight days. Differential failures without a failure marker may surface only through age. |
| WAL | Latest handoff or oldest pending .ready marker exceeds five minutes, the last attempt failed, a gap is pending, or the bucket maximum differs from the last handed-off segment. Delay uses the older of those measurements when the segment matches. It cannot bound loss. |
| Volume | Less than 20% or 1 GiB free on the PGDATA filesystem. Compare with the actual Railway volume limit separately. |
| Web and worker | Public GET /health fails to return exactly 200 and `ok`, or the worker has no successful queue poll within 60 seconds. It records a heartbeat about every 15 seconds. |
| Waiting jobs | Oldest available queued or running job exceeds five minutes. A null age means none are ready. |

Also check the picker, recent backup attempts, volume growth, SSH permissions
and release lookup regularly and after changes. A quiet source can trip the
delay threshold. Check for real activity and repeat after a synthetic write.
Neither a recent handoff nor a matching maximum excludes an earlier hole.
The [archive wrapper](https://github.com/railwayapp-templates/postgres-ssl/blob/e6c59ff6007a536bc45cee44e5b108e95cfa7173/pgbackrest-archive-push-wrapper.sh#L1-L24)
can acknowledge dropped segments under pressure or with invalid credentials.
The [watcher state](https://github.com/railwayapp-templates/postgres-ssl/blob/e6c59ff6007a536bc45cee44e5b108e95cfa7173/pgbackrest-backup-watcher.sh#L249-L259)
and repository path are image details. Recheck after updates.

### When a check fails

- **Backup or archive** — confirm the target, SSH, bucket existence, writer
  references, service connectivity, database version, pgBackRest history and
  gap reports. Preserve surviving WAL and evidence. Stop web and worker if
  coverage is in doubt. Repair access, check a new successful backup and
  follow advancing bucket segments and picker bounds. After a gap require
  a fresh full and verified continuous coverage from it. Never join ranges
  across a hole or toggle PITR to restart it.
- **Storage** — stop new writes and workers before exhaustion. Check Railway
  capacity, billing, PGDATA, WAL and spool growth. Expand the volume with
  authorization, fix archiving and verify catch-up and headroom. **Never
  delete unarchived WAL**, clear the spool, reset WAL or prune the bucket
  to free database space. Escalate to Railway if space cannot be recovered.
- **Service or unknown** — check linking, SSH, health origin, database
  connections, release and migration match, restart state and worker polls.
  Confirm job age falls after service resumes. Leave unknowns unresolved
  until independently measured. Keep learners out if durability is uncertain.

## Evidence and limits

- [Linux CI](../../../.github/workflows/journal-postgres.yml) runs
  `bash hosted/test/postgres.sh pitr` with PostgreSQL 17 and a recent
  pgBackRest from PGDG. The [disposable test](test/pitr.ts) uses private
  sockets, synthetic data and a local repository. It holds WAL delivery
  while saving and reopening a note, then checks a full, differential and
  later WAL against before/after markers and restored access boundaries.
  [Release tests](test/releases.ts) use fixture image blobs and two synthetic
  language versions. [Status tests](test/status.test.ts) simulate failures.
- Railway documents the service behavior above. No Railway project, real
  bucket, registry publication, credential operation or cutover is exercised
  by these checks. On an authorized synthetic project verify provider plans,
  placement, permissions, rendered configuration, image identity, schedule,
  actual range, delivery under load, restart behavior and every probe.
  Confirm sibling credential isolation and repeat the [measured drill](RESTORE.md).
