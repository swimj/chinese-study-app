# Hosting the Mandarin Journal

An invited learner opens the same [Journal](../README.md) on each device.
A saved photo can start a Tutor exchange, an article can become a source
for a lesson, and Practice can resume an answer after the browser closes.
All of that learner's saved material lives in one PostgreSQL 17 database
alongside other learners' separately owned records. The local app still
runs from a SQLite file and its adjacent files.

For deployment use the [operator runbook](../hosted/RUNBOOK.md) and the
[Railway checklist](../hosted/RAILWAY.md). To switch an existing account
use the [sealed import](../hosted/IMPORT.md) into a new, disabled
account in the current service database. The prototype migration history
and recovery checks are incompatible with this service.

## Recovery during beta

The owner uses the hosted Journal daily. The live database contains
private learner data and has no backup yet. Before the next update that
changes the database and each such update thereafter, the operator
[saves a whole-database copy on the Mini](../hosted/RECOVERY.md).
Saving reads from the running database without changing it.

Before beta invitations, the copy command must work against the hosted
database. Tell each early learner this is a beta and their data could be
lost. A local load preserves learner boundaries and pending work while
keeping application connections closed. Point-in-time recovery, daily
copies outside Railway, full restore drills and recovery of one learner
come later. None blocks daily use, product work or invitations.

## One application

The hosted web and worker processes run with Node's SQLite module disabled.
The [release build](../hosted/build.sh) checks that both can load this way.
PostgreSQL 17 holds the learner records, work queue, images and dictionary.
The [local server](../server.ts) continues to open the same SQLite file.
The two schemas evolve independently.

Both use [the screens](../public/index.html), [application.ts](../application.ts),
[journal.ts](../journal.ts), the [practice rules](../ARCHITECTURE.md) and
the same reader and model clients. There are two ways to reach data.

* A single [content read](../content.ts) asks for an image, a conversation
  or a document's paragraphs. [Web](../hosted/web.ts) can answer with a
  [scoped query](../hosted/storage/content.ts) in the same transaction as
  the session check. The worker also requests specific JPEGs when preparing
  a model input. Neither path loads the image library.
* Opening full state or Practice can reconcile the deck, assign work or
  advance the learning day. Those requests use the same durable command
  path as saving an answer. The [worker](../hosted/worker.ts) loads a
  [typed working set](../unit.ts) for one learner and reuses it through
  a burst of actions. Selecting practice repeatedly consults admissions,
  withdrawals, target history, recent preparation and the deck. The
  decision runs synchronously on those records, without a network trip
  for each question. Database reads and commits happen asynchronously
  around those decisions.

To change a rule, use the named operations for the area, for example
[Journal receipts](../journal-repository.ts), [learning evidence](../evidence-storage.ts),
[practice selection](../curation-storage.ts) or [activity](../activity-ledger.ts).
These modules also adapt local SQLite to the same operations. Some include
both implementations and distinguish them by the supplied store. SQL, driver
calls and local file conventions belong behind that boundary. There is no
SQLite query interpreter or SQL translation layer in the worker.
[Architecture checks](../hosted/test/architecture.test.ts) exercise the
restricted runtime and guard the main rule modules.

### What travels with a learner

The [domain migration](../hosted/storage/migrations/002_domain.sql)
replaces the initial mirror tables on a fresh installation. It refuses an
already provisioned service. The [46 domain relations](../hosted/storage/relations.ts)
use learner-first keys, explicit order and same-learner references where the
parent must exist. An annotation can still refer to a built-in reading.
A conversation has individual turns. A saved piece, a word intake, a
document and its reading progress have separate identities. The current
session, ordered cards, attempts, time credits, teaching events, judgments
and preparation records are separate. The learned catalog has entries and
decision receipts. A bookmark change leaves both the article and unrelated
conversation rows untouched. A [storage test](../hosted/test/storage.test.ts)
checks this using PostgreSQL row versions.

