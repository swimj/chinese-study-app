# Import a local Journal into one invited account

Run this once from the operator's machine. Use the same checkout as the
[hosted service](RUNBOOK.md), with its Node version, installed dependencies
and [verified v1 language assets](RUNBOOK.md#create-or-suspend-an-account). Work from `spikes/mandarin-journal`. The import
reads a stopped copy. Later edits made locally will stay local. For a final
switch, finish or save browser drafts first and keep local writers stopped.

For a rehearsal, `npm run test:hosted` uses a private PostgreSQL 17 cluster,
the seed and pinned v1 language assets, [a synthetic week](test/sealed.ts) and
the [real import commands](test/import.test.ts). It needs no invitation,
model, outside connection or personal data.

## Prepare the destination

1. [Seal and check the stopped copy](../RUNBOOK.md#seal-and-check-a-stopped-copy-for-hosted-import).
   Keep `SET` pointing at the private parent of the copy and manifest.
   Review the inventory, especially `exclusions`, `unknown` and `outstanding`.
   Check space for the SQLite duplicate and memory for the journal plus
   sidecars. Keep both the originals and the sealed set private and intact.
2. Use the current migration in a [fresh PostgreSQL 17 database](RAILWAY.md).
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

   For the service operator's own journal, replace `invite` with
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
     WHERE issuer = :'issuer' AND subject = :'subject' AND NOT enabled;
   COMMIT;
   ```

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

If the connection drops, repeat the identical `load`. A committed import
makes a repeat load verify only. A different seal, changed destination or
missing data causes refusal. On refusal leave the account disabled. Run
the source check again and check the account, role, schema and language
release privately. For an older SQLite layout, upgrade a separate duplicate
with the current local app before taking a fresh stopped copy. Never edit
the seal, reset the import receipt or clear a destination to force a retry.

After both checks succeed, keep the real account disabled until the
[worker is running in live mode](RUNBOOK.md#operate-the-worker). Never use
the `--synthetic` flag for an actual journal. An offline worker refuses to
open enabled real accounts because the demo tutor can grade pending work.
Enabling lets background work resume immediately, including model calls
before sign-in, and ends the comparison window.

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts enable "$DEST"
```

## What the inventory covers

Local IDs, record order, sequence counters, timestamps and action receipts
carry over under the new account. This includes saved and hidden material,
historical external notes, conversations, readings and places, annotations,
practice history and scheduling evidence, active sessions, pending answers,
delivery confirmations and background work. The confirmed zone fills any
missing local setting. The same rules compute due dates and the 4 a.m.
practice day. Lookup decisions and wrong flags travel together. The current
word catalog includes learned senses and growth receipts. Empty and absent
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
