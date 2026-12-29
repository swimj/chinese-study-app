# Import a local Journal into a new hosted account

Run this once from the operator's machine. Use the same checkout as the
[hosted service](RUNBOOK.md), with its Node version, installed dependencies
and [verified v1 language assets](RUNBOOK.md#create-or-suspend-an-account). Work from the repository root. The import
reads a stopped copy. Later edits made locally will stay local. For a final
switch, finish or save browser drafts first and keep local writers stopped.

For a [private local rehearsal](REHEARSAL.md), use the socket-only session
and its disabled operator. See the [readiness note](READINESS.md) for
what the local comparison established. The invitation and enablement steps
below belong to an actual transfer.

## Before stopping local study

The owner's daily journal is already hosted. Use this procedure only for
a new destination. Check remaining Railway credit and actual free space
on the mounted database volume. Compare free bytes with the local database, WAL and
sidecars, including learner and developer images. Allow room for PostgreSQL
tables, indexes, write-ahead logs and continued study. If space is tight,
leave local study running while the owner decides whether to increase capacity.

If the person needs a Clerk account, use a [terminal or Dashboard
invitation](RUNBOOK.md#terminal-setup-and-recovery). An invitation sent
or replaced on the Journal page opens a journal on signup, which can
initialize the destination before the import. Leave **Create journal** alone.

Confirm the [saved time zone](../RUNBOOK.md#seal-and-check-a-stopped-copy-for-hosted-import),
source revision and language release. Verify the intended Clerk user in
the web service's instance. Check the issuer and subject against
`control.learners` privately, including disabled accounts. Resolve any
[existing binding](RUNBOOK.md#create-or-suspend-an-account) before the stop.
Prepare the private operator connection and environment files below.

## Prepare the destination

1. [Seal and check the stopped copy](../RUNBOOK.md#seal-and-check-a-stopped-copy-for-hosted-import).
   Keep `SET` pointing at the private parent of the copy and manifest.
   Review the inventory, especially `exclusions`, `unknown` and `outstanding`.
   Check space for the SQLite duplicate and memory for the journal plus
   sidecars. Keep both the originals and the sealed set private and intact.
2. Use the existing [Journal PostgreSQL 17 database](RAILWAY.md) with
   current migrations and the matching language release. Other journals
   may already exist. Only the destination account needs to be empty.
   Keep two private environment files outside the checkout. Each sets
   `JOURNAL_DB_PASSWORD` for its own login and exactly one transport,
   `JOURNAL_TUNNEL_PORT` for the protected operator tunnel to database
   `journal` or `JOURNAL_SOCKET` for a local socket directory. Use the
   `journal_migrator` login in `migrator.env` and `journal_importer` in
   `importer.env`. Include the web service's `CLERK_ISSUER` in
   `migrator.env`. Use a clean shell because exported variables take
   precedence over Node's environment files. Keep tracing and recording off.
3. Verify the invited Clerk user's ID and set `SUBJECT` to that `user_…`
   value. Set `ZONE` to the exact confirmed IANA zone from the seal.
   Create the binding **disabled** so a sign-in cannot initialize the
   account before the import.

   ```sh
   node --env-file=/etc/journal/migrator.env hosted/operator.ts invite "$SUBJECT" "$ZONE" --disabled
   ```

   Only for an operator account, replace `invite` with
   `operator`. That grants access to the account's Model activity and
   developer notes. A copy with developer notes or developer screenshots
   requires an operator destination. Never grant that access to a learner
   to bypass a refusal.

4. Set `DEST` to the printed lowercase UUID. Independently check the
   binding in a private psql session as `journal_migrator` connected to
   the same database. Use the issuer and subject verified against the
   invitation. Set `CONFIRMED` to the UUID from the single matching row.
   The local journal has no sign-in information to check this for you.

   ```sql
   \prompt 'Clerk issuer ' issuer
   \prompt 'Clerk user ID ' subject
   BEGIN READ ONLY;
   SET LOCAL ROLE journal_owner;
   SELECT learner_id FROM control.learners
     WHERE issuer = :'issuer' AND subject = :'subject' AND NOT enabled
     \gset
   \echo :learner_id
   SET LOCAL journal.learner_id = :'learner_id';
   SELECT operator, synthetic, time_zone, initialized FROM journal.settings
     WHERE learner_id = :'learner_id';
   COMMIT;
   ```

   Use a fresh session and stop on any error. Expect the intended operator
   flag, synthetic false, the confirmed zone and initialized false.
   The transaction sets the learner for row-level security.

## Load and verify before enabling

```sh
node --env-file=/etc/journal/importer.env hosted/import/cli.ts load \
  "$SET/copy" "$SET/manifest.json" "$DEST" --confirm-learner "$CONFIRMED"
node --env-file=/etc/journal/importer.env hosted/import/cli.ts compare \
  "$SET/copy" "$SET/manifest.json" "$DEST" --confirm-learner "$CONFIRMED"
```

Expect exit zero and the same source inventory from both commands and
the source check. The importer verifies all sealed bytes and checks the
layout, language release, time zone and required links before taking a
lock. It requires a disabled account with no requests or existing journal.
In one transaction it inserts the records, saves the manifest digest and
checks every stored row, screenshot, lookup and catalog against the
prepared source. A failed check rolls the writes back.

The [offline conversion](import/translate.ts) separates conversations and
turns, documents and reading progress, practice cards and attempts, and
catalog entries and receipts into [PostgreSQL records](storage/journal.ts).
It preserves order and the highest allocated sequence numbers. It checks
the result through the same decoder used by the worker, including the
full historical traces and image bytes for this comparison.

The offline importer allows five minutes per PostgreSQL statement. The
full comparison reads image bytes over the tunnel and can exceed the
ten-second limit used by web, worker and migrator. Leave the tunnel open
until both commands finish.

If the connection drops, repeat the identical `load`. A committed import
makes a repeat load verify only. A different seal, changed destination or
missing data causes refusal. On refusal leave the account disabled. Run
the source check again and check the account, role, schema and language
release privately. For an older SQLite layout, upgrade a separate duplicate
with the current local app before taking a fresh stopped copy. Never edit
the seal, reset the import receipt or clear a destination to force a retry.

## Switch to hosted study

After the three inventories match, confirm the [live worker](RUNBOOK.md#operate-the-worker)
is ready and the destination is still disabled, with `synthetic=false`.
Keep the local writers
stopped. If local study resumes before the switch, take a fresh copy for
the next attempt. A populated destination cannot accept a different seal.

Stop here and get the owner's explicit go-ahead to enable this destination.
Wait for that approval even if the inventories match and the worker is ready.
Also confirm the learner is ready to resume pending work. Enabling
ends the comparison window. Pending work can reach providers before sign-in.
From this point study only on the hosted service. Nothing copies changes
back to SQLite, so returning to the stopped original leaves later study behind.

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts enable "$DEST"
```

On laptop and phone, sign in and check saved words and photos in Home’s
History, reading positions, conversations and due Practice. Save something
on one device and reopen it on the other. Try a Tutor follow-up, a new
contextual lookup and a full Practice session. For a model grade, try a
plausible typed alternative outside the accepted forms. Verify the attempt's
`gradeSource` is `tutor` and the feedback call succeeded in Model activity.
Automatic credit, fallback grades and background comparisons do not count.
Keep journal content, identifiers and provider traces private.

If you import readings from Chrome, [create an article connection](RUNBOOK.md#connect-chrome)
and [switch the extension](../RUNBOOK.md#send-a-reading-from-chrome) to the
hosted address. Leave the local server stopped.

To verify a newly submitted answer without displaying it, run this in
the private migrator session immediately after the grade appears, before
answering another card. Use the verified learner ID from above.

```sql
BEGIN READ ONLY;
SET LOCAL ROLE journal_owner;
SET LOCAL journal.learner_id = :'learner_id';
SELECT body->>'gradeSource' AS grade_source FROM journal.practice_attempts
  WHERE learner_id = :'learner_id' ORDER BY sequence DESC LIMIT 1;
COMMIT;
```

## What the inventory covers

Local IDs, record order, sequence counters, timestamps and action receipts
carry over under the new account. This includes saved and hidden material,
historical external notes, conversations, readings and places, annotations,
practice history and scheduling evidence, active sessions, pending answers,
delivery confirmations and background work. Import preserves the stored
archive and deletion marks. History shows previously archived conversations.
Archived readings stay in the Library’s **Archived** list.

The confirmed zone fills any missing local setting. The same rules compute
due dates and the 4 a.m. practice day. Lookup decisions and wrong flags
travel together. The current word catalog includes learned senses and
growth receipts. Empty and absent
catalogs both have zero entries and zero receipts. Unreferenced
screenshots and historical lookups without a surviving target stay available
as records. Inventory counts overlap.

| Deliberate exclusions and changes | Reason |
| --- | --- |
| Automatic Wikimedia pictures, links and reactions, decisions, jobs and associated hidden pieces. The inventory counts each excluded record and the old setting when present. | Hosted Journal omits automatic pictures. Screenshots are separate. Historical action receipts and activity stay intact. An unrecognized media origin stops the import. |
| The previous word catalog (`.catalog.json.bak`) | This is a local recovery copy. Only the current catalog represents the learner's active vocabulary. |
| SQLite files, physical row addresses and the shared memory index | PostgreSQL receives records in source order, including committed WAL changes recovered on a disposable duplicate. |
| Curation, review, activity, shadow and grading process ownership | Local processes cannot continue on the service. Unfinished owned spans without an outcome are marked interrupted. Pending work and its inputs remain. |
| Sign-in state, unsent drafts and browser preferences | These are outside the saved journal. The hosted account starts with its own browser storage. |
