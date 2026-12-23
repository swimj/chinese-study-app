# Hosting the Mandarin Journal

An invited learner opens the same [Journal](../README.md) on each device.
A saved photo can start a Tutor exchange, an article can become a source
for a lesson, and Practice can resume an answer after the browser closes.
All of that learner's saved material lives in one PostgreSQL 17 database
alongside other learners' separately owned records. The local app still
runs from a SQLite file and its adjacent files.

For deployment use the [operator runbook](../hosted/RUNBOOK.md) and the
[Railway checklist](../hosted/RAILWAY.md). To switch an existing account
use the [sealed import](../hosted/IMPORT.md). Use a fresh database. The
prototype migration history and [recovery checks](../hosted/RECOVERY.md)
are incompatible with this service.

## One application

[server.ts](../server.ts) wires the local file to
[application.ts](../application.ts). Hosted [web](../hosted/web.ts)
serves sign-in, authenticates the browser and accepts work. The
[worker](../hosted/worker.ts) calls that same application with a private
in-memory SQLite database reconstructed from PostgreSQL. Both use
[the screens](../public/index.html), [journal.ts](../journal.ts), the
[practice rules](../ARCHITECTURE.md), reader and model clients directly.
The browser still gets the full state response. Opening the Journal or
polling Practice can reconcile a deck, start jobs or advance a learning
day. Both GETs go through the same commit path as a save.

We chose the memory database because the rules consult the record many
times during one decision. A new lesson can involve admissions, withdrawals,
priority, matching occurrences, preparation history and a current deck.
Keeping those reads synchronous preserves transaction boundaries and lets
one rule change reach both apps. Translating each query into a remote
round trip would also put network latency inside selection loops. The
cost is loading and retaining whole journals and maintaining the mapping
between two database schemas. Only the worker needs SQLite to run these
queries. Its copy can be destroyed at any point. Only PostgreSQL holds
durable hosted learner data. The packaged SQLite dictionaries are common
read-only language assets.

### What travels with a learner

The [first migration](../hosted/storage/migrations/001_journal.sql) uses
one typed PostgreSQL table for each of the [29 local record tables](../hosted/source/tables.ts).
Every primary key starts with the learner. An ordinal preserves source
row order, including relative receipt order, and existing identifiers
keep links to conversations, answers, exercises and snapshots intact.
Nested serialized values keep their original representation. The journal
body and practice state still have distinct revisions. Updating either can
rewrite a large value. Normalizing conversations, saved items, activity
payloads and reading bodies separately can follow measurements and parity
tests for each area. Splitting those now would also have changed the
meaning of the local snapshots during migration.

The hosted schema separately models identities, access generations,
revoked sessions, operator and synthetic flags, zone, import digest, requests
and replies, private JPEGs by kind and checksum, lookup decisions, lookup
receipts, the learner's word catalog and provisional URL previews.
Only an identical image within the same learner and kind shares bytes.
Schema installers and [projection checks](../hosted/storage/records.ts)
reject missing table mappings or changed columns. Add a migration,
update the mappings and extend the populated import fixture together.

