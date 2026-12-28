# Rehearse a Journal import on the source Mac

Use this to find out whether a stopped copy transfers intact while the original
remains the daily journal. The operator runs all commands involving a personal
copy, its manifest or its database in a private terminal. Agents use made-up
journals only. Keep the terminal unrecorded, shell tracing off, and files on
encrypted local storage outside sync services and the checkout. Never post
private paths, identifiers, records or raw errors. Ask before publishing counts.

## Before stopping anything

1. From the Journal package, prepare the [operator tools](RUNBOOK.md#verify-a-release-without-outside-services)
   with Node 24.24.0, PostgreSQL 17 binaries, locked dependencies and verified
   v1 language assets. Finish downloads first. Run the whole procedure on a
   made-up week first, including cleanup.

   ```sh
   node --test hosted/test/rehearsal.test.ts
   ```

2. Confirm that the Mini's temporary storage is local and encrypted too. Check
   free space on both volumes with `df -h` and memory pressure in Activity
   Monitor. Compare with the size of the SQLite file and all its companions.
   Allow for the sealed set, a temporary SQLite duplicate, PostgreSQL tables,
   indexes, images, dictionary and write-ahead log. The reader holds all the
   bytes in memory alongside decoded objects and the comparison can require
   several more copies. Defer if headroom is uncertain.
3. Record the revision actually running, confirmed IANA time zone and active
   language release. Use the same release for the seal and destination.
   This rehearsal prepares v1. In a clean shell set `ZONE` to the confirmed
   zone and run the following from the rehearsal checkout's Journal package.
   The browser normally supplies its zone automatically. If it matches the
   Mac's zone, use `node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone'`
   to see its IANA name. A saved zone mismatch blocks the source check.

   ```sh
   umask 077
   SESSION=$(bash hosted/rehearse.sh create "$ZONE")
   bash hosted/rehearse.sh status "$SESSION"
   ```

   Keep this shell open and keep the session location private. Expect
   PostgreSQL 17, socket only, disabled, operator, synthetic false. The new
   cluster uses local trust inside a private directory, so other processes
   under your OS account can access it. It has no TCP listener, no login
   binding, no application server and no worker. PostgreSQL output goes to
   the null device because even errors can contain private data.

## Stop only for the copy

Finish drafts and saves, close Journal tabs on all devices, and avoid
sending new imports from Chrome or learning moments from ChatGPT. Leave the
extension installed and the empty rehearsal database running.

Record the stop time with `STOPPED=$(date +%s)` in the rehearsal shell.
If you use `npm run start:live`, press Ctrl-C once
in that terminal and wait for the prompt. This stops the server, its
background work and the [paired tunnel](../RUNBOOK.md#connect-the-live-journal-if-justin-chooses).
If you started a separate tunnel, worker or command that can change the
journal, stop that too. Follow [Seal and check a stopped copy](../RUNBOOK.md#seal-and-check-a-stopped-copy-for-hosted-import).
Keep the set separate from the session. For the check, prefix the source
command with `TMPDIR="$SESSION/scratch"` to confine disposable SQLite files.
Use physical paths for the set (`pwd -P` on macOS). Only the operator copies
the stopped originals. Do not point a rehearsal command at them.

If the check refuses a time zone mismatch, preserve the entire refused set.
The last browser to report a zone may have been elsewhere. To confirm the
saved setting privately, verify the sealed bytes first and read just that
field on the disposable SQLite duplicate. Do not share the output.

```sh
TMPDIR="$SESSION/scratch" node --input-type=module - "$SET" 2>/dev/null <<'JS'
import { verifiedFiles } from './hosted/source/manifest.ts';
import { readDatabase } from './hosted/source/sqlite.ts';
import { validZone } from './src/practice/day.ts';
const dir = process.argv[2];
const { root, files } = verifiedFiles(dir + '/copy', dir + '/manifest.json');
const zone = readDatabase(root, files, db =>
  JSON.parse(db.prepare('select body from journal where id=1').get().body).settings.timeZone);
if (typeof zone !== 'string' || !validZone(zone)) process.exit(1);
console.log(zone);
JS
```

If confirmed, record the refused location separately and use the saved
zone for a fresh stopped copy in a new private parent. Keep the old seal
unchanged. After restarting the local journal, destroy the empty destination
and create another with the confirmed zone before verifying. Include the
refused set in the final retention decision.

After the check succeeds, confirm the copy, manifest and temporary storage
are private and encrypted. Restart the usual local journal from its original
checkout and confirm it works. Record elapsed downtime in the rehearsal
shell with `echo $(( $(date +%s) - STOPPED )) seconds`. Normal local work
can resume now. New work will be absent from this snapshot.

## Compare while disabled

```sh
bash hosted/rehearse.sh verify "$SESSION" "$SET" --summary
bash hosted/rehearse.sh status "$SESSION"
```

Expect a successful source check and three steps in order, `load` (imported),
`compare` (verified only), `load` (verified only). The first step's milliseconds
include source validation and the comparison before commit. A retry after a
committed load reports three verifications. Both match flags and `disabled`
must be true. The importer checks all decoded records and image bytes against
the prepared source. The inventory is the same source projection checked
across all steps. Due work is computed separately on both stores for the
same instant and zone. The check compares individual targets, recall stages,
dates and comparison events before deck limits. A review can be due at local
midnight while the practice day still runs to 4 a.m.

The summary shows timings, match flags and names of nonempty categories.
Omit `--summary` for the full private inventory with overlapping counts.
Review saved and hidden items, threads and turns, reading imports, positions, bookmarks, notes, attempts, session
cards, due work, learner and developer screenshots, lookup decisions and
wrong flags, learned entries, senses and growth receipts. Record every
nonzero unknown, unreferenced or outstanding category. Review each
[deliberate exclusion](IMPORT.md#what-the-inventory-covers) with the owner
and record acceptance or questions. Pending work stays pending. Never enable
this account or mark it synthetic. A live worker could send pending material
to providers immediately and the demo tutor could grade it. There is no app
screen check on the imported data.

On refusal keep the seal intact. Record only the step, exit code, safe category
and any broken-link counts. Check the release, zone and session before
retrying. For an old storage layout, upgrade a separate disposable duplicate
offline without running a worker or grading. Take a new stopped copy of that
duplicate and seal it separately. Never change a sealed file, replace its
manifest or clear an import receipt to force a retry.

## Finish the session

```sh
bash hosted/rehearse.sh destroy "$SESSION"
test ! -e "$SESSION"
```

Confirm teardown even after a failed verification. This stops the private
cluster and removes its database and scratch space. Remove any separate
upgrade duplicates. The operator decides whether to keep the encrypted
sealed set and manifest together or delete them. A subsequent import requires
a new stopped copy, a verified destination identity and a separate decision
about resuming pending work.
