# Hosting the Mandarin Journal

An invited learner opens the same [Journal](../README.md) on each device.
A saved photo can start a Tutor exchange, an article can become a source
for a lesson, and Practice can resume an answer after the browser closes.
All of that learner's saved material lives in one PostgreSQL 17 database
alongside other learners' separately owned records. The local development
fixture and tests use a SQLite file and its adjacent files.

For deployment use the [operator runbook](../hosted/RUNBOOK.md) and the
[Railway checklist](../hosted/RAILWAY.md). To switch an existing account
use the [sealed import](../hosted/IMPORT.md) into a new, disabled
account in the current service database. The prototype migration history
and recovery checks are incompatible with this service.

## Recovery during beta

[Save a whole-database copy on the Mini](../hosted/RECOVERY.md) before each
update that changes the database. The save reads from the running service.
Verify a successful hosted save before invitations and tell early
learners that beta data can be lost. Restoring locally keeps application
connections disabled. Point-in-time recovery, automated copies outside
Railway, full restore drills and single-learner recovery are deferred during
beta. See the [offsite policy](../hosted/OFFSITE.md).

## One application

The hosted web and worker processes run with Node's SQLite module disabled.
The [release build](../hosted/build.sh) checks that both can load this way.
PostgreSQL 17 holds the learner records, work queue, images and dictionary.
The hosted and local schemas evolve independently.

Both use [the screens](../public/index.html), [src/server/application.ts](../src/server/application.ts),
[src/journal.ts](../src/journal.ts), the [practice rules](../ARCHITECTURE.md) and
the same reader and model clients. There are two ways to reach data.

* A single [content read](../src/server/content.ts) asks for an image, a conversation
  or a document's paragraphs. [Web](../hosted/web.ts) can answer with a
  [scoped query](../hosted/storage/content.ts) in the same transaction as
  the session check. The worker also requests specific JPEGs when preparing
  a model input. Neither path loads the image library.
* Opening full state or Practice can reconcile the deck, assign work or
  advance the learning day. Those requests use the same durable command
  path as saving an answer. The [worker](../hosted/worker.ts) loads a
  [typed working set](../src/storage/unit.ts) for one learner and reuses it through
  a burst of actions. Selecting practice repeatedly consults admissions,
  withdrawals, target history, recent preparation and the deck. The
  decision runs synchronously on those records, without a network trip
  for each question. Database reads and commits happen asynchronously
  around those decisions.

To change a rule, use the named operations for the area, for example
[Journal receipts](../src/storage/journal-repository.ts), [learning evidence](../src/storage/evidence-storage.ts),
[practice selection](../src/practice/curation-storage.ts) or [activity](../src/activity/activity-ledger.ts).
These modules also adapt local SQLite to the same operations. Some include
both implementations and distinguish them by the supplied store. SQL, driver
calls and local file conventions belong behind that boundary. There is no
SQLite query interpreter or SQL translation layer in the worker.
[Architecture checks](../hosted/test/architecture.test.ts) exercise the
restricted runtime and guard the main rule modules.

### What travels with a learner

The [PostgreSQL schema](../hosted/storage/migrations/002_domain.sql) uses
learner-first keys, explicit order and same-learner references where the
parent must exist. For example, reading progress has its own row so a
bookmark update leaves the article and conversation rows untouched.
[Record codecs](../hosted/storage/journal.ts) keep structured card content
and historical model inputs together where they are read and written as a
unit. A query, constraint or independent write can justify splitting out a
field. Preserve exact historical inputs and ordering when changing encoding.

The [persistence adapter](../hosted/storage/records.ts) batches ordered reads,
leaves most historical comparison inputs in PostgreSQL during ordinary work,
and appends new immutable evidence separately from mutable state. It writes
changed rows and deletions by key. A version check guards commits. Discard
the working set after a failed commit.

Retain the links among attempts, events, judgments, displayed cards and
scheduling when changing practice storage. Attempt review and Tutor quotes need the
original cue, answer and feedback. Retry grading and later practice decisions
also depend on that evidence. Check those readers before treating old card
content or diagnostic rows as disposable.

