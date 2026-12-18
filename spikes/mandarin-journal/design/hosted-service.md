# Hosting the Mandarin Journal on PostgreSQL

**Design for review.** Justin can use the [decisions](#owner-decisions) to authorize
the next steps. Implementers can take the [packets](#build-packets) in order.
The first proof is deliberately small. Two invited test accounts can each save
a screenshot with a note, close the browser, reopen the original and see the
result of a background task. Personal cutover waits for isolation, recovery
and a comparison against a private copy. History follows daily use and precedes
the invited beta.

Run one service on one Linux VPS with PostgreSQL 17, an HTTPS reverse proxy,
one Node web process and a shared worker process. Use one database, shared
tables and learner keys throughout. Put **all durable private bytes in
PostgreSQL**. Share only application resources and the verified read-only
language release. Two learners tapping the same word get independent evidence,
model requests, receipts and learned senses.

This follows the [gap audit](first-release-gaps.md) on what needs isolation.
Its private-store recommendation would simplify selective recovery but would
also distribute migrations and backup checks across stores. We accept a more
careful restore tool in exchange for one schema and one recovery point.
The [learning model](../MODEL.md#where-this-is-going) discusses a fresh start
for the old hosted product and a single production transition. Treat the
separate invite-only installation as a pilot. It carries over Justin's
**journal** without routing existing hosted users to a second implementation.
Replacing the old service for its users remains a separate release decision.

## From sign-in to a committed capture

### Bind the browser and the request

[server.ts](../server.ts) opens one activity connection, journal, catalog,
ledger and reader before `createServer`. [journalRequestOrigins](../tailnet-access.ts)
checks the request origin. Neither selects an account. Use a separate hosted
entry point with an explicit route list.

1. Use a dedicated Clerk instance in [restricted mode](https://clerk.com/docs/guides/secure/restricting-access).
   An operator invites the person, verifies the resulting account and binds
   the unique pair (issuer, subject) to one internal learner UUID. Require
   that binding and enabled status even after successful sign-in. No email
   matching, automatic enrollment or default learner. The old
   [middleware](../../../server/authentication.ts) permits absent `azp` and
   an optional allowlist, and [resolveOrBootstrapExternalLearner](../../../server/db/identity.ts)
   can create a learner. Reuse the verification pattern only.
2. Serve a public sign-in shell with no learner state. Verify a fresh Clerk
   [session token](https://clerk.com/docs/guides/sessions/session-tokens)
   on **each** bootstrap, API, stream and image request using
   [authenticateRequest](https://clerk.com/docs/reference/backend/authenticate-request).
   Require the configured issuer, valid signature and times, exact browser
   authorized party (`azp` required), subject and session ID. Reject other token
   types. Check the exact HTTPS origin on mutations, require a custom header,
   disallow cross-origin API access and keep GETs side-effect free.
3. Keep control tables separate from journal data. Store learners (enabled,
   maintenance, synthetic/provider policy, access generation, data generation),
   bindings, revoked sessions and active browser sessions. On explicit sign-in
   check the Clerk session is active online. Bind a random, secure, HttpOnly,
   SameSite browser cookie to one active (subject, session ID, learner, random
   view nonce) in PostgreSQL. Return that nonce and the generations to the
   blank shell. Reload can resume a matching session. To replace it, consume
   a single-use sign-in challenge tied to the browser, its prior generation
   and this completed Clerk flow. Reject delayed exchanges and revoked session
   IDs even on bootstrap. Never refresh a stale view's nonce to retry its work.
4. Require cookie, verified token, active binding and expected view nonce and
   generations to agree. Carry the latter in headers, including on authenticated
   image fetches. A stale tab borrowing B's cookies cannot submit A's draft.
   Derive an immutable request scope from the server record.
   Return 401 for missing authentication, 403 for denied access, 409 for a
   stale view and the same 404 for absent and foreign objects. Reject supplied
   ownership fields. Resource IDs, parent links, tool arguments and request
   IDs are untrusted references.
5. Validate the JPEG and note, then in one short transaction lock the learner
   control row and session in that order, recheck the scope, insert bytes,
   encounter, saved piece, receipt and queued interpretation. Return the
   committed IDs. A failed save leaves none of them. A later read can already
   show the original while the interpretation is pending.

Serialize session changes against the same locks. Sign-out first invalidates
the local session and records a revoked Clerk session ID, then ends the Clerk
session. Switch through sign-out before entering B. If local revocation cannot
be confirmed, blank the page and block switching until reconciled. Disablement
or rebinding advances the access generation, invalidates all affected sessions
and fences jobs. Lock multiple learners in UUID order. Check current status on
every transaction and before authorizing a response or stream chunk. Stop
streams on revocation without holding transactions open across network I/O.
Bytes authorized earlier may still arrive. External Clerk revocation alone
can lag until token expiry or online recheck. Use the local disable operation for immediate exclusion.

**Race rule.** If revocation commits first, the save fails. If the save
commits first, A owns it even if the browser never receives the reply.
A committed background task belongs to A independently of the browser
session. Disablement also stops background work. See decision 1.

### Prevent local disclosure

[public/index.html](../public/index.html) reads storage during startup,
[readUi and persist](../public/app.js) and [annotations](../public/annotations.js)
use session storage, [queuePosition](../public/reading.js) delays writes and
[the dev-note queue](../public/dev-notes-queue.js) uses IndexedDB.

Use a fresh origin. Bootstrap before rendering, restoring routes or starting
timers. Keep private drafts, pending requests and previews in memory only
(decision 2). Never read legacy keys or start the developer outbox. Put
opaque server-generated IDs only in links. Keep private responses and HTML
`private, no-store`, disable proxy caching, use no-referrer and fetch image
blobs through the same client as JSON. Revoke object URLs on teardown.

On sign-out, account change or rejected scope, mask synchronously, broadcast
invalidation, abort requests and streams, cancel queued writes and clear DOM,
forms, URLs, revisions and in-memory state. Every callback checks the original
view nonce and a local render generation before writing or displaying anything.
A rejected scope forces a new blank shell without replaying pending actions.
Scrub on pagehide, mask when hidden and require revalidation on pageshow,
focus and visibility return, including Back from the browser cache. A missed
broadcast must be safe. A failed recheck stays blank. No client can retract
bytes already seen or guarantee erasure from a compromised device.

### Enforce ownership twice

Use typed, parameterized repositories requiring a verified request scope or
a worker scope. Limit unclaimed work to queue operations. On one checked-out
connection begin a transaction, set
`set_config('journal.learner_id', $1, true)`, verify control state through
a narrowly granted function and run queries with explicit learner predicates.
Commit or roll back before returning the connection. Destroy it on uncertain
cleanup. No pool-level queries inside a transaction or session-wide tenant
setting. Use a consistent repeatable-read snapshot for composed reads.
Recheck authorization in a fresh transaction after slow work.

Enable and force [row-level security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)
on every learner data table. Use the same condition for visibility (`USING`) and
inserts/updates (`WITH CHECK`), comparing `learner_id` to
`nullif(current_setting('journal.learner_id', true), '')::uuid`.
Missing [transaction-local context](https://www.postgresql.org/docs/17/functions-admin.html)
matches nothing. Require a scope in application code even when SQL would
return no rows. Test new tables and any view or partition access paths
against a schema inventory using the deployed roles.

Web and worker logins have limited DML, no DDL, TRUNCATE, ownership, privileged
memberships, superuser or BYPASSRLS. Separate non-login schema owner, offline
migrator, physical backup and restore credentials. Owners can change policies,
superusers and BYPASSRLS bypass them, and integrity checks can reveal existence.
Scope unique constraints and foreign keys too. RLS catches omitted filters.
A compromised process able to set arbitrary context is inside the trust
boundary. Keep the control schema inaccessible to direct runtime SQL. For
identity checks, session transitions and worker enumeration grant only specific
functions with fixed safe search paths, minimal definer rights, qualified
names, no public execute and no caller-supplied SQL.

### Keep other entrances closed

[server.ts](../server.ts) includes operator activity, dictionary reporting,
extension import, developer notes and the [loopback MCP receiver](../tutor-mcp.ts).
Omit these handlers, static tools, development switches and any general action
dispatcher from the public build. Allow individual operations as each passes
isolation tests. Drop unknown routes at proxy and app. Use an SSH-only CLI
with audited, explicitly learner-scoped access for diagnostics. Expose only
a content-free health result publicly. During cutover stop local intake too.
A future ChatGPT integration would need separate revocable credentials bound
to one learner and one operation.

## What travels with a learner

Use a versioned migration manifest classifying every table as control,
learner data or rebuildable operational state. For mixed records classify
columns too. Job intents, versions, fingerprints, terminal dispositions and
effect receipts are learner data. Lease fields are transient.

The following are proposed relations. Every private primary key, unique key,
foreign key and lookup index starts with `learner_id`. For example, a turn references
`threads(learner_id, thread_id)` and has unique
`(learner_id, thread_id, position)`. Give public objects random opaque IDs,
separate from request IDs, hashes, spellings and imported local IDs. Use
typed columns for identity, links, state, time, order and query predicates.
Keep versioned JSONB for bounded values read together, such as one card's
content, one judgment's evidence snapshot or one provider result.

| Source at [d555d240](https://github.com/swimj/chinese-study-app/commit/d555d240a66ecdff35bc0971118439950d64324c) | Hosted records and constraints |
| --- | --- |
| [State, Board, Item and Thread](../journal.ts), [media model](../media/model.ts) | Split the journal body into settings, saved pieces, board group and piece visibility, word intakes, learner activity, media references, decisions and work. Preserve legacy learning notes separately. Store Talk threads, ordered turns, active thread, reflections and takeaways. Keep Tutor messages separate from Talk. Link replies, source excerpts, attachments and annotations by ID. |
| [ReadingState](../reading.ts), [createImportReviewer](../import-validation.ts) | Documents and ordered immutable blocks, progress per document including sitting start, bookmarks and finishes, annotations, annotation threads and replies. Pin built-in document versions. Scope pending URL previews by owner and session with expiry and consume once against the exact reviewed snapshot. |
| [openJournal and perform](../journal.ts) | Unique action receipt per request ID with operation, canonical input fingerprint including byte digest, and stable result references. Reading import links and pending or confirmed Tutor deliveries reference the receipt. Identical replay returns the original outcome under current authorization. Different input conflicts. |
| [initializePractice and invalidatePractice](../practice-storage.ts), [Practice and Attempt](../journal.ts), [initializeTeaching](../teaching-events.ts) | One current session pointer and practice revision per learner. Store sessions with mode, cursor, result and wrap state, ordered card instances and pending queue, pending answers and feedback, retry obligations, preferences, time entries and notice. Separate ordered attempts unique by submission, frozen card and answer, flags, feedback, presentations and teaching receipts. Assignment, display and learning evidence have distinct identities. |
| [createRecordTables](../record.ts), [lookup reviews](../lookup-admission.ts) | Events with stable IDs and learner-local sequence, event-target links, append-only judgments by event and source, targets unique by exact form, admission and withdrawal evidence, record metadata. Lookup admissions can point directly to lookup evidence without inventing an answer event. Derive target state from evidence. |
| [readerLedger](../reader-ledger.ts), [readCatalog](../reader-catalog.ts), [readingEvidence](../lookup-encounters.ts) | Immutable lookup decisions, source anchors and offsets, input, answer, evidence, previous decision and first wrong flag. Store learned words, forms, senses, revisions and growth receipts per decision and feedback version. Resolve base IDs against recorded release and transitions. Keep unknown, split and retired senses explicit. Never merge learners' extensions into the release. |
| [initializeHistory](../curation-history.ts), [initializeCuration](../curation-worker.ts) | Append passes with exact inputs and evidence IDs, opportunities with unique member keys, revisions, predecessor edges, decisions, members and teaching links. Separate replaceable preparations keyed by decision with source fingerprint, status and card. Record servings by session, card and position. |
| [createActivity](../activity.ts), [reader comparisons](../reader-comparison-activity.ts), [recall shadows](../recall-shadow-activity.ts) | Private action spans, parent and dependency edges, job links, comparison and shadow rows. Restrict access and retention under decision 4. Keep durable domain provenance independent of expiring diagnostics. |

Use UTC instants and preserve the learner's IANA zone. [day.ts](../day.ts)
falls back to the machine zone. Require a confirmed zone before hosted
day-sensitive work. Preserve both event time and recorded order. Keep unknown
historical times unknown.

### Originals and History

Store attachments as immutable `bytea` rows with media type, length and
SHA-256, plus owner-checked references. [saveJpeg](../attachments.ts) limits
JPEGs to 1 MiB and uses the digest as filename. Keep that validation, add
pixel bounds and use an opaque URL ID. [uploadDraft](../public/capture.js)
uploads before sending. For this small limit send both together. Any later
preview needing durable upload gets a private expiring row, claimed in the
save transaction. Collect only expired, unreferenced rows. WAL volume and
restore time are the cost. Measure them before considering external storage.
External [media](../media/model.ts) retains URLs, attribution and decisions.
Third-party availability and unsent drafts fall outside recovery.

Use an encounter ID for the original source occurrence. Link it to immutable
source versions (piece, message, block span, screenshot or card), and link
actions to encounters many-to-many. Store typed evidence links from each
interpretation to its supporting events, lookup decisions and prior judgments.
Append corrections with predecessor IDs, author, time and reason. Index both
directions and order the timeline by occurrence time then stable sequence.
Use actual join tables with composite foreign keys for each endpoint type.
A saved screenshot can lead to a Talk question, a correction citing that turn,
a revised judgment, a curation revision, a served card, teaching and an
attempt. Keep each edge, including the exact revision used by the card.
A later correction can find dependent work without rewriting the attempt.
Board visibility changes never cascade through the chain. Preserve tombstones
and surviving evidence for removed sources per the [learning model](../MODEL.md).
Mark unresolved historical links explicitly. Matching a spelling alone is
insufficient evidence of a link.

## Moving the storage boundary

At the cited revision, running `git grep -lE 'DatabaseSync|node:sqlite' -- '*.ts'`
in the journal finds 73 files, **including tests, reports and read-only
language access**. That is a coupling indicator, not a count of production
repositories. [transaction](../practice-storage.ts) takes synchronous
callbacks. [openJournal](../journal.ts) combines lazy SQL reads, mutation,
receipts, card selection and worker startup. Simply making the outer callback
async could commit before its writes finish.

**First deployable cut.** Build the dedicated entry point, sign-in shell,
capture form and detail view, a small async PostgreSQL repository and one
worker handler. Migrate only control, settings, original and attachment,
saved piece, encounter/action, receipt, job, interpretation and minimal trace
records. The worker reads back the actual JPEG and text, passes them through
the stub model boundary and publishes one attributed result. No startup of
the local journal, no full-state endpoint and no general practice port.
Include a small synthetic source-to-row fixture with each new slice.

**Then move one workflow at a time.** Expose typed async operations such as
`loadPracticeInputs(scope, now)`, `commitAnswer(scope, expected, changes)`
and `claimPreparation(scope, decision)`. Only storage modules know SQL,
file formats and transaction handles. Use a pooled PostgreSQL driver with
awaited transaction callbacks and explicit rollback. Reuse validation,
domain calculations and rendering where they are independent of storage.

- Replace lazy database callbacks with a bounded snapshot per operation.
  For example, [practiceInputs and deal](../journal.ts) consult admissions,
  target states, skips, reminders, lookup outcomes and the prepared pool.
  Load those inputs together, pass ordinary values to selection, then claim
  the chosen ready card and advance the session in one conditional write.
  Avoid loading all conversations or attempts on each poll.
- Serialize short domain writes on the learner control row for the pilot.
  Maintain journal, practice and evidence revisions. Compare the revisions
  read by the operation and its specific source IDs before applying changes.
  A new admission can invalidate practice without a deck change. Record the
  answer, evidence, follow-up, receipt and revision together. Recheck receipts
  before reporting stale input. Lost races reload or return conflict.
  Do network work strictly between transactions.
- Keep the local SQLite app usable until cutover. Extract pure transitions
  when moving a path, with the existing local reader supplying equivalent
  inputs for comparison on fixtures. Test the same cases against PostgreSQL.
  Practice changes land in the shared rules and cases. Track unmoved reads
  and effects by operation, forbid new direct SQLite dependencies in hosted
  modules and rerun comparisons whenever local persistence changes. No dual
  writes, SQL emulation or perpetual adapter. Retire the conversion path
  after cutover. Keep the immutable language databases read-only.

## Shared workers and model calls

[worker and feedback recovery](../journal.ts) use local scheduling and grader
claims. [curationWorker](../curation-worker.ts) has a singleton worker row and
process-local ownership. [startReaderGrowth](../reader-growth-queue.ts)
replays ledger decisions against catalog receipts. Replace those scheduling
mechanisms with one durable jobs table.

1. **Enqueue with the cause.** Store learner, job ID, kind, source ID and
   version, expected input fingerprint, generations, originating action,
   status, available time, attempts, lease token and expiry. Unique effect
   key per learner, kind, source and semantic version. Retrying or renewing
   does not create a new effect. Use a new version for a new flag or revision.
2. **Claim briefly.** A worker-only control function lists enabled, unpaused
   learner IDs and generations, never content. Rotate through that small list
   with bounded concurrency. In a scoped transaction lock control first, then
   claim one due queued or expired running row in due order with
   [FOR UPDATE SKIP LOCKED](https://www.postgresql.org/docs/17/sql-select.html).
   Assign a fresh random token and database-clock deadline. Commit before
   dispatch. Renew only a current unexpired claim. Serialize catalog growth
   in decision order and allow one curation pass per learner using a leased
   lane row per kind. Reclaim both lane and job together.
3. **Prepare and dispatch.** Check enablement, generation, claim, source
   validity and provider policy before each call or tool use. Assemble one
   learner's snapshot and re-resolve every referenced byte and record.
   [context](../journal.ts), [guideCapture](../capture-guide.ts),
   [agentFor](../tutor.ts) and [lookupReader](../curation-pool.ts) illustrate
   the history, file, agent and cache boundaries. Share immutable configuration
   only. Keep tools, prompts, conversation state, catalog overlays, caches and
   traces scoped to this operation. Use the same gateway for foreground,
   reader, shadow, media and background calls. Never coalesce across accounts.
4. **Publish once.** In a new scoped transaction lock in the same order,
   recheck lease token, expiry, generations, pending status and current source
   fingerprint, including flags and withdrawals. For foreground requests
   recheck the browser session too. Insert the unique effect receipt, results,
   evidence, any successor jobs and completion atomically. Stale owners cannot
   update even the replacement claim. Superseded inputs require a fresh plan.
   Recheck a preparation again when serving it. A crash after a provider
   response can repeat a call and its cost. The once-per-key guarantee covers
   committed database effects within one database history. Bound retries
   with backoff, then mark failed and expose the unfinished operation for
   explicit retry under the same key.
5. **Stop safely.** A service pause blocks new claims and dispatches.
   On shutdown stop polling, cancel timers, drain for a bounded interval,
   abort remaining calls and let leases expire before retry. For hard stop
   block provider egress, advance a dispatch generation and reject old
   publications. Disablement fences that learner at the database boundary. Signal active
   calls to abort, discard late output and hold pending work for revalidation
   on explicit resume. Under lock, assign current generations and clear
   claims only for valid intents with no effect receipt, keeping the same
   effect key. Mark obsolete versions superseded. A call already authorized
   may escape cancellation. Ordinary sign-out drops interactive results
   and streams but permits an already
   committed learner job to finish. A restart scans durable pending work and
   receipts, never old PIDs.

## Deployment and recovery

### Reproducible installation

Build a dedicated allowlisted context from a clean checkout. The
[Fly image](../../../deploy/fly/Dockerfile) uses Node 22 and the root
[ignore file](../../../.dockerignore) excludes spikes. Pin an exact supported
Node 24 patch at least 24.13 and base image digest, install from the journal
[package](../package.json) and lockfile with `npm ci`, and include the
transitive root modules used by [recall](../recall-typo.ts) and
[the dictionary](../reader-dictionary.ts), static resources, reader samples
used by [createLookupService](../reader-lookup-service.ts) and required PDF
assets from [server.ts](../server.ts) as those paths land. Exclude checkout
data, local profiles, credentials, developer tools and arbitrary caches.

Fetch and verify the [v1 release](../language-assets/README.md#fetch-and-verify-a-release)
including the registry, manifests, ID and transition maps and notices. Pin
the expected digest outside the bundle. Require [openLanguageRelease](../reader-language-release.ts)
to open that exact lex set and word catalog read-only on both processes.
Fail readiness on mismatch, missing schema migrations, missing secrets or
unsupported configuration. No seed fallback. Keep an off-machine release
record keyed by deployment and database migration version with Git SHA,
image and dependency digests, migration checksums, PostgreSQL major and
packages, proxy and systemd configuration, release identity and archived
artifacts. Record activation in the database for point-in-time matching.

Use Caddy for TLS and redirect HTTP. Expose only HTTPS, certificate setup
and restricted SSH. Bind Node and PostgreSQL privately. Run as separate
unprivileged users under systemd. Limit bodies and timeouts, validate trusted
proxy headers, restrict outbound destinations and prevent URL imports from
reaching internal services through redirects or DNS changes. Keep Clerk
secret, database credentials, model keys and backup credentials in separate
service-readable secrets outside image and logs. Only Clerk's publishable
configuration goes to the client. Synthetic accounts always resolve to
deterministic stubs. Start without model keys and block provider egress in
the synthetic environment. Require explicit enablement for real learners.

### Back up and notice failures

Use [pgBackRest](https://pgbackrest.org/user-guide.html) to an encrypted
repository on an independently administered second machine. Weekly full,
daily differential, continuous [WAL archiving](https://www.postgresql.org/docs/17/continuous-archiving.html)
with a one-minute archive timeout for quiet periods. Confirm success only on
durable off-host delivery. Keep a recoverable base plus uninterrupted WAL
and timeline history covering decision 3's window. Use
[time-based retention](https://pgbackrest.org/configuration.html) and test
the oldest promised point. Protect repository snapshots against deletion by
VPS credentials. Escrow decryption keys, configuration and recovery access
separately. Keep a restricted, append-only off-host operator log of binding,
disablement, erasure and provider permission changes. If its currency is
uncertain, keep affected accounts closed until reconciled. WAL does not
preserve host config. Encrypt temporary exports,
restrict access and remove them after verification.

Monitor from outside the VPS. Write a periodic synthetic heartbeat and track
its archived WAL position, queue of unarchived bytes, last successful backup
and verification, disk and WAL headroom, restore drill age and TLS expiry.
Alert on missing heartbeat or archive lag over five minutes, backup age over
26 hours, low space, failed checks or a missing release. Also watch authenticated
synthetic save/reopen and worker latency, oldest ready job, lease expiries,
discarded completions, stuck pending answers, ownership violations and error
rates. Use counts and opaque correlation IDs, no content, tokens, URLs or
model inputs. On archive failure investigate before pruning anything, pause
writes before space or loss limits are breached and verify catch-up. Store
drill dates, targets, actual loss window, elapsed recovery, checks and
operator sign-off off-machine.

### Full restore

1. Isolate the failed service and fence the old writer. Stop ingress, jobs,
   provider egress and scheduled maintenance. Preserve current disks, logs
   and surviving WAL. Choose the latest verified point or a UTC target on
   the right timeline before damage. Record expected lost work.
2. On a clean isolated host restore matching PostgreSQL, config and keys,
   an eligible physical backup and WAL through the target. Prevent the drill
   from writing into the live archive. Verify recovery reached the requested
   point using replay position and known before/after markers. Stop on gaps.
   Match the database release record to the archived app, migrations and
   language assets.
3. Invalidate restored sessions and claims. Start denied by default. Reconcile
   bindings, disablements, deletions and provider permissions against current
   Clerk and independent operator records of access changes. Require positive
   reconfirmation where uncertain. Require new Clerk sessions issued after
   recovery. Apply current erasure records and retention limits before
   serving data. Rotate compromised secrets. Check constraints,
   receipts, byte hashes, links, lookup flags, practice and pending effects.
   Exercise synthetic sign-in, negative isolation and worker replay with stubs.
4. For real recovery, establish a new backup and verified archive stream,
   confirm only one writer, reopen HTTPS, then resume reviewed pending jobs.
   In either restore, hold uncertain external effects for operator review.
   A provider may have handled a call whose receipt was lost after the target.
   For a drill destroy the isolated copy after recording results. Rehearse
   both restores before personal use, after material schema or recovery
   changes and quarterly.

### Restore learner A without rewinding B

The target is **A's entire journal at T**. This deliberately discards A's later
journal changes subject to decision 5. The live cluster remains authoritative
for access and everyone else's work.

1. Restore to T in an isolated cluster as above, with no network dispatch.
   Check the historical UUID against the current binding and operator audit.
   Never resurrect a deleted account. Migrate the isolated copy forward to
   the live schema and validate release references. Abort on ambiguity.
2. From one consistent snapshot export only A's data using the versioned
   table manifest, with IDs, parent links, counters, bytes, pending intents,
   completion receipts and retained traces. Verify row counts and hashes.
   Exclude access, sessions, leases, control audit and shared assets. Apply
   the current retention cutoff and any later erasures from the independent
   operator audit. Reject unclassified tables, foreign owners and unresolved
   required edges, including those broken by erasure. Stage privately.
3. Put A in maintenance under the control lock using a unique operation ID.
   Advance A's data generation, invalidate A's sessions and stop A's claims. Drain or fence outstanding
   requests. Preserve an encrypted rollback export of current A. Compare it
   with T and authorize the loss. Leave B writable.
4. In one transaction under A's control lock recheck identity, generation
   and maintenance operation ID. Use a dedicated restore role subject to RLS.
   Treat it as privileged because the operator selects the learner context.
   Delete only A's domain rows child first, insert validated A rows parent
   first, checking deferred constraints before commit. Carry forward current
   controls untouched. Rebuild A's counters, invalidate caches and previews,
   clear transient leases and derive held jobs from outstanding intents minus
   completed effects under the new generation. Never truncate, reset global
   sequences, restore the control schema or point production at the clone.
5. Validate A against T and check B's newer sentinel and concurrent writes,
   current access and cross-account denials. Failure rolls back or, after
   commit, repeat under a fresh fence with the rollback export. Keep A closed
   until verified. Clear only this operation's maintenance flag conditional
   on its generation and ID, require fresh authentication and
   respect any current disablement. Release valid jobs only after review.
   Record operator, target, counts and checks without journal content.

## Isolation and recovery test plan

Run against the packaged HTTPS service, two restricted synthetic Clerk
accounts, real PostgreSQL runtime roles and deterministic model doubles.
Use barriers around authorization, dispatch and commit to force both race
orders. Inspect browser output, server rows, stub inputs and effects through
independent assertions. Keep the suite as a gate on each added surface.
Start with capture and a real narrow lookup path. Exercise future record
types through storage fixtures until their routes ship, then repeat end to end.

| Exercise | Required evidence |
| --- | --- |
| Gate and pool reuse | Anonymous, uninvited, wrong issuer or origin, revoked and disabled sessions fail. Unknown, MCP, extension, developer, operator and static traversal paths reveal nothing. Alternate A/B on a one-connection pool through success, rollback and cancellation. Missing scope fails closed, omitted filters see only the bound learner, and cross-owner inserts, updates and references fail. |
| Concurrent saves | Submit the same word and request ID simultaneously with different notes and JPEG markers. Each reopens only its own original after restart. Repeat with identical bytes and verify two independent rows and jobs. Replay after a lost response gives one effect per learner. Change the body under the same ID and expect conflict. |
| Swap links and bytes | Exchange capture and image URLs, parent IDs, previews, threads, readings, attempt links, display receipts, lookup and flag IDs. Try reads, writes, nested references and model tool calls. Expect no foreign metadata, content, existence signal or mutation. Inspect response and proxy caches. |
| Reader and model | Look up the same spelling in distinct contexts, recheck and flag only A. Compare histories, learned senses, evidence, growth receipts, curation inputs and traces. Capture every stub prompt, tool read and byte digest. Require the right marker and absence of the other, including after pool reuse. Verify zero external model traffic. |
| One browser | Seed old storage keys and outbox, leave A's text, annotation and screenshot drafts open in two tabs. Switch to B, race delayed sign-in and bootstrap responses, use Back, restore a suspended tab, reload, lose broadcast and try delayed position writes. Check DOM before hydration, storage, network and object URLs. No A content flashes or sends as B. A stale nonce fails even with B's credentials. |
| Late results | Hold a save before commit, sign out or disable A, release it and assert no effect. Reverse the race and check only A has one receipt. Delay a stream, background call and preparation. Sign-out hides replies while A's committed job can finish. Disable then re-enable before release and verify old generations cannot publish. Change a flag or source while paused and reject the obsolete plan. |
| Restart and stop | Kill a worker after claim, after stub reply and just after commit. Race two workers over lease expiry including a late first owner. Check one interpretation, growth receipt, teaching effect or serving per logical key, no stranded work, no duplicate successors. Verify pause, drain and hard stop. |
| Recovery | Archive T with linked images, flags, senses and pending jobs. Complete a stub call after T, add newer work for both, change access and disable A. Rebuild offline through T. Verify no automatic replay of the call. Wrong assets, missing WAL and broken links must fail closed. Separately restore A while B writes. Compare B's rows and bytes plus acknowledged writes, verify current bindings and disablement, reject old A tabs and claims, and inject a mid-replacement failure. Verify a fresh backup after recovery. |

## Carrying over the personal journal

Build a one-shot, offline converter from the journal's own SQLite schema and
sidecars alongside each destination schema change. [hosted-export.cjs](../hosted-export.cjs)
and [importHosted](../hosted-import.ts) transfer old hosted vocabulary and
schedules. Neither is an input to this process.

### Produce and load a consistent set

1. For private rehearsal the operator supplies a stopped, consistent copy.
   Follow the [runbook](../RUNBOOK.md#select-install-or-roll-back-a-language-release).
   Stop browser writes, local intake, CLI writers and workers together.
   [snapshot and copyDatabase](../storage.ts) cover SQLite alone. Include
   the standalone database with committed WAL applied, or a matching raw
   database, WAL and SHM set for recovery on a disposable duplicate. Include
   [attachments](../attachments.ts), [lookup decisions and wrong flags](../reader-ledger.ts),
   [learned catalog and receipts](../reader-catalog.ts) and any
   [developer notes](../dev-notes.ts) with screenshots. Inventory
   `.attachments/`, `.lookups/`, `.catalog.json`, any previous `.bak` and
   `.dev-notes/` beside the database. Record absent versus empty, hash every
   file and record source revision, zone and release digest. Seal and encrypt
   the set. Keep the previous catalog for recovery only.
2. Accept only an explicit private copy directory and manifest. Refuse live
   paths, symlinks, unknown schemas or unaccounted files. Open the normalized
   copy read-only, check SQLite integrity and foreign keys and validate all
   sidecar schemas, hashes and references. Never start the server or workers.
   [readJournal](../journal.ts) constructs a public view and filters practice.
   Read raw records as well so hidden material and pending work survive.
3. Bind a run to the operator-confirmed destination UUID, source manifest
   digest, converter version, target migrations and language release. Require
   an empty, maintenance-locked destination. Stage privately, map local IDs
   by owner, type and source ID to stable destination IDs and rewrite every
   reference, including embedded card and evidence references. Preserve
   historical receipt fingerprints with their format version. Import no
   identity, credentials, PIDs, active leases or browser state. Map outstanding
   obligations to held work, respecting completed deliveries and growth.
4. Load in dependency order using the selective restore inventory. Validate
   before one atomic publication with an import receipt. Rerunning an identical
   completed run verifies its report without writing. A different run against
   populated data must fail. Rehearse twice in independent empty databases,
   including an interrupted run, with model egress disabled. Keep private
   diffs private and report only counts and categories.

### Compare behavior before allowing writes

Produce independent source and destination projections keyed through the ID
map. Compare counts, canonical values, byte digests and both directions of
each link. Sort unordered sets and ignore physical row order, generated IDs,
cache values and obsolete lease details. Preserve meaningful sequence,
including turns, event precedence, attempts and pending deck order. Use the
same fixed instants, learner zone, build rules, release and deterministic
choices. Check the following through storage and representative product flows
on disposable copies.

- Reopen original notes, screenshots, external moments, URLs and saved
  pieces. Follow links through Talk and Tutor turns, reflections, takeaways,
  annotations and reading blocks. Compare positions, finishes, visibility,
  media decisions and settings.
- Compare exact submissions, feedback, flags, attempts, presentations,
  teaching, targets, grants, withdrawals, corrections, events, judgments and
  their provenance. Check repeated receipt and pending delivery behavior.
- Resume the same session, current card, pending answer, queued retries,
  follow-ups and time totals. Compare [targetStates](../priority.ts),
  [practiceInputs and deal](../journal.ts) and [collectCuration](../curation-pool.ts)
  equivalents at a day boundary and at capture time. Compare allowed and
  excluded candidates with reasons, due state, reminders, read checks, prior
  decisions, usable preparations and next eligible choices. Permit ties
  within equivalent choices. No fresh model ranking is required.
- Compare every lookup occurrence, source count, decision chain, wrong flag,
  accepted sense, learned extension, historical resolution, growth receipt
  and admission. Test one subsequent lookup and answer on disposable clones.

Block cutover on any unexplained difference, omitted required original,
broken required link, duplicate effect or owner mismatch. List source gaps
and intentional exclusions separately. Never fabricate missing evidence.

### One writer

After rehearsals, freeze the converter and source format briefly. Stop local
writers and intake, preserve the final stopped set off-machine, then repeat
the exact import and comparisons for the verified personal binding. Check
the final delta from rehearsal. Take and verify a hosted backup including
the load. With writes and workers held, check sign-in, original links, images
and practice resume through a read-only acceptance session restricted to
the confirmed owner. Before acceptance, failure can discard the closed
destination and reopen the preserved source. On acceptance record the boundary,
keep SQLite offline, open hosted writes and release validated jobs. After
the first hosted write recover or repair PostgreSQL. Switching back would
lose new work. Retain the source encrypted and read-only. No sync, compatibility
service or continuing migration lane.

## Owner decisions

These are proposals for approval, independent of the settled hosting direction.
Packet numbers identify the first dependency.

1. **Does sign-out stop already saved work?** Cancel all outstanding jobs or
   allow committed work to finish. Recommend letting saved work finish for the same
   enabled learner. Cancel session-bound interactions and use disablement
   to halt both. Blocks packet 1's race contract.
2. **Should drafts survive reload?** Choose memory only or authenticated
   private server drafts with expiry. Recommend memory only initially.
   Reload loses unsent text and images, and the browser retains no durable
   private draft for the next account. Blocks packet 1's client behavior.
3. **What loss window and recovery cost are acceptable?** Choose nightly
   recovery only as a service target with best-effort WAL, or target at most
   five minutes of lost writes, four hours to restore and 30 days of
   point-in-time coverage. Recommend the latter, subject to measured drills
   and off-machine storage cost. Archive outages can exceed these targets.
   Blocks packet 3's alerts and acceptance thresholds.
4. **Which diagnostics travel and how long do they stay?** Import full private
   traces and developer notes, or keep historical diagnostics in the sealed
   source. Recommend the latter, with 14 days of minimal scoped operational
   spans in service, no raw prompt logging and no hosted dev notes or their
   screenshots. Backups age out separately. Keep learning evidence, curation
   history and learner screenshots regardless. Blocks trace expansion in
   packet 2 and final import exclusions.
5. **What may a selective restore discard?** Replace A as of T after explicit
   review of newer losses, or stop at an offline export for manual salvage.
   Recommend replacement only with recorded authorization and rollback copy.
   No automatic merge. Blocks packet 4's production restore procedure.
6. **Is local ChatGPT intake needed on day one?** Pause it at cutover or
   require a separately scoped authenticated replacement first. Recommend
   pausing and retaining earlier external notes. Blocks packet 11 if a
   replacement is essential.
7. **Which real model calls may leave the VPS?** Keep stubs, enable only
   approved providers and input types, or enable every existing integration.
   Recommend an explicit provider and task allowlist for the personal account
   with shadow calls off. Confirm disclosure and permission before beta.
   Blocks real dispatch in packet 11.
8. **May a model receive screenshots?** Choose storage only, an explicit
   per-image action or automatic analysis. Recommend sending only the image
   the learner explicitly asks the tutor to interpret. Blocks enabling real
   image interpretation in packet 11. Saving an original works either way.

## Build packets

Each row targets one review PR. M covers one workflow and L an integrated
slice with its storage and tests. Dependencies are minimum prerequisites. Run earlier
gates again on each extension. The converter grows with the tables, while
personal data stays out until the private rehearsal. Packet 1 serves work
item 1, packets 2–4 serve item 2 and packets 5–11 serve item 3.

| # | Work and size | Needs | What the PR proves |
| --- | --- | --- | --- |
| 1 | **Packaged two-account slice** · L | Decisions 1–2 | Clean build boots with pinned assets over HTTPS. Two invited users can each save and reopen a note and JPEG, with one durable stub interpretation. Only this narrow UI and API ship. |
| 2 | **Isolation harness and narrow reader path** · M | 1, decision 4 | Add one saved-text lookup, flag and stub growth operation. Exercise the browser, pool, colliding requests, model, late result and restart rows of the test plan. |
| 3 | **Backup, monitoring and full recovery** · M | 2, decision 3 | Rebuild a blank host to T from independently retained artifacts, observe failure alarms and measure recovery. |
| 4 | **Selective recovery** · M | 3, decision 5 | Replace A under a fence while B writes. Prove rollback, unchanged current access and no stale effects. Require every future migration to extend this drill. |
| 5 | **Import foundation and originals** · M | 4 | Validate stopped fixture sets, map IDs and load originals, board, settings, media and receipts twice with identical projections. |
| 6 | **Conversation and capture paths** · L | 5 | Port Tutor, Talk, intake and delivery using scoped context. Reopen imported conversations, source links and confirmations without repeating effects. |
| 7 | **Reading and dictionary** · L | 5–6 | Resume documents, previews and annotations. Reconstruct full lookup evidence, private senses and ordered growth from sidecars. |
| 8 | **Learning record and selection inputs** · L | 6–7 | Port events, judgments, admissions, targets and teaching. Match eligibility, exclusions and due inputs at fixed times. |
| 9 | **Practice session and attempts** · L | 8 | Resume deck, pending answer and obligations. Commit answer, effects and receipt atomically under conflict and restart. |
| 10 | **Curation and remaining workers** · L | 9 | Port comparison history, prepared pool and serving. Move feedback and media jobs with their owning workflows in packets 5–9. Match candidate evidence and reject stale plans. Check every job and route against the inventory. |
| 11 | **Personal rehearsal and cutover runbook** · M | 10, decisions 4, 6–8 | Repeat private comparison, isolation and both restore drills on the complete schema. Document the go/no-go evidence. Run the cutover separately after explicit authorization, then observe daily hosted use. |
| 12 | **Chronological History** · L | Personal deployment | Follow original → actions → interpretations → evidence → dependent practice. Retire the Scrapbook surface while preserving its material. Repeat isolation and recovery before inviting two or three beta learners. |

The design establishes no production readiness by itself. Stub runs can prove
ownership and restart behavior. Real model quality, operating costs and actual
recovery times require separate evidence.