The [importer](../hosted/import/run.ts) checks a sealed, stopped copy,
locks a disabled, empty destination, restores every classified row and
sidecar, and compares the result before committing. A matching retry
only verifies. Enablement ends the comparison window. Review the
[exclusion list](../hosted/IMPORT.md#what-the-inventory-covers) before a
switch. Automatic Wikimedia pictures are excluded. Learner screenshots
and previously imported notes remain. New extension and ChatGPT intake
are local only. No local stored format change is required.

## Ownership and delivery

1. The web process verifies a short-lived Clerk token and resolves an
   existing issuer and subject binding. It checks the session, access
   generation and browser view. There is no signup path that creates a
   journal. A transaction sets the learner locally, locks the account and
   verifies access. Row security is forced for all journal tables. Offline
   migration and import roles have separate privileges. Database roles are
   trusted service credentials. End users never get a database login.
2. PostgreSQL commits a request before web waits for the result or starts
   streaming. Request IDs, fields and attachments come from the caller.
   Account selection always comes from the binding. Only selected HTTP
   headers enter the queue. Wakeups use notifications with a two-second
   discovery scan to recover missed notifications.
3. One worker connection holds a session advisory lock per learner.
   Every write uses that same connection and rechecks the generation.
   One short transaction loads the initial rows. Local triggers track
   changes inside the rules' own transactions. A synchronous snapshot
   detaches changed records and deletions for ordered PostgreSQL commits.
   A failed commit invalidates the worker. Its replacement reopens the
   committed rows and outstanding requests. A disconnected former owner
   cannot acquire a new connection to publish an old result.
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
   state. Web checks the session at delivery, deletes collected replies
   and leaves abandoned ones for cleanup after five minutes. The action
   receipts last beyond delivery. The client retries with the same action
   ID. Repeated uploads use content IDs. A deliberate new lookup carries
   a fresh ID. Accepted URL previews use the exact reviewed snapshot.
   Abandoned previews expire after a day when the queue is clear.
6. Signing out revokes the session in PostgreSQL and closes the browser
   view across tabs. Requests already accepted still run for their owner.
   Disabling an account increments its generation, fences old workers and
   pauses work until re-enabled. Re-enable only after verifying ownership.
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

The early experiment measured whether the complete record could be loaded
and the many reads in background selection could stay local. A synthetic
journal had 5,006 attempts, 5,032 events, 1,005 saved items and 4,014
conversation turns. The first run serialized 9,338,698 bytes of rows.
A cold projection loaded in 49 ms. The median selection took 37.1 ms on
SQLite and 37.5 ms with PostgreSQL. A full demo curation pass took 217
and 212.5 ms. This was an isolated macOS development build of PostgreSQL
17.7 using anonymous shared memory for the sandbox.

The [repeat on stock PostgreSQL 17](https://github.com/swimj/chinese-study-app/actions/runs/51403229704/job/158827812832)
used Ubuntu, Node 24.24.0 and the same counts, with 9,338,646 serialized
bytes and a 91 ms cold load. Times below are medians in milliseconds
after one warmup, five samples per operation.

| Work | Local SQLite | Hosted PostgreSQL |
| --- | ---: | ---: |
| Open full state over loopback HTTP | 92.7 | 150.5 |
| Open Practice over HTTP | 20.3 | 27.2 |
| Keep a phrase over HTTP | 147.6 | 249.9 |
| Collect evidence and choose practice in process | 80.2 | 78.1 |
| Full offline curation pass including persistence | 436.2 | 445.8 |

Run `bash hosted/test/postgres.sh benchmark` as described in the
[runbook](../hosted/RUNBOOK.md). [HTTP timings](../hosted/test/benchmark-http.mjs)
include JSON, loopback, authentication and result delivery where applicable.
[Rule timings](../hosted/test/benchmark.ts) include serialization and changed
rows. Both use the seed dictionary and deterministic demo choices. No model
latency, remote network or pile of screenshots is included. Repeated attempts
exercise history size more than vocabulary diversity. This measures one
journal at a time and establishes no production latency guarantee.

### Capacity

This design targets several invited people. Count **all enabled initialized
journals**, including idle learners with background work. Each costs a
PostgreSQL connection and a memory database with all image bytes. JPEGs
load in batches of eight to bound transient transfer buffers. Budget extra
memory for indexes, language assets, concurrent state serialization and
model inputs. The worker pool of 32 needs a listener and discovery capacity.
Keep below 30 accounts per worker and check memory well before that.
Synchronous work can delay other learners. Full state and temporary reply
writes add network and database traffic. Measure cold start, peak worker
memory, database volume, request duration and queue delay against the
intended workload before increasing enrollment. On-demand image reads and
partitioning long histories are useful next steps if these dominate.

## When SQLite can be removed

Keep local SQLite available while the developer uses it. Retire local
writing only after the developer elects to switch, the stopped journal and
sidecars compare completely in the intended account, the exclusion list is
accepted and the hosted screens, due work and provider configuration have
been verified for everyday use. Preserve a readable source until migration
and any outstanding work are accounted for. One location should then own
new writes.

Removing SQLite from hosted execution also requires replacing the memory
query engine. Move each area to explicit input records and transactional
writes while keeping a single rule implementation. Prove ordering, retries,
isolation, day boundaries, curation and crash recovery with the same
scenarios, import comparisons and size tests before removing its mapping.
If the goal includes the SQLite library itself, replace the released
dictionary readers and any remaining offline import tools as well.