The [read-only language interface](../src/reading/reader-language.ts) offers spellings,
senses and search. The [operator](../hosted/language-import.ts) verifies
the published v1 assets and installs the public indexes in the
[dictionary schema](../hosted/storage/migrations/003_language.sql).
Each [worker](../hosted/language.ts) verifies the converted entries and
builds immutable lookup indexes once. Personal definitions, lookup history and
feedback always belong to the learner's journal.

The [importer](../hosted/import/run.ts) checks a sealed, stopped copy,
locks a disabled, empty destination, restores every classified row and
sidecar, and compares the result before committing. A matching retry
only verifies. Enablement ends the comparison window. Review the
[exclusion list](../hosted/IMPORT.md#what-the-inventory-covers) before a
switch. Automatic Wikimedia pictures are excluded. Learner screenshots
and previously imported notes remain.

## Ownership and delivery

Web chooses a connection's required permission by exact method and path.
Each client needs its own bearer token. Browser sign-in cannot authorize
these routes. Two connections submit work to the worker.

| Client | Operation | Path | Origin | JSON limit |
| --- | --- | --- | --- | --- |
| [ChatGPT via the Mini](../hosted/RUNBOOK.md#connect-chatgpt-from-the-mini) | `save_learning_moment` | `/api/tutor-mcp/moments` | Absent | 64 KiB |
| [Chrome extension](../hosted/RUNBOOK.md#connect-chrome) | `import_article` | `/api/extension/import` | `chrome-extension://` plus a Chrome extension ID | 1 MiB |

The extension requests optional HTTPS access to the paired host. Its popup
can POST directly without preflight or CORS headers. The origin check keeps
ordinary pages out. Clients outside Chrome can forge the origin, so the
token authenticates every import. The [extension](../extension/journal.js)
omits cookies and refuses redirects.

[Shape Manipulator](../hosted/RUNBOOK.md#collect-developer-notes-on-the-mini)
uses `sm_operator` without an Origin header. [Web](../hosted/web.ts) rechecks
the connection, enabled account and operator role in each scoped transaction.
The [collection](../hosted/storage/reports.ts) runs entirely in web.

* `GET /sm/reports` returns up to 20 pending entries in save-time order,
  breaking ties by original number. Each page fits in 1 MiB of UTF-8 JSON.
  The 256 KiB body budget covers the full editor text and context. Oversized
  legacy text travels as a separate file. Missing screenshots are noted in
  the body. A file GET requires the same permission and a pending note in
  that journal. The URL identifies the report, keeping image hashes private.
* `POST /sm/reports/confirm` accepts a JSON object with an `ids` array.
  Only matching, pending entries get a collection time. A repeat or unknown
  ID has no effect. Web returns 204 after commit. No read advances a cursor.
* The [migration](../hosted/storage/migrations/006_dev_reports.sql) derives
  repeatable IDs for existing notes and assigns a fresh UUID on insert.
  The worker preserves these fields and collection times. A replay can
  fill a missing browser screenshot on a surviving row. The report keeps
  the availability recorded when the note was saved. Web runs retention
  independently under the same learner lock used for saves.

The same credential allows `GET /sm/status` with no query or body.
[Check the release](../hosted/RUNBOOK.md#check-the-running-release) after
updating. Web reads the latest applied migration under the operator check
and releases the transaction before [probing the worker](../hosted/status.ts).
A fresh random key ties the PostgreSQL notification and reply to one
request. Separate channels bypass learner discovery and the request queue.
No journal opens, work starts or model runs for this check.

Version 1 reports the responding web process and the first worker to
answer within two seconds. A reply during overlap identifies one process
and cannot prove that all workers have switched. Each reports its own
image commit and UTC process start. An unknown commit and both deployment
times are null. A silent worker, including a version without this protocol,
has null commit and start and is unhealthy. Web checks schema compatibility
as at startup. Both components must be healthy for overall health. An
authenticated check returns HTTP 200 even when unhealthy. If PostgreSQL
cannot verify access, web returns no status data.

The [operator](../hosted/operator.ts) issues 32 random bytes per connection.
Only the SHA-256 digest reaches PostgreSQL. The
[resolver](../hosted/storage/migrations/005_connections.sql) matches the
digest and the operation selected by web to one enabled learner. Web cannot
list the connections. A per-process budget limits failed lookups to a burst
of 30, replenishing one per second. All connection routes share that limit.

1. For browser requests web verifies a short-lived Clerk token and resolves
   the issuer and subject binding. It checks the session, access
   generation and browser view. A transaction sets the learner locally, locks the account and
   verifies access. Row security is forced for all journal tables. Offline
   migration and import roles have separate privileges. Database roles are
   trusted service credentials. End users never get a database login.
   [Invitations](../hosted/invitations.ts) are instance-wide. With the
   [optional web key](../hosted/RAILWAY.md#enable-invitations-on-web), any
   signed-in browser operator can manage invitations, create a missing
   journal for an accepted signup and change ordinary learners' access.
   Web calls Clerk after releasing the transaction. It rechecks operator
   access and session under lock before a database change. Addresses stay
   out of worker jobs and journal records. A compromised web process could
   use the key to manage all users in that Clerk instance.

   Only the browser's initial `POST /api/view` can automatically open a
   journal. For an unbound subject, [web checks](../hosted/clerk.ts)
   the accepted invitation and matching verified address. A fresh random
   marker with the Journal origin travels from the invitation into the
   user's [backend-written public metadata](https://clerk.com/docs/guides/users/inviting#with-invitation-metadata).
   Legacy signups missing that evidence require operator confirmation.
   The [database function](../hosted/storage/migrations/007_learner_access.sql)
   chooses a fresh UUID and inserts ordinary learner settings in the same
   transaction. Conflicts leave the binding untouched. Web resolves the
   enabled identity again before granting access. Existing accounts,
   including disabled bindings, bypass this Clerk check.
2. For journal commands, PostgreSQL commits a request before web waits for the
   result or starts streaming. Request IDs, fields and attachments come
   from the caller. Account selection always comes from the binding.
   For a connection, web rechecks the binding under lock in this transaction
   and on each reply check. Only the validated [note](../src/tutor/external-learning-moment.ts)
   or [article](../src/reading/extension-import.ts) and JSON content type accompany
   the route. Browser jobs retain selected headers. Notifications
   wake the worker. A one-second scan covers missed notifications and
   scheduled work.
3. A worker claims the learner under lock with a renewable four-second
   lease. A short pooled transaction loads the initial records. Every
   commit checks the account generation and claim token. A replacement
   can take over after expiry. A late result from the displaced worker
   cannot be published. After five idle seconds with no jobs running, the
   worker saves the quiet deadline and schedules a wake for the earliest
   of that check, a [comparison retry](practice-curation.md#when-another-comparison-is-due),
   local midnight and 4 a.m. It then releases the working set. An ordinary
   return resumes the saved schedule. Crash recovery rechecks unfinished
   work. Both paths recover the retry limit and deadline from pass history.
4. Multiple actions can proceed while one waits on a provider. The
   Journal checks revisions, expected turns, request fingerprints and
   card identities. It returns a conflict for a stale operation that
   cannot safely apply. By default the worker checkpoints pending work
   before each provider call. This protects Tutor replies, grading and
   background jobs, including dictionary growth. Both typed recall shadow
   calls wait for their shared claim to commit before their model timers
   start. PostgreSQL transactions end before waiting for models.

   The [worker](../hosted/worker.ts) can send a foreground lookup decision or
   explanation directly while its last successful claim check is fresh.
   The request is durable and the scan that admitted it verified access.
   Only activity, including practice session attribution, precedes the
   answer. A lookup changes no card, grade or promised save. Its unfinished
   activity alone does not trigger the 50 ms flush. Other writes can still
   flush it. The lookup record and replay receipt commit before delivery.

   The worker checks again before dispatch if four seconds have passed
   since the start of its last successful claim transaction. Until it
   learns of a disable or displacement, an admitted lookup can still send
   a call inside that window. Every result must pass the commit checks
   in step 3. A crash can repeat a call and its charge. A committed
   learner action replays through its original receipt. Incomplete grades,
   preparation, lookup growth and promised Tutor saves use the Journal's
   own restart logic.
5. A reply is deliverable only after its associated changes commit.
   Deltas are provisional. The final response carries the authoritative
   state. Web verifies the session or connection, deletes collected replies
   and allows cleanup of abandoned replies after five minutes at idle. The action
   receipts last beyond delivery. A retry with the same action ID reuses
   its receipt. A fresh ChatGPT tool call gets a new ID and the usual
   [similarity check](architecture/tutor.md#from-chatgpt-to-an-external-tutor-note).
   Chrome retries reuse the same reading when the source URL (ignoring
   the fragment), normalized paragraphs and heading markers match. Changing
   only the page title preserves the original reading and its annotations.
   Repeated uploads use content IDs. A deliberate new lookup carries
   a fresh ID. Accepted URL previews use the exact reviewed snapshot.
   Idle cleanup removes day-old previews when the queue is clear.
6. Signing out revokes the session in PostgreSQL and closes the browser
   view across tabs. Revoking a connection blocks new requests and replies
   through that credential independently. Accepted work still runs for its owner.
   Disabling an account increments its generation, fences old workers and
   pauses work until re-enabled. The access change wakes workers and
   connected learner pages through PostgreSQL notifications. Each page's
   long poll holds no database connection while waiting. An offline page
   can retain its display until it reconnects. Re-enable only after verifying ownership.
   The [browser boundary](../public/sign-in.js) uses a fresh document per
   sign-in, per-view tab drafts, authenticated image bytes and private
   operator modules. Developer notes wait for a server receipt. A learner
   cannot read another account's journal records through operator tools, even
   if both accounts have the operator flag.

Automatic creation checks the browser's IANA time zone and falls back to
UTC. Operator recovery starts in UTC. The browser reports changes
through the shared time zone action. Use the learner's 4 a.m. boundary for
the learning day. Existing scheduled recalls follow local calendar dates,
including the separate midnight boundary. UTC timestamps remain instants.

## Size and timing evidence

In the first synthetic PostgreSQL comparison, practice selection took
120.4 ms against 39.5 ms locally. That cost motivated skipping unchanged
attempts and old comparison inputs and tracking appended evidence separately.

The [PostgreSQL benchmark](../hosted/RUNBOOK.md#verify-a-release-without-outside-services)
compares local and hosted paths on a synthetic journal with thousands of
attempts and conversation turns. The [HTTP benchmark](../hosted/test/benchmark-http.mjs)
includes loopback, authentication and delivery. The [rule benchmark](../hosted/test/benchmark.ts)
isolates application, serialization and persistence costs. Both use a seed lexicon
and run without provider calls. Use them to compare changes
under the same setup. Assess hosted latency and capacity separately with
real network, image and provider costs and concurrent learners.

### Capacity

Budget for concurrent working sets, replies, model inputs and the shared
read-only dictionary. Idle accounts release memory and hold no dedicated
connection. A cold command loads much of a learner's lifetime history,
including attempts, activity and lookup receipts. Row comparisons and full
state serialization grow with that history. Synchronous rules can also delay
other learners handled by the same process.

Before adding accounts, measure peak memory, queue delay, cold starts,
request latency and volume under concurrent use. Compare service metrics
across quiet and active periods to distinguish idle resource usage from work
that scales with traffic. Include every learner's images, row and index
sizes, and write traffic in the database budget. Use the measured size of
the whole-database copy when planning transfer and storage. When estimating
the size of a local journal before import, run
[`node src/tools/journal-size.ts COPY MANIFEST`](../src/tools/journal-size.ts) on a
[sealed copy](../RUNBOOK.md#seal-and-check-a-stopped-copy-for-hosted-import).
The report separates file sizes from stored value bytes by category. Those
value bytes describe the source content, and PostgreSQL has its own row and
index overhead.

## When SQLite can be removed

Remove the local adapter branches, server and local-only
tools when no remaining workflow depends on them. Preserve tests for
ordering, retries, isolation, day boundaries, selection and recovery on
PostgreSQL. The offline importer still needs SQLite to read old journals.
The operator also uses it to convert the published dictionary. Retire those
dependencies separately once no old imports remain and the release process
can provide the verified dictionary indexes directly.