[Encoding and decoding](../hosted/storage/journal.ts) keep the board,
structured card content, historical model inputs and other fields that
travel together as JSON. Many evidence fields retain their existing text
representation, including timestamp strings and serialized trace details.
That preserves exact historical inputs and ordering. Split these further
when a query, constraint or independent write needs it. The current
[read and write adapter](../hosted/storage/records.ts) batches ordered
reads, skips old comparison prompts during ordinary work and appends new
immutable evidence. It compares mutable records by key and writes changed
rows or deletions in batches. Committing also checks the learner's version.
On failure the entire working set must be discarded.

The [read-only language interface](../reader-language.ts) offers spellings,
senses and search. The [operator](../hosted/language-import.ts) verifies
the published v1 assets and installs the public indexes in the
[dictionary schema](../hosted/storage/migrations/003_language.sql).
Each [worker](../hosted/language.ts) verifies the converted entries and
builds immutable lookup indexes once. A static indexed file could supply
this same interface later. Personal definitions, lookup history and
feedback always belong to the learner's journal.

The [importer](../hosted/import/run.ts) checks a sealed, stopped copy,
locks a disabled, empty destination, restores every classified row and
sidecar, and compares the result before committing. A matching retry
only verifies. Enablement ends the comparison window. Review the
[exclusion list](../hosted/IMPORT.md#what-the-inventory-covers) before a
switch. Automatic Wikimedia pictures are excluded. Learner screenshots
and previously imported notes remain.
No local stored format change is required.

## Ownership and delivery

Web accepts two connection operations. Each requires its own bearer token
and an exact POST path without a query. Browser sign-in cannot authorize either.

| Client | Operation | Path | Origin | JSON limit |
| --- | --- | --- | --- | --- |
| [ChatGPT via the Mini](../hosted/RUNBOOK.md#connect-chatgpt-from-the-mini) | `save_learning_moment` | `/api/tutor-mcp/moments` | Absent | 64 KiB |
| [Chrome extension](../hosted/RUNBOOK.md#connect-chrome) | `import_article` | `/api/extension/import` | `chrome-extension://` plus a Chrome extension ID | 1 MiB |

The extension requests optional HTTPS access to the paired host. Its popup
can POST directly without preflight or CORS headers. The origin check keeps
ordinary pages out. Clients outside Chrome can forge the origin, so the
token authenticates every import. The [extension](../extension/journal.js)
omits cookies and refuses redirects.

The [operator](../hosted/operator.ts) issues 32 random bytes per connection.
Only the SHA-256 digest reaches PostgreSQL. The
[resolver](../hosted/storage/migrations/005_connections.sql) matches the
digest and the operation selected by web to one enabled learner. Web cannot
list the connections. A per-process budget limits failed lookups to a burst
of 30, replenishing one per second. Only connection intake shares that limit.

1. For browser requests web verifies a short-lived Clerk token and resolves an
   existing issuer and subject binding. It checks the session, access
   generation and browser view. There is no signup path that creates a
   journal. A transaction sets the learner locally, locks the account and
   verifies access. Row security is forced for all journal tables. Offline
   migration and import roles have separate privileges. Database roles are
   trusted service credentials. End users never get a database login.
2. For commands, PostgreSQL commits a request before web waits for the
   result or starts streaming. Request IDs, fields and attachments come
   from the caller. Account selection always comes from the binding.
   For a connection, web rechecks the binding under lock in this transaction
   and on each reply check. Only the validated [note](../external-learning-moment.ts)
   or [article](../extension-import.ts) and JSON content type accompany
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
   cannot safely apply. Provider dispatch first checkpoints pending work.
   PostgreSQL transactions end before waiting for models. Background work
   also flushes on a timer. Incomplete grades, preparation, lookup growth
   and promised Tutor saves use the Journal's own restart logic. A worker
   crash can repeat a provider call and its charge. A committed learner
   action replays through its original receipt.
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
   pauses work until re-enabled. Re-enable only after verifying ownership.
   Unlikely cases shouldn’t make everyday use slower or worse. When you
   return to a tab, you see the journal immediately, just as you left it.
   The [browser boundary](../public/sign-in.js) uses a fresh document per
   sign-in, per-view tab drafts, authenticated image bytes and private
   operator modules. Developer notes wait for a server receipt. A learner
   cannot read another account's records through operator tools, even
   if both accounts have the operator flag.

Provision each account with its IANA time zone. The browser reports changes
through the shared time zone action. Use the learner's 4 a.m. boundary for
the learning day. Existing scheduled recalls follow local calendar dates,
including the separate midnight boundary. UTC timestamps remain instants.

## Size and timing evidence

The risk was the cost of loading a learner's history and running
selection without a local SQL engine. The synthetic journal had 5,006
attempts, 5,032 events, 1,005 saved items and 4,014 conversation turns
in 9,338,698 bytes of serialized source rows. The first PostgreSQL
experiment loaded it in 66 ms. In-process state, Practice and phrase
save took 39.4, 30.4 and 62 ms compared with 16.6, 9.5 and 34.6 ms
locally. Selection took 120.4 ms against 39.5 ms. This led to skipping
unchanged attempts and old comparison inputs and tracking appended
evidence separately.

The repeat below used the standalone release for HTTP. The cold command
load took 81 ms. Both runs used Node 24.24.0 on macOS, a private socket
and PostgreSQL 17.7 built with anonymous shared memory for the sandbox.
Values are medians in milliseconds after one warmup, five samples each.

| Work | Local SQLite | Hosted PostgreSQL |
| --- | ---: | ---: |
| Open full state over loopback HTTP | 42.6 | 85.0 |
| Open Practice over HTTP | 10.6 | 17.7 |
| Keep a phrase over HTTP | 75.0 | 106.9 |
| Collect evidence and choose practice in process | 47.2 | 93.3 |
| Full offline curation pass including persistence | 255.4 | 238.2 |

Run `bash hosted/test/postgres.sh benchmark` as described in the
[runbook](../hosted/RUNBOOK.md). [HTTP timings](../hosted/test/benchmark-http.mjs)
include JSON, loopback, authentication and result delivery where applicable.
[Rule timings](../hosted/test/benchmark.ts) include serialization and changed
rows. Both use the seed dictionary and deterministic demo choices. No model
latency, remote network or pile of screenshots is included. Repeated attempts
exercise history size more than vocabulary diversity. This measures one
journal at a time and establishes no production latency guarantee.

### Capacity

Budget for active learners, concurrent replies, model inputs and the
shared dictionary. A worker uses a pool of up to 32 connections including
a notification listener. Idle accounts release their working sets and
hold no dedicated connection. A cold command still loads much of one
learner's lifetime history, including attempts, activity and lookup
receipts. The cost of comparing mutable collections and serializing the
full state grows with that history. Synchronous decisions can delay
other people in the same process. This is sized for several invited
people. Measure peak memory, queue delay, cold start, volume and
request latency before increasing enrollment. Narrowing command reads
by area and paging long histories are the next useful scaling work.

## When SQLite can be removed

The developer's daily journal has moved to Railway. New study writes
belong there. Preserve a readable local source until any outstanding work
is accounted for. For other imports, verify the stopped journal and sidecars,
exclusions, hosted screens, due work and provider settings before retiring
local writing.

Remove the local adapter branches, server and local-only
tools when no remaining workflow depends on them. Preserve tests for
ordering, retries, isolation, day boundaries, selection and recovery on
PostgreSQL. The offline importer still needs SQLite to read old journals.
The operator also uses it to convert the published dictionary. Retire those
dependencies separately once no old imports remain and the release process
can provide the verified dictionary indexes directly.
