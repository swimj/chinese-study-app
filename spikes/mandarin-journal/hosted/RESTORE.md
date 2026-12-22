# Restore the whole hosted Journal

Keep Railway synthetic until a timed rehearsal **on Railway** passes. Use one
operator and a private terminal. Work from `spikes/mandarin-journal`. Keep
commands untraced, `umask 077`, and store plans, identity records and logs
outside Git on encrypted storage. Never paste tokens, keys, content, raw
errors or query results into a report.

For loss of the project or account start with [the offsite load](OFFSITE.md).
That command closes the database before commit and returns to this same
verification, opening and review process.

## Disposable Linux rehearsal

Use the [hosted prerequisites](RUNBOOK.md#local-https-rehearsal) through
installation of the verified v1 bundle. Use a clean checkout, Node 24.24.0,
PGDG PostgreSQL 17 and recent pgBackRest on PATH, an ordinary user and free
loopback port 8787. Run

```sh
npm run check
npm run test:hosted
bash hosted/test/postgres.sh pitr
bash hosted/test/postgres.sh restore
```

The [drill](test/restore.ts) creates all clusters, socket, repository snapshots
and keys in a new private temporary directory and removes them on exit. Never
supply a database URL or reuse a directory. It uses real PostgreSQL recovery,
web, worker, operator commands and local language data, fixture image blobs,
a throwaway JWT issuer and stub calls. A promotion reads an independent
repository snapshot with archiving off. The continuing service starts a
different repository. The drill compares the entire original archive before
and after. It removes a required segment only from a disposable snapshot.

### Measured result

[Linux CI on 2026-12-21](https://github.com/swimj/chinese-study-app/actions/runs/50824805276/job/156856445078)
ran revision `d3da7e47` with PostgreSQL 17.12, pgBackRest 2.60.1 and a
9,205,427-byte Journal database (including database overhead). This was
a local filesystem on one Ubuntu runner with two synthetic learners.
**Railway remains unverified.**

| Measurement | Observed | Target |
| --- | ---: | ---: |
| Outage time minus last replayed transaction timestamp | 0.463 s | 5 min |
| Stop source through verified fresh access to A's JPEG | 11.572 s | 4 h |

Both pre-marker captures and links survived. One later capture, a completed
effect, sign-out, disablement and invitation were absent. The drill rejected
an actual WAL hole, an unreachable target, release mismatches and a broken
link. A second physical restore retained the deliberately released result.
The time to first access includes the refusal tests and new archive setup.
The later job decisions, second restore and damaged archive trials were
outside that timer. The script forces WAL delivery and supplies synthetic
operator decisions. It measures a chosen rewind, not typical upload lag,
human response, network recovery or production capacity.

Before reliance repeat on a synthetic Singapore project at representative
size. Verify actual image identity, clock and target precision, provider
backup selection, bucket isolation and history, fresh WAL delivery,
operator access after restart, real Clerk claims and session refresh,
two-account HTTPS isolation, worker holds, post-opening backup recovery
and both timings. Use `JOURNAL_REPLIES=synthetic` only with synthetic data.
For a personal restore remove both [worker settings](RUNBOOK.md#operate-real-replies)
before startup. Leave them absent through opening and job review. Compare
the usage report with provider charges since the restore point before
allowing a possible repeat.

## What keeps a sibling closed

[Migration 009](storage/migrations/009_restore.sql) records the original
insertion timeline during ordinary installation. Recovery mode denies access.
Promotion forks a new WAL timeline so even an inherited open record cannot
open the copy. Authentication, transaction authorization, restrictive row
policies and the queue check the running database. Health and the public
shell may still work. Both runtime roles lack control writes. Never run
bootstrap, migrate or activate to fix a failed restore.

This covers PostgreSQL archive recovery to a new timeline. A live filesystem
clone, in-place volume rollback or logical load can retain an open timeline.
Keep those offline and isolated. The [data and permission checks](recovery/integrity.ts)
are independent of pgBackRest. The command accepts other physical recovery
tools that give the same PostgreSQL time-target evidence. A physical restore
always requires that proof. The [logical loader](recovery/load.sh) replaces the open timeline
with a closed marker and clears replay fields in its load transaction.
Only that state accepts an offsite plan keyed to an archived deployment.
Both paths require the same catalog, contents, release, access and new
archive checks. Points before 009 have no fence.
Keep them disconnected, including from older builds.

## Railway rehearsal and incident procedure

1. **Prepare and fence.** For a rehearsal use a dedicated synthetic project
   matching the [Singapore checklist](RAILWAY.md). Set up two invited
   synthetic accounts, an archived deployment including 009, a full backup
   and continuous WAL. Stop the worker, save distinct text and JPEGs as
   both learners and record the private receipt IDs and hashes. Mark T using
   the database UTC clock after commit. After T finish one stub job, add
   another save, sign out A and disable B. Keep another A session active.
   Verify WAL past these commits. Perform the remaining steps exactly as
   in an incident, including stopping the original writer.

   For either case record outage time, database size (`pg_database_size`),
   last known writes and independent before/after evidence. Close ingress,
   stop web, worker, provider egress, importers, scheduled tasks and automatic
   redeployments. Preserve disks, WAL, logs and access records. Drain sessions,
   fence old credentials and stop the old writer once surviving WAL and
   coverage have been checked. If Railway needs the source online for
   recovery, keep it isolated with app logins disabled and no other writers.
   Confirm no live connections or automatic restarts can resume writes.
   A lost or unreachable source needs independent fencing before cutover.

2. **Select a point and release.** Follow [lookup](RECOVERY.md#find-a-matching-release)
   on the original archive. Use the correct history, a continuous interval
   and an inclusive UTC time T before damage, with committed WAL on both
   sides. Check expected loss. Stop for a hole, missing activation or
   uncertain identity. Get the recorded Git revision, run `npm ci`, restore
   the verified v1 bundle and match the archived profile, domain and image in
   [target.ts](../.railway/target.ts). Stage both apps privately by the
   archived digest. Verify actual platform manifest digests independently,
   including PostgreSQL. A moving major tag may no longer match. Stop and
   escalate instead of pinning a minor or waiving the comparison.

3. **Restore to a new private service.** Follow the [archive safeguards](RECOVERY.md#protect-the-archive)
   before starting. Verify the image wrapper and project permissions.
   Railway [creates a sibling](https://docs.railway.com/volumes/point-in-time-recovery)
   that should only read, but recovery variables can confer bucket write
   access. Require the non-archiving recovery path, no source archive push
   configuration and no untrusted access. Use read-only credentials when
   supported. If isolation cannot be established, stop. Never disable source
   PITR or reuse its bucket. With the verified linked environment, for example

   ```sh
   railway postgres pitr status --service postgres
   railway postgres pitr restore --service postgres --at "$T" --new-service-name journal-recovery
   ```

   Use the [CLI history selector](https://docs.railway.com/cli/postgres)
   when needed. Check the new service ID, volume, region, private networking,
   image and staged variables. No public domain or TCP proxy. Verify
   promotion, no gaps, `show archive_mode` off and no archive push.
   Do **not** restart yet. An idle-source XID clamp, different target,
   incomplete replay or missing evidence requires another time-target restore.

4. **Check before first restart.** Use the [private tunnel procedure](RAILWAY.md#owner-checklist-for-a-new-project)
   pointed at the **sibling**. Verify its credential-free DATABASE_URL first.
   Use a separate mode 0600 operator file with JOURNAL_TUNNEL_PORT and
   JOURNAL_DB_PASSWORD for its offline postgres administrator. The checker
   needs all rows despite RLS and the PostgreSQL timeline history file.
   Never give these credentials to an app. Set JOURNAL_RELEASE_ARCHIVE
   to the original protected release archive. Prepare a private plan like
   the following, substituting real UTC milliseconds and observed image
   references. Both apps must match the archived full reference.

   ```json
   {
     "target": "2026-12-18T10:30:00.000Z",
     "from": "2026-12-01T09:00:00.000Z",
     "through": "2026-12-20T14:00:00.000Z",
     "web": "registry.example.com/journal@sha256:…",
     "worker": "registry.example.com/journal@sha256:…",
     "postgres": "sha256:…"
   }
   ```

   ```sh
   railway connect journal-recovery --tunnel-only --port 15432
   # In the operator terminal
   node --env-file=/etc/journal/restore.env hosted/recovery/cli.ts check /private/plan.json
   ```

   Expect a deployment, new timeline, replay LSN, last replay time, unfinished
   counts by kind and `opened: false`. The [checker](recovery/restore.ts)
   compares PostgreSQL's configured target, last replayed transaction,
   fork LSN and first excluded transaction. Only a successful check stores
   replay evidence for the restart. Compare private before/after markers
   independently. Verify the exact texts, links, receipt IDs and screenshot
   hashes. Confirm that post-T work, results and access changes disappeared.
   Test accidental startup with private synthetic services. Expect denied
   requests, no claims and no external effects. Stop both again.

5. **Detach and protect the replacement.** Remove source credentials,
   recovery and target variables and generated references as in
   [Protect the archive](RECOVERY.md#protect-the-archive). Restart privately
   and verify again, including any image-generated files and copied service
   references. Rotate compromised credentials. Check the original bucket
   for unexpected writes. Enable PITR **only on the sibling with a fresh
   bucket**. Confirm a completed new full and a new WAL segment end to end.
   Inspect pgBackRest, the picker and archiver, including pending or dropped
   segments. Use the [probe](recovery/probe.sh) over SSH against the sibling.
   A worker heartbeat and public web health are not expected yet.
   Reopen the private tunnel and repeat check. Never mix release histories.
   For future deployments make a separate protected copy of the release
   archive containing the timeline prefix ending at the checked deployment
   and its referenced directories. Verify against control.activations.
   Preserve the entire original. Restrict the new history's coverage to the
   new stream after opening. Backups taken before opening retain the older
   timeline fence and are unsuitable as a new operational baseline.

6. **Reconcile before use.** Check deletions, retention, provider consent,
   invitations, bindings and disablements against independent operator
   records and current Clerk state. Apply erasure obligations under the
   appropriate authority and recheck. Keep uncertain accounts closed.
   Reissue missing invitations only after independent review. Revoke prior
   Clerk sessions. Under Sessions → Customize session token, include the
   [signed session creation time](https://clerk.com/changelog/2026-11-06-custom-session-limits)
   with `{"session_created_at":"{{session.created_at}}"}`. Verify the numeric
   Unix millisecond value and clock agreement privately before proceeding.
   JWT issue time advances on refresh and cannot substitute. Restored
   deployments reject missing creation times and sessions created at or
   before opening. Ordinary deployments do not need this claim.

7. **Open under maintenance.** Verify again that the source can no longer
   write, the new full is usable and the new bucket receives WAL from this
   timeline. The flags attest those independent operator checks. The command
   repeats verification and requires a successful segment handoff too.

   ```sh
   node --env-file=/etc/journal/restore.env hosted/recovery/cli.ts open /private/plan.json \
     --old-writer-fenced --new-backup-verified --new-wal-verified
   ```

   This transaction advances all generations, clears leases, holds every
   queued or running job and requires a separate decision for each learner.
   Keep ingress closed. Repoint private connections and credentials, verify
   the actual app digests and review the IaC plan before any future apply.
   Watch for references to the old service, including the status command's
   fixed service name. Do not apply the old graph blindly.

8. **Review individually.** Retrieve learner UUIDs and held job IDs privately
   from the sibling as administrator. Inspect only necessary metadata
   (`learner_id, job_id, kind, attempts` from journal.jobs where held and
   queued). Use one mode 0600 decision file per action. Check the issuer,
   subject and UUID against independent records. A disabled binding also
   needs the normal authorized enable operation before confirmation. Normal
   enable alone cannot clear review. Do not disable merely to hold work.

   ```json
   {"action":"confirm","learner":"UUID","issuer":"https://clerk.example.com","subject":"user_REPLACE"}
   ```

   ```sh
   node --env-file=/etc/journal/restore.env hosted/recovery/cli.ts review /private/decision.json
   ```

   Confirm only known-current accounts. Start private web and worker and
   test denied old sessions, fresh sign-in, isolation and absence of replay.
   For the rehearsal leave B closed first, then deliberately authorize B
   for isolation checks. Verify both directions. In real use reopen HTTPS
   after these checks and only then release reviewed work. For each held
   job use the same command with a new decision file such as

   ```json
   {"action":"cancel","learner":"UUID","job":"UUID"}
   ```

   Use `release` instead of `cancel` only for confirmed accounts and effects
   safe to repeat. A provider may already have acted. When unsure, leave
   held. A held growth decision blocks later growth in its lane. Releasing
   an exhausted lease allows one more attempt and preserves the trace.
   Verify exactly one result after the deliberate stub release.

9. **Verify ongoing recovery.** Check the new full taken **after** opening,
   subsequent WAL and service readings. Repeat restore and check on another
   isolated sibling from this new full, including a marker after the backup.
   Verify the reviewed result, the closed gate and both archives. Record
   size, outages, last recovered commit, excluded changes and elapsed time
   through verified availability against five minutes and four hours.
   For drills destroy only the verified disposable resources after recording
   evidence. For an incident retain the fenced source and evidence under
   retention policy. If any step fails, stop ingress and jobs, preserve both
   histories and investigate. Never resume the old writer after new writes
   without reconciling divergent data.

## Diagnosing a refusal

- Missing WAL or an unreachable T can both end replay with PostgreSQL's
  “recovery ended before configured recovery target was reached”. Compare
  requested and available segments on the same history. Preserve evidence,
  recover the missing object or use a verified range and eligible base.
  Never skip WAL, promote manually or change T silently.
- A restarted sibling with no first check has lost live replay readings.
  Restore again. A mismatch in a release, catalog, role, digest, receipt,
  association or import requires investigation in isolation. Correct a wrong
  checkout or use a verified earlier point. Never change the ledger to pass.
- [Catalog checks](recovery/catalog.sql) compare named SHA-256 digests of
  PostgreSQL 17 definitions, ownership, grants, forced RLS and policies.
  When extending the schema, update the [data checks](recovery/integrity.ts)
  and tests, then regenerate the [expected digests](recovery/catalog.ts)
  using `transaction(admin, schema)` on a pristine disposable bootstrap
  immediately after migration in [the storage suite](test/postgres.test.ts).
  Review the definitions behind each difference. Never learn expected
  values from a restored service.
- Hosted capture receipts are recomputed from text and bytes. Chat and Tutor
  receipts are checked against the message, target and revision. Each model
  usage row must match a claimed attempt on a reply job. A held reply
  stays pending until the operator releases or cancels it. Local action
  fingerprints predate import and their original request JSON may be absent.
  The checker verifies their shape, relationships, mappings and import
  receipt counts. For imported readings it checks document and paragraph
  mappings, paragraph order, receipt links and progress anchors. A bookmark
  may have moved since import. For independent content comparison retain the sealed
  source under the applicable retention policy. A self-consistent database
  and archive cannot prove absence of tampering by their administrator.
