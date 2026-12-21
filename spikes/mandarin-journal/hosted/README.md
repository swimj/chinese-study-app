# Hosted Mandarin Journal

Use the [runbook](RUNBOOK.md) to build and rehearse the two-account HTTPS
service. Save a note with an optional JPEG, reopen it from History and look
up a word. Open the Library to read or [add a web page](#web-addresses). Start a quick chat or ask the Tutor about a saved piece. All
model calls use deterministic stubs.
The local Journal keeps its own entry point and data. The
[hosting design](../design/hosted-service.md) also covers later stages.

## How a tab stays with its learner

[Web](web.ts) exposes only the sign-in shell, its two assets, health, view
bootstrap, sign-out, saves, their images, saved-text lookups, quick chats,
Tutor follow-ups, readings and bookmarks. The browser sends a Clerk bearer token
on every private request. [Verification](auth.ts) checks RS256 with a
pinned public key, issuer, required authorized party, times, v2 session claims
and the enabled database binding. There is no enrollment path over HTTP.

The server hashes the verified issuer, subject, session ID, learner and access
generation into a stable view identifier. The browser pins that identifier
once per document. The identifier has no authority by itself. Even if an old tab gets a
new account's token, its view header fails. A separate cookie or local login
exchange would duplicate session identity here. External revocation alone
can lag until JWT expiry. Explicit sign-out also persists the revoked session
in PostgreSQL and blocks the old token immediately.

[The page](public/journal.js) shares only a session marker across tabs. It
checks for switches before rendering or sending, aborts callbacks and drops
the private DOM on invalidation. It masks the page on freeze and verifies
again on resume. It restores text and the retry ID only for
the verified view on a reload in the current tab, separately for capture,
each quick chat and each saved piece. A reload drops unsent
image bytes. Reattach the same file to retry an unanswered save. No draft
submits automatically. Editing the text starts a new request.

[Session checks](storage/sessions.ts) serialize admission and delivery with
logout. Between them an accepted operation retains its learner and generation.
A lost reply or sign-out cannot move or cancel a valid save. A disablement
can fence that work and its job. Both processes require the ordered migrations
and open the pinned v1 language release read-only. On a [restored database](RESTORE.md)
the WAL timeline must be opened by an offline operator, the binding confirmed
and the signed Clerk session created after opening. A refreshed token from
an older session cannot pass. Restored jobs remain held for separate review.

## Look up a saved word

Tap a word, focus one with Tab and use the arrow keys and Enter, or select up
to 32 characters and choose **Look up selection**. The newest answer stays
visible. Expand **Earlier lookups** for the rest. **Mark as wrong** keeps the
answer and records its first flag. Reopen the note to see its history.
Synthetic examples include 行 in 行！ (xíng)
and a selection of 行 in 一行字 (háng). A tap can resolve to a longer word.

Under `/api/saves/:piece/lookups`, GET lists decisions and POST accepts
`requestId`, `kind` (tap or selection) and UTF-16 offsets `start` and `end`.
The server reloads the immutable text. GET `/:lookup` reads one decision.
POST `/:lookup/wrong` takes a request ID and returns the updated decision.
GET `/:lookup/wrong/:flag` verifies the whole chain. Each write has its own
learner-scoped request namespace. Foreign and absent resources return 404.

[Matching](../reader-match.ts) and [range validation](../reader-lookup-input.ts)
are shared with local lookup. The [stub](reader.ts) chooses from v1 cards
and this learner's active additions for the resolved spelling. It recognizes
a few synthetic contexts and otherwise falls back to the first card. Unknown
selections can have no entry. It provides no evidence of general model quality.

[Storage](storage/lookups.ts) rechecks the receipt and applicable cards under
the learner lock after dispatch. A changed menu requires a new decision.
The saved gesture, resolved span, answer and evidence commit with a growth
job anchored to the original encounter. The job version orders decisions
within one learner. The [worker](storage/jobs.ts) only claims the earliest
unfinished growth job, even when that job is backing off. One receipt per
decision either adds a learned label or points to an existing addition.
The receipt, published trace and lease completion commit together. A crash
can repeat a stub call. No successor job is needed.

The [migration](storage/migrations/003_lookup.sql) cancels an outstanding
lease in the flag transaction. A flag after publication leaves the receipt
intact and excludes the flagged addition from future menus. Flagging a link
doesn't withdraw a different decision's addition.

## Run the isolation suite

From `spikes/mandarin-journal`, use a non-root account with PostgreSQL 17's
`initdb`, `postgres` and `pg_ctl` on PATH. No running server is needed.

```sh
npm ci
npm run check
python3 language-assets/tools/fetch_release.py v1
npm run test:hosted
```

The [runner](test/postgres.sh) creates an empty temporary cluster with trust
authentication on a private Unix socket and TCP disabled. It stops the cluster
and removes that directory on exit. The suite creates its own roles and uses
synthetic notes and one-pixel JPEGs. The [source fixture](test/fixture.ts)
pairs a local piece and screenshot with the expected hosted text, digest,
length and media type. The local ID supplies a repeatable request key. It
never becomes the hosted piece ID.

For the packaged HTTPS and browser cases, follow the
[Linux rehearsal](RUNBOOK.md#local-https-rehearsal).
See [extending the suite](RUNBOOK.md#extend-the-isolation-suite) before
adding another hosted feature.

Run `npm test` separately for the local Journal. Those tests need no PostgreSQL.

## Offline import boundary

The [offline command](RUNBOOK.md#rehearse-the-offline-import)
rechecks the sealed copy on every run. [One transaction](import/run.ts)
locks the migration history and disabled learner, checks for an empty
journal except the provisioned settings row, and publishes the ID map,
data and receipt together. The receipt binds the learner, manifest digest,
converter, ordered migrations, language release and counts. Comparison
reads every owned row back, including the edges and hidden records, before
commit and on repeat runs. A populated account with no matching receipt
cannot be overlaid. The importer has a separate login under forced RLS.
It cannot enable a learner, bind an identity or enqueue work.

[Foundation](import/foundation.ts) preserves saved array order separately
from receipt row order. Each saved item has a piece and encounter. Only a
linked home capture or external moment supplies an immutable original.
The event preserves exact text, even an empty string for an image. Display
fields, source context, focus and references stay separate. Historical
and derived pieces can lack originals. History can open the saved fields and
screenshot alone. It labels missing originals and unavailable sources,
and skips interpretation and lookup controls for imports.
Deletion, pending review and word intake links identify other relevant
requests. Missing receipts leave no invented action. Unlinked receipts
wait for later areas. Local SHA-256 fingerprints over serialized actions
retain their own format and cannot satisfy a hosted save retry.

The [board area](import/board.ts) preserves group dispositions and the
positions of non-saved deletions in the same sequence as saved deletions.
The list, detail and image routes exclude individually hidden pieces and
those hidden by a group in the [local projection](import/visibility.ts).
Only that visibility flag travels with the piece. Placement never creates
a source link, and a citation alone does not hide a piece. Reading keys retain
their mapped document and, when present, passage and annotation IDs.

For a saved word, follow `intake_pieces` by learner and piece to
`word_intakes` for the request, exchanges and optional external note.
Follow that piece to `originals` for the learner's exact wording. The
reverse path uses the note's mapped triage intake IDs and ordered results.
Media anchors use the same piece, annotation and reading IDs. Only
labelled source links and credits reach the page. Media work and word
requests retain their recorded status outside the worker queue. See
[migration 005](storage/migrations/005_board.sql) for tables and grants.

To extend the import, add an [area](import/area.ts) to the ordered list in
[run.ts](import/run.ts) and bump the converter version. Resolve IDs and
embedded references while projecting the checked source, including keys
reserved for later records. Load in dependency order and query the
destination independently for comparison. Include both endpoints in edge
keys and store meaningful positions explicitly. Update waiting counts,
destination table coverage, minimum grants, migration packaging and the
[PostgreSQL tests](test/postgres.test.ts). Rehearse the combined converter
in fresh databases.

## Conversation history and Tutor context

[Migration 007](storage/migrations/007_conversations.sql) adds six learner
tables. `threads` and `turns` preserve both array orders. `active_thread`
selects the default chat. `reflections` stores each stretch's exclusive
end, and ordered `takeaways` point to a turn in that same thread.
`tutor_messages` has its own order. A missing historical ID stays null.
The [conversation importer](import/conversations.ts) retains each recorded
citation and resolves existing saved references to threads and reflections.
Reading references resolve to the stored document and optional paragraph.
Annotation and attempt targets still await import. The attachment store includes screenshots found only in history.

[Server reads](storage/conversations.ts) require a verified learner.
`loadConversation` returns the chat bar flag, board disposition and individual
turn visibility separately. `loadReflection` includes the conversation and
quoted turns. `recentTutorMessages` returns the requested tail in original
order. These reads include linked screenshot bytes and ordered saved results
for assistant messages matching the current word request. Earlier requests
retain their own IDs. A capture question or follow-up points back to its
recorded Tutor message. The full history reads stay server-side.

`loadTutorContext` accepts a request or worker scope and an optional hosted
thread ID. It returns null for a missing or foreign selection. The
[shared projection](../conversation-context.ts) uses the selected topic and
turns, other chats in thread order with their titles as sources, all Tutor
messages and imported saved items in order. It includes hidden material
just as the local Tutor does. It omits image bytes and board metadata.
By default, an ask in Talk uses the thread source. A linked reading uses
the local discussion excerpt around the bookmark. Built-in chats match
only a complete pinned snapshot. For an independent Tutor request, supply
the trigger and its own source, even when that source is empty. For asks, `recentReadings` includes up to three openings, with
only the title when the source already contains the opening. Undated places
follow dated visits. Annotations await import. No reply is generated.

## Library and bookmarks

[Migration 011](storage/migrations/011_readings.sql) adds four learner tables.
`readings` stores ordered snapshots and provenance. `reading_paragraphs`
keeps the exact text, headings, order and cumulative non-whitespace character
counts. The [converter](import/readings.ts) checks the built-in collection
digest and copies both stories into the same store as imports. Paragraph
map keys include the local document ID. `reading_imports` links historical
actions to documents only where a receipt recorded the association.

[GET /api/readings](storage/readings.ts) returns summaries without paragraph
text. As in the local Library, archived and deleted groups stay off the
shelf. Direct citations can still open the snapshot. GET
`/api/readings/:id` returns ordered paragraphs and the bookmark. Neither
read changes progress. Missing and foreign targets return 404.

POST `/api/readings/:id/position` takes `paragraphId`, `revision` and
`setBookmark`. Within the learner lock, a session check fences logout and
the current revision fences stale or repeated requests, including manual
rewinds. A 412 stops that tab's saves until the learner reopens the reading.
`reading_progress` records each successful visit and its order. A known
null sitting start means before the first paragraph. An absent historical
start stays unknown until the next visit. The [local rules](../reading.ts)
start a new sitting after three hours, count characters through the bookmark
and keep completion even after a deliberate rewind.

### Web addresses

With [URL import enabled](RUNBOOK.md#enable-or-stop-web-imports), POST
`/api/readings/import` with a random UUID `requestId` and `url`. The response
contains `documentId` or a `preview` with the title, complete ordered text
and `previewId`. Confirm by repeating the original input with that ID.
The browser renders text nodes and keeps the address for retry. No site
HTML, images or links are embedded. No model judges the page.

[Migration 012](storage/migrations/012_url_import.sql) extends the inventory.

- Learner data includes new URL snapshots and their SHA-256 `snapshot_digest`
  over the title, source, kind and ordered blocks with fresh UUIDs, heading
  flags and cumulative character counts. Local copies retain null digests and
  their original ID maps. The [restore check](recovery/integrity.ts) verifies
  both paths and counts only historical rows against sealed import reports.
- The `importReading` action, `hosted-url-v1` receipt with canonical URL
  fingerprint, `reading_imports` link and optional confirmation ID commit
  together with any new document, paragraphs and progress. A lost response
  can be retried without fetching again. Another address conflicts. A new
  request for the same address can link to the same snapshot, including a
  pasted article. Browser selections are skipped. An earlier notice stays
  intact when the learner imports a replacement.
- `reading_previews` is transient private learner data. One pending article
  per session survives web restarts for 15 minutes. A newer preview in that
  session replaces it. Confirmation checks learner, access generation,
  session, request, URL, token and expiry under the learner lock. Saving
  removes pending copies of that address for this learner. A matching
  committed retry returns the receipt. Web sweeps expired rows on startup
  and every minute, including abandoned sessions. Backups can contain
  previews until the backup expires.
- `control.learners.reading_token` and `reading_until` are transient
  admission state. The reservation expires after 30 seconds if web dies.
  Opening a restored database clears reservations and all previews.
  The offline importer can check for preview rows but cannot read their text.

## Sending and retrying

[Migration 008](storage/migrations/008_replies.sql) extends existing
learner tables. [Start and send](storage/replies.ts) use `actions` and
`receipts` with the hosted chat fingerprint format. A start action ID
identifies a quick thread. A send action ID identifies its user turn or
Tutor message. A reply job binds exactly one of those IDs as `quick_turn`
or `tutor_question`. Its version is the submitted message count plus one.
Capture and growth jobs still require an encounter. Tutor messages link
directly to their piece. These links, the unique `reply_to` on each
assistant answer and the job's `retry_base` are durable. The importer
leaves the new message links null and creates no reply jobs.

GET `/api/quick` lists open chats. POST with a request ID starts one.
GET `/api/quick/:thread` or `/api/saves/:piece/tutor` returns ordered
messages, revision and reply status. POST to either with `requestId`,
`revision` and `text` to send. A 412 means refresh and review newer turns.
A 422 means the request ID already describes a different operation or
payload. Missing and foreign targets return 404. The browser reconciles
an unanswered send against its request ID when reopening the conversation.

POST `/retry` under either destination with the failed job ID as `jobId`.
The database advances the attempt baseline while preserving the lifetime
attempt numbers in the trace. POST `/close` under a quick chat with an
empty object to remove it from the list. Narrow owner functions let the
web login make these transitions without general job updates or deletes.

### Reply inputs

[The worker](storage/reply-worker.ts) selects bounded history before the
accepted user message and passes that message separately. The
[shared projections](../history-view.ts) remove internal identifiers.
Neither stub receives credentials, tools, request IDs or learner IDs.

- The conversation partner receives the title, source and previous 12
  turns of this chat, as in [friendTurn](../tutor.ts). Linked readings use
  the discussion excerpt at the bookmark. Chats without a source use the title.
- The Tutor receives a Home question, the last eight prior Tutor turns and
  the active Talk title when present, as in [ask](../situations/ask.ts).
  A new journal can have no active Talk thread. Hosted sends structured
  saved fields and the exact original note in place of the local page's
  assembled source excerpt. A new hosted note has no separate saved
  display fields. An imported piece can lack an original. The selected
  screenshot travels as exact bytes, preferring the original attachment
  over the saved copy. The local text follow-up does not resend the image.
  The Tutor also receives up to three recent reading openings. Annotation
  history, recall and practice tools are unavailable here. The stub always
  returns a plain reply with no action.

The [publication transaction](storage/reply-worker.ts) is the place to
persist a future Tutor action with its answer. Nothing here routes new
captures or resumes interrupted deliveries from before import.

## Storage and worker boundaries

- [Offline administration](storage/admin.ts) bootstraps a dedicated database
  once as administrator. The migrator assumes the non-login owner role for
  versioned migrations, provisioning and enablement changes. Add migrations
  in order to the version list. Keep the schema inventory test in sync.
- Only the [offsite copy](OFFSITE.md) uses `journal_dump`. Its read grants
  span all learners and BYPASSRLS is confined to that Journal role.
- The web process uses a `journal_web` pool. Only a trusted server
  binding may supply the learner UUID and generation to
  [verifiedRequest](storage/transaction.ts). That adapter assumes identity
  verification by the caller. Never construct it from the capture body.
  A process that can run arbitrary SQL and change the learner setting is
  inside the trust boundary. The database policies backstop missing filters.
- [save and reopen](storage/captures.ts) use the control row lock on one
  connection. A single SELECT reopens the original with any committed result.
  The hosted JPEG limit is 1 MiB and 8,192 pixels per side. Validation checks
  structure without decoding. Exact text and JPEG digest determine replay
  within a learner and request ID. A changed payload raises RequestConflict.
- [runWorker](worker.ts) takes a `journal_worker` pool and an AbortSignal.
  It visits enabled learners in rounds, one job per learner, and stops
  polling on abort. Only the stub runs between load and publication. Each
  claim lasts 30 seconds. The worker stops waiting after five seconds,
  requests cancellation and discards late replies even when the interpreter
  ignores cancellation. Failed calls back off for one then two seconds.
  A third failure or expired third lease ends the job. A crash may repeat a
  call. The unique interpretation and job completion commit together.
  An unexpected job error leaves the lease rules in charge of recovery
  and the round continues with the next learner. After startup a database
  interruption triggers queue retries at 250 ms, doubling to at most five
  seconds. Warnings omit learner data and exception details.
- Disablement cancels all queued and running jobs and advances the access
  generation. Re-enabling allows fresh saves. Replaying an old request with a
  fresh scope returns its original IDs without reviving cancelled work.
  Only failed reply jobs from the current generation offer manual retry.

The [first migration](storage/migrations/001_capture.sql) separates control
from learner tables. Only the job lease token and deadline are transient.
The trace records job events and attempts without note text or image bytes.
An interpretation references its job, which binds the exact action and
encounter. Actions have a stable recorded order within each learner. Follow the encounter through the saved piece to the immutable
original and optional attachment.
