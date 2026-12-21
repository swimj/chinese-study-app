# Hosting the Mandarin Journal on PostgreSQL

Use this plan to move Justin's existing journal to a multi-user service.
**The first milestone is daily hosted use by the owner.** Justin uses the
local app until cutover. The [build packets](#build-packets)
start with a packaged service for two synthetic accounts using stubbed models.
Prove isolation through capture and saved-text lookup, then build import
and basic recovery in parallel. Port Daily mix last while local practice
evolves. Rehearse each area on stopped private copies as it becomes ready.

Personal cutover requires six daily essentials working together with the
owner's data and real model access. Justin can resume **Daily mix**, **capture**
a screenshot, follow up with **Tutor**, pick up a **reading**, use the
**dictionary** in context and inspect what happened in private **development
tools**. New Talk conversations and reflection may wait. Preserve past turns
for Tutor context and source links either way.

Use the [owner decisions](#owner-decisions) as requirements. Passing
[acceptance](#one-writer) does not authorize production cutover. Justin must
authorize that operation separately and explicitly. After personal deployment,
deliver chronological History and prove a single-learner restore before
inviting beta learners.

Run three services in Railway's Singapore region, each with one replica.
Only the web process has public HTTPS ingress. It and the shared worker use
separate logins on one private PostgreSQL 17 node with persistent storage.
Use one database, shared tables and learner keys throughout. Put **all durable private bytes in
PostgreSQL**. Share only application resources and the verified read-only
language release. Two learners tapping the same word get independent evidence,
model requests, receipts and learned senses.

The [gap audit](first-release-gaps.md) identifies the local paths that need
isolation. A shared schema gives the service one migration path and one
recovery point. It requires careful filtering when restoring just one learner.
This invite-only installation carries over Justin's **journal**. Replacing
the existing hosted product for its users is a separate release decision.

## From sign-in to a committed capture

### Bind the browser and the request

[server.ts](../server.ts) opens one activity connection, journal, catalog,
ledger and reader before `createServer`. [journalRequestOrigins](../tailnet-access.ts)
checks the request origin. Neither selects an account. Use a separate hosted
entry point with an explicit route list.

The checks below define the access boundary. The local session table, cookie,
view nonce and single-use exchange described here are one proposed way to
enforce it. References to them in the browser and tests assume that design.
Keep the simplest mechanism that passes the stale-tab, switch and revocation
tests. Browser session identity and learner work have different lifetimes.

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
4. For subsequent requests require the cookie, verified token, active binding,
   view nonce and generations to agree. Send nonce and generations in
   headers, including on authenticated image fetches. A stale tab borrowing
   B's cookies cannot submit A's draft.
   After bootstrap the browser can restore matching text for this verified
   learner, session and conversation or exercise on a same-tab reload. Clear
   drafts on sign-out or switch. Never replay a draft or pending request
   into another session. Keep unsent images in memory.
   Return 401 for missing authentication, 403 for denied access, 409 for a
   stale view and the same 404 for absent and foreign objects. Reject supplied
   ownership fields. Resource IDs, parent links, tool arguments and request
   IDs are untrusted references.
5. **Accept once.** At admission check current session and learner status
   together and bind an immutable request scope to the verified learner
   and current access and data generations. Reject stale or unauthorized
   requests here. Validate the JPEG and note. In a short transaction lock
   the learner control row, recheck learner status and generations, then
   insert bytes, encounter, saved piece and receipt. Queue interpretation
   in that transaction for a normal submission. A failed save leaves none
   of them. The original opens independently of any model delay or failure.
   Prefer keeping [Just keep it](../public/index.html) for storage alone.
6. **Deliver only to a current view.** Before returning committed IDs or
   authorizing a stream chunk, check browser access again. Stop delivery
   on revocation. Bytes authorized earlier may arrive, so the browser also
   discards late output. Never hold a transaction across network I/O.

**Race rule.** Check browser access when work comes in and when results go
out. Once accepted, A's request can finish for A even if sign-out precedes
the save commit or the browser never receives a reply. The same applies to
durable Tutor work and jobs. Normal validation, revision and duplicate
checks apply throughout.

Sign-out invalidates local access and records the revoked Clerk session ID,
then ends the Clerk session. Switch through sign-out before entering B. If
local revocation cannot be confirmed, blank the page and block switching
until reconciled. External Clerk revocation alone can lag until token expiry
or online recheck. For immediate exclusion disable the learner locally.
Disablement or rebinding advances the access generation under the learner
lock, invalidates affected sessions and fences outstanding writes and claims
even across re-enablement. Lock control before session rows and multiple
learners in UUID order.

### Prevent local disclosure

[public/index.html](../public/index.html) reads storage during startup,
[readUi and persist](../public/app.js) and [annotations](../public/annotations.js)
use session storage, [queuePosition](../public/reading.js) delays writes and
[the dev-note queue](../public/dev-notes-queue.js) uses IndexedDB.

Use a fresh origin. Bootstrap before rendering, restoring routes or starting
timers. Prefer inexpensive same-tab text recovery, for example a small
session-storage entry keyed by verified learner, sign-in session and exact
destination (composer and thread, annotation, or practice session and card).
Restore only the text after verifying the scope and current destination on
reload. Discard mismatches, completed or skipped exercises and submitted
drafts. Never auto-submit. Use memory alone if storage is unavailable or
scope cannot be established safely. In the browser keep unsent images, previews and pending
requests in memory. The server retains a session-bound copy for URL confirmation. Never read legacy keys or start the local developer
outbox. Put opaque server-generated IDs only in links. Keep private responses
and HTML `private, no-store`, disable proxy caching, use no-referrer and
fetch image blobs through the same client as JSON. Revoke object URLs on
teardown.

On sign-out, account change or rejected scope, mask synchronously, broadcast
invalidation, abort browser fetches and streams, cancel unsent writes and
clear draft storage, DOM, forms, URLs, revisions and in-memory state. This
teardown leaves accepted server work running for its learner. Every callback
checks the original view nonce and a local render generation before writing
or displaying anything. A rejected scope forces a new blank shell without
replaying pending actions.

Scrub the rendered page on pagehide, mask when hidden and require revalidation
on pageshow, focus and visibility return, including Back from the browser
cache. After a missed broadcast, clear stale drafts before displaying anything.
A new session, including for the same learner, cannot recover or replay the
old text. A failed recheck stays blank. No client can retract bytes already
seen or guarantee erasure from a compromised device.

### Enforce ownership twice

Use typed, parameterized repositories requiring a verified request scope or
a worker scope. After admission, authorize database work by learner status,
generations and operation regardless of browser lifetime. Limit unclaimed
work to queue operations. On one checked-out connection begin a transaction, set
`set_config('journal.learner_id', $1, true)`, verify control state through
a narrowly granted function and run queries with explicit learner predicates.
Commit or roll back before returning the connection. Destroy it on uncertain
cleanup. No pool-level queries inside a transaction or session-wide tenant
setting. Use a consistent repeatable-read snapshot for composed reads.
Recheck learner authorization in a fresh transaction after slow work.
Reserve session checks for admission and delivery.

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
extension import, developer notes and a loopback endpoint used by the
[ChatGPT bridge](../tutor-mcp.ts). Omit these handlers, static tools,
development switches and any general action dispatcher from the public build.
Allow individual learner operations as each passes isolation tests. Drop
unknown routes in the app and at Caddy where present. Expose only a
content-free health result publicly.

Provide audited, learner-scoped private access to model activity, comparison
runs and [developer notes](../dev-notes.ts) with screenshots. Decide how
Justin reaches these tools separately from learner sign-in. Keep private
diagnostic content out of infrastructure logs. Never pass developer
screenshots or unsent drafts to automatic Tutor processing.

Pause new external ChatGPT intake at cutover. Preserve [existing notes](../MODEL.md#external-tutor-notes),
their evidence, routing decisions and dependent practice. A future integration
needs its own revocable authorization bound to one learner and operation.

## What travels with a learner

Use a versioned migration manifest classifying every table as control,
learner data or rebuildable operational state. For mixed records classify
columns too. Job intents, versions, fingerprints, terminal dispositions and
effect receipts are learner data. Lease fields are transient.

Use this inventory for import and future single-learner recovery. Classify
new tables as they land so one learner's complete record can be exported
without access state, shared assets or another learner's rows.

The following are proposed relations. Every private primary key, unique key,
foreign key and lookup index starts with `learner_id`. For example, a turn references
`threads(learner_id, thread_id)` and has unique
`(learner_id, thread_id, position)`. Give public objects random opaque IDs,
separate from request IDs, hashes, spellings and imported local IDs. Use
typed columns for identity, links, state, time, order and query predicates.
Keep versioned JSONB for bounded values read together, such as one card's
content, one judgment's evidence snapshot or one provider result.

| Local source | Hosted records and constraints |
| --- | --- |
| [State, Board, Item and Thread](../journal.ts), [media model](../media/model.ts) | Split the journal body into settings, saved pieces, board group and piece visibility, word intakes, learner activity, media references, decisions and work. Preserve legacy learning notes separately. Store Talk threads, ordered turns, active thread, reflections and takeaways. Keep Tutor messages separate from Talk. Link replies, source excerpts, attachments and annotations by ID. |
| [Quick chats and saved-piece questions](#quick-chats-and-saved-piece-questions) | Keep the user message, action receipt and reply job together. Link the job to the user turn or Tutor question and each assistant reply to one parent in the same thread or piece. Preserve retry counts across worker restarts. See [migration 008](../hosted/storage/migrations/008_replies.sql). |
| [ReadingState](../reading.ts), [createImportReviewer](../import-validation.ts) | Documents and ordered immutable blocks, progress per document including sitting start, bookmarks and finishes, annotations, annotation threads and replies. Pin built-in document versions. Scope pending URL previews by owner and session with expiry and consume once against the exact reviewed snapshot. |
| [openJournal and perform](../journal.ts) | Unique action receipt per request ID with operation, canonical input fingerprint including byte digest, and stable result references. Reading import links and pending or confirmed Tutor deliveries reference the receipt. Identical replay returns the original outcome under current authorization. Different input conflicts. |
| [initializePractice and invalidatePractice](../practice-storage.ts), [Practice and Attempt](../journal.ts), [initializeTeaching](../teaching-events.ts) | One current session pointer and practice revision per learner. Store sessions with mode, cursor, result and wrap state, ordered card instances and pending queue, pending answers and feedback, retry obligations, preferences, time entries and notice. Separate ordered attempts unique by submission, frozen card and answer, flags, feedback, presentations and teaching receipts. Assignment, display and learning evidence have distinct identities. |
| [createRecordTables](../record.ts), [lookup reviews](../lookup-admission.ts) | Events with stable IDs and learner-local sequence, event-target links, append-only judgments by event and source, targets unique by exact form, admission and withdrawal evidence, record metadata. Lookup admissions can point directly to lookup evidence without inventing an answer event. Derive target state from evidence. |
| [readerLedger](../reader-ledger.ts), [readCatalog](../reader-catalog.ts), [readingEvidence](../lookup-encounters.ts) | Immutable lookup decisions, source anchors and offsets, input, answer, evidence, previous decision and first wrong flag. Store learned words, forms, senses, revisions and growth receipts per decision and feedback version. Resolve base IDs against recorded release and transitions. Keep unknown, split and retired senses explicit. Never merge learners' extensions into the release. |
| [initializeHistory](../curation-history.ts), [initializeCuration](../curation-worker.ts) | Append passes with exact inputs and evidence IDs, opportunities with unique member keys, revisions, predecessor edges, decisions, members and teaching links. Separate replaceable preparations keyed by decision with source fingerprint, status and card. Record servings by session, card and position. |
| [createActivity](../activity.ts), [reader comparisons](../reader-comparison-activity.ts), [recall shadows](../recall-shadow-activity.ts) | Private action spans, parent and dependency edges, job links, comparison and shadow rows. Store private developer notes and screenshots separately from captures. Keep learning provenance complete even when diagnostics expire. |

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

Redesign storage where it simplifies the next operation. Split out records
that need independent ownership checks, ordering or concurrent claims. Keep
structures that work well, such as a frozen card read as a unit. Convert
data without redesigning the exercise or changing its meaning.

[transaction](../practice-storage.ts) takes synchronous
callbacks. [openJournal](../journal.ts) combines lazy SQL reads, mutation,
receipts, card selection and worker startup. Simply making the outer callback
async could commit before its writes finish.

**First deployable cut.** Build the async PostgreSQL repository and one
worker handler first. Follow with the dedicated entry point, sign-in shell,
capture form, detail view and packaging. Migrate only control, settings,
original and attachment, saved piece, encounter/action, receipt, job,
interpretation and minimal trace records. The worker reads back the actual
JPEG and text, passes them through the stub model boundary and publishes one
attributed result. No startup of the local journal, no full-state endpoint
and no general practice port.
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
- Keep the local SQLite app in daily use until cutover. Extract pure transitions
  when moving a path, with the existing local reader supplying equivalent
  inputs for comparison on fixtures. Test the same cases against PostgreSQL.
  Practice changes land in the shared rules and cases. Track unmoved reads
  and effects by operation, forbid new direct SQLite dependencies in hosted
  modules and rerun comparisons whenever local persistence changes. No dual
  writes, SQL emulation or perpetual adapter. Retire the conversion path
  after cutover. Keep the immutable language databases read-only.
- Port learning and Daily mix after the other product areas. Selection
  rules can be exercised early against fixed evidence fixtures. Follow the
  local [open writing switch](../open-writing.ts) (paused by default),
  preserve historical work and compare the [Skip exercise action](../public/practice-form-actions.js)
  on unanswered cards, including the [skip event and follow-ups](../journal.ts).
  Keep it distinct from skipping a form for today after an answer.

## Shared workers and model calls

[worker and feedback recovery](../journal.ts) use local scheduling and grader
claims. [curationWorker](../curation-worker.ts) has a singleton worker row and
process-local ownership. [startReaderGrowth](../reader-growth-queue.ts)
replays ledger decisions against catalog receipts. Replace those scheduling
mechanisms with one durable jobs table.

Real learners use shared, service-managed model access. Carry forward the
[Tutor integration](../tutor.ts), [OpenAI and OpenRouter reader calls](../reader-model.ts)
and other existing integrations, including comparison and shadow runs.
The service supplies credentials and controls dispatch. Each call, including
each comparison arm, uses only its learner's inputs. Use deterministic stubs
for tests and synthetic accounts. Review provider disclosures and which
content leaves the service before beta invitations.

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
   fingerprint, including flags and withdrawals. Apply the learner checks
   to accepted foreground work too. Insert the unique effect receipt, results,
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
   may escape cancellation. Sign-out closes browser delivery while
   accepted requests, durable Tutor work and jobs finish for their learner.
   A restart scans durable pending work and receipts, never old PIDs.

### Quick chats and saved-piece questions

Stage 4c begins with text replies. A quick chat belongs to a Talk thread.
Starting or opening one leaves the active Talk selection alone. The first
message supplies the title. Sending moves it to the front of the list.
Closing an empty chat removes it. Closing a populated one hides it from
the list and preserves the turns, including a reply still on its way.
Imported quick chats that remain on the bar use the same operations.

A saved piece opens a Tutor exchange. Its questions and answers join the
learner's ordered Tutor history. The page shows the messages linked to
that piece. It never infers a link from matching text in an older message.
The [worker inputs](../hosted/README.md#reply-inputs) include the selected
piece, original and screenshot where available. Plain replies have no
actions. Interrupted imported deliveries remain held.

Each destination has its own revision and at most one unanswered send
awaiting a reply or retry. A stale send refreshes the turns and leaves the
text for the learner to reconsider. An identical retry of an accepted send
returns its original receipt even after a reply. Closing the page and
signing out leave accepted work intact. Disabling access cancels it.
After bounded failure the learner can retry the same job without adding
another question. A cancelled job cannot be retried.

## Deployment and recovery

### Reproducible installation

Build a dedicated allowlisted context from a clean checkout. The
[Fly image](../../../deploy/fly/Dockerfile) uses Node 22 and the root
[ignore file](../../../.dockerignore) excludes spikes. Pin an exact supported
Node 24 patch at least 24.13 and base image digest. The Journal
[Dockerfile](../Dockerfile) runs the [allowlisted build](../hosted/build.sh)
with its own [runtime package](../hosted/deploy/package.json) and lockfile.
When porting the remaining features, include the
transitive root modules used by [recall](../recall-typo.ts) and
[the dictionary](../reader-dictionary.ts), static resources and required
PDF assets from [server.ts](../server.ts) if PDF import ships. Supply
[createLookupService](../reader-lookup-service.ts) with the verified release
and the learner's catalog snapshot in place of seed data. Exclude checkout
data, local profiles, credentials and arbitrary caches. Package private
developer tools separately from the public service.

Fetch and verify the [v1 release](../language-assets/README.md#fetch-and-verify-a-release)
including the registry, manifests, ID and transition maps and notices. Pin
the expected digest outside the bundle. Require [openLanguageRelease](../reader-language-release.ts)
to open that exact lex set and word catalog read-only on both processes.
Fail readiness on mismatch, missing schema migrations, missing secrets or
unsupported configuration. No seed fallback.

For each deployment, [archive](../hosted/RECOVERY.md#record-a-deployment)
the actual app and PostgreSQL images by digest off the services, together
with the matching Git revision, base image pins, runtime dependency lock,
checksummed migrations, PostgreSQL version, public service settings and
verified language files. Both processes run the same app image. Keep secrets
separate. During offline maintenance, mark the transition in the external
timeline before migrating. Commit the deployment ID and record hash in
PostgreSQL before publishing the new active interval. Refuse to guess across
maintenance, missing files, digest failures or unknown recovery coverage.

### Railway service boundary

The [TypeScript configuration](../.railway/railway.ts) and
[owner procedure](../hosted/RAILWAY.md) target synthetic accounts only.
The database tracks Railway's PostgreSQL 17 major tag for PITR so the
major version, volume and private exposure are explicit. The owner maintains
the database and custom roles, including security updates. PostgreSQL
authenticates each login with SCRAM over the
[encrypted private network](https://docs.railway.com/networking/private-networking).
Trust the project and environment administrators, private DNS and Railway's
network. The app does not separately verify a database TLS certificate.
No app receives administrator, migration or import credentials. Keep
secrets separate per service and out of images, logs and client responses.
Preserve forced row security and the learner binding on each transaction.

The Railway edge terminates TLS. Node listens on the service port, drops
cookies before routing, checks the exact Host and any Origin, requires Origin
for writes, and limits routes, body size and request duration. The sole extra
Host is Railway's [probe](https://docs.railway.com/deployments/healthchecks)
for GET /health. Never use forwarded headers as authority. Disable edge
caching. The Linux rehearsal retains Caddy and systemd.

Both containers run unprivileged with root-owned application files.
They lack the unit's explicit filesystem, address-family and privilege
restrictions and loopback-only outbound firewall. Railway's documented
[outbound controls](https://docs.railway.com/networking/outbound-networking)
leave outbound IPv4 available. Ship only deterministic stubs without model
keys. Real learners and model access require separate authorization.

### Web reading imports

The [web switch](../hosted/RUNBOOK.md#enable-or-stop-web-imports) defaults
off. With it on, only web needs DNS and outbound HTTP(S) to public sites
for readings. Keep provider credentials out of web. The application enforces
this boundary on Railway. Keep the loopback-only Linux unit closed by default.

The [shared fetcher](../import-reading.ts) validates the original URL and
each redirect, rejects credentials, private literals and internal names
including Railway hosts, checks all DNS answers and connects only to one
checked address with the original HTTP and TLS hostname. Each hop gets
fresh fixed headers without learner context. The [web download](../hosted/download.ts)
also excludes the Azure platform address and isolates decompression and
parsing in a time-limited thread without inherited environment variables.
The destination sees the supplied path and query and the service IP.
Treat URLs as private data. Never put addresses, page text or response
details into logs, diagnostics or model requests for import.

The [import transaction](../hosted/storage/url-import.ts) verifies access
before admission and again before publication. PostgreSQL limits concurrent
downloads to one per learner and two across web processes. Release the
connection while fetching. A disabled learner, signed-out session, expired
lease or closed restore cannot publish. The local extraction and notice
rules apply. The learner decides unclear cases from the full stored text.
A fresh reading opens at the beginning. Reuse the latest non-extension
copy unless the local rules flag a historical notice. Preserve its place,
text and citations. See [storage and replay](../hosted/README.md#web-addresses).

### Back up and notice failures

Use [Railway point-in-time recovery](https://docs.railway.com/volumes/point-in-time-recovery)
on the private standalone database. pgBackRest archives WAL to a Railway
bucket, takes weekly full and daily differential backups and keeps four
full backups. History grows from the first usable backup and can have gaps.
An archive timeout or a local success counter cannot prove remote delivery.
A restore creates a separate service with its own volume. Its recovery
credential can modify the source archive. Restrict it as described in the
[operator runbook](../hosted/RECOVERY.md#protect-the-archive).

The bucket survives a host failure only to the extent Railway and our
account remain available. Accept that dependency for routine recovery.
For account loss keep a [daily encrypted database copy](../hosted/OFFSITE.md)
outside Railway for about 30 days. Allow about a day of lost work on this
path. Only the read-only dump login may bypass learner policies. Encrypt
to the owner's offline recipient before upload with create-only access.
Restore into a fresh cluster closed to learners and jobs, then use the
same release, integrity, opening and review procedure. Verify this path
before personal use. Preserve access to the release archive separately. Verify encryption in transit and at rest
before personal use. Encrypt and restrict temporary exports, then remove
them after verification. Keep a restricted append-only off-service record of
binding, disablement, erasure and provider permission changes. Keep affected
accounts closed if its currency is uncertain.

[Check from the operator machine](../hosted/RECOVERY.md#routine-checks)
for backup failure, archive delay or divergence, low volume space, web
failure, stale worker polls and old available jobs. Missing readings require
attention. Keep diagnostics free of learner content and credentials. Pause
writes if recovery or storage is in doubt. Record measured loss, elapsed
time, checks and operator sign-off separately from the unmeasured
[targets](#owner-decisions). **Before relying on hosted writes**, prove
one isolated full restore. A local WAL rehearsal cannot establish that
Railway recovery works. Later monitoring should cover authenticated
save/reopen, job latency, lease expiry, discarded results, ownership errors,
TLS expiry and restore drill age.

### Full restore

The [operator procedure and rehearsal](../hosted/RESTORE.md) cover
PostgreSQL 17 time-target restores from migration 009 onward. Each new WAL
timeline starts closed. Opening fences old sessions and leases, leaves
each restored binding unconfirmed and holds pending jobs for individual
decisions. Rehearse on Railway before relying on writes.

1. Isolate the failed service and fence the old writer. Stop ingress, jobs,
   provider egress and scheduled maintenance. Preserve current disks, logs
   and surviving WAL. Choose the latest verified point or a UTC target on
   the right timeline before damage. Record expected lost work.
2. Use an isolated sibling database with matching PostgreSQL, configuration,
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
   serving data. Rotate compromised secrets. Check constraints, receipts,
   byte hashes, links and pending effects for the restored release. Include
   lookup flags and practice as those records land.
   Exercise synthetic sign-in, negative isolation and worker replay with stubs.
4. For real recovery, establish a new backup and verified archive stream,
   confirm only one writer, reopen HTTPS, then resume reviewed pending jobs.
   In either restore, hold uncertain external effects for operator review.
   A provider may have handled a call whose receipt was lost after the target.
   For a drill destroy the isolated copy after recording results.

### Restore learner A without rewinding B

**Required before beta invitations.** Implement and rehearse this after
personal deployment. Import and owner use need the schema inventory but
neither depends on a single-learner restore. The live cluster remains
authoritative for access and everyone else's work.

The proposed procedure reconstructs **A's entire journal at T**. Replacing
A would discard later changes. Decide who can authorize that loss and what
to salvage before using replacement. Stop at a private export if unresolved.

1. Restore to T in an isolated cluster as above, with no network dispatch.
   Check the historical UUID against the current binding and operator audit.
   Never resurrect a deleted account. Migrate the isolated copy forward to
   the live schema and validate release references. Abort on ambiguity.
2. From one consistent snapshot export only A's data using the versioned
   table manifest, with IDs, parent links, counters, bytes, pending intents,
   completion receipts and retained traces. Verify row counts and hashes.
   Exclude access, sessions, leases, control audit and shared assets. Apply
   any applicable retention limits and later erasures from the independent
   operator audit. Reject unclassified tables, foreign owners and unresolved
   required edges, including those broken by erasure. Stage privately.
3. Put A in maintenance under the control lock using a unique operation ID.
   Advance A's data generation, invalidate A's sessions and stop A's claims.
   Drain or fence outstanding requests. Preserve an encrypted rollback export
   of current A. Compare it with T and apply the agreed salvage and loss
   authorization procedure. Leave B writable.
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
Pause work at admission, dispatch or publication to test the relevant
boundary. Inspect browser output, server rows, stub inputs and effects through
independent assertions. Start with capture and one saved-text lookup.
Run applicable isolation cases on each new surface, first on storage
fixtures and then end to end as routes ship. Run the recovery rows at
their own milestones (3d for full restore, 6d for single-learner restore).

| Exercise | Required evidence |
| --- | --- |
| Gate and pool reuse | Anonymous, uninvited, wrong issuer or origin, revoked and disabled sessions fail. Unknown, MCP, unapproved extension, developer, operator and static traversal paths reveal nothing. Alternate A/B on a one-connection pool through success, rollback and cancellation. Missing scope fails closed, omitted filters see only the bound learner, and cross-owner inserts, updates and references fail. |
| Concurrent saves | Submit the same word and request ID simultaneously with different notes and JPEG markers. Each reopens only its own original after restart. Repeat with identical bytes and verify two independent rows and jobs. Replay after a lost response gives one effect per learner. Change the body under the same ID and expect conflict. |
| Swap links and bytes | Exchange capture and image URLs, parent IDs, previews, threads, readings, attempt links, display receipts, lookup and flag IDs. Try reads, writes, nested references and model tool calls. Expect no foreign metadata, content, existence signal or mutation. Inspect response and proxy caches. |
| Reader and model | Look up the same spelling in distinct contexts, recheck and flag only A. Compare histories, learned senses, evidence, growth receipts, curation inputs and traces. Capture every stub prompt, tool read and byte digest. Require the right marker and absence of the other, including after pool reuse. Verify zero external model traffic. |
| Draft recovery | Reload in the same tab during a conversation and an unanswered exercise. Recover text only after verifying the same learner, session and destination. Change thread, advance or skip the card, or start a new session as A. No draft transfers or auto-sends. Check that unsent images disappear on reload and unavailable storage is safe. |
| One browser | Seed old storage keys and outbox. Leave A's drafts open in two tabs. Sign out and switch to B. Delay sign-in and bootstrap, use Back, suspend a tab, miss a broadcast and try delayed position writes. Check DOM before hydration, storage, network and object URLs. Drafts clear, no A content flashes or sends as B, and a stale view fails even with B's credentials. |
| Sign-out | Pause an accepted save before commit, sign out A and release it. Expect one A receipt and original even without a browser reply. Let accepted Tutor work and its job finish for A. Hide late replies and streams, reject new requests from the old session and verify the result on fresh A sign-in. |
| Disablement and stale work | Disable A before publication, then re-enable and release the old request and worker. Neither can publish under the old generation. Pause a preparation and change a flag or source. Reject the obsolete plan. |
| Screenshots and diagnostics | Normal submission queues automatic interpretation. Fail the stub and reopen the original. If offered, “Just keep it” saves without dispatch. Unsent drafts and developer images never reach the automatic Tutor stub. Check private access, comparison isolation and intact learning links after diagnostic expiry. |
| Restart and stop | Kill a worker after claim, after stub reply and just after commit. Race two workers over lease expiry including a late first owner. Check one interpretation, growth receipt, teaching effect or serving per logical key, no stranded work, no duplicate successors. Verify pause, drain and hard stop. |
| Full restore before personal reliance | Archive T with available originals, linked images and pending jobs. Complete a stub call after T, add newer work and change access. Rebuild offline through T with matching assets. Verify no automatic replay of the call. Wrong assets, missing WAL and broken links fail closed. Verify a fresh backup after recovery. |
| Single-learner restore before beta | Restore A including flags, senses and practice while B writes. Compare B's rows and bytes plus acknowledged writes. Verify current bindings and disablement, reject old A tabs and claims, and inject a mid-replacement failure to prove rollback. |

## Carrying over the personal journal

Start the one-shot offline converter after isolation, in parallel with basic
operations. Read the journal's SQLite schema and sidecars. Each area adds
its destination storage, conversion and comparison cases together. Rehearse
ready areas on stopped private copies while daily work continues locally.
Report dependencies on unfinished areas explicitly and repeat comparisons
on the complete journal before cutover. [hosted-export.cjs](../hosted-export.cjs)
and [importHosted](../hosted-import.ts) transfer old hosted vocabulary and
schedules. Neither is an input to this process.

### Produce and load a consistent set

1. For private rehearsal the operator supplies a stopped, consistent copy.
   Follow the [runbook](../RUNBOOK.md#select-install-or-roll-back-a-language-release).
   Stop browser writes, local intake, CLI writers and workers together
   to take the copy. Resume local use once the rehearsal copy is sealed.
   [snapshot and copyDatabase](../storage.ts) cover SQLite alone. Include
   the standalone database with committed WAL applied, or a matching raw
   database, WAL and SHM set for recovery on a disposable duplicate. Include
   [attachments](../attachments.ts), [lookup decisions and wrong flags](../reader-ledger.ts),
   [learned catalog and receipts](../reader-catalog.ts) and any
   [developer notes](../dev-notes.ts) with screenshots. Inventory
   `.attachments/`, `.lookups/`, `.catalog.json`, any previous `.bak` and
   `.dev-notes/` beside the database. Record absent versus empty, hash every
   file and record source revision, zone and release digest. Seal and encrypt
   the set. Keep the previous catalog for recovery only. Inventory old
   diagnostics even if migration is costly. In that case keep them in the
   sealed source and document the exclusion. Preserve learning provenance
   in hosted records regardless of diagnostic import or retention.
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
4. Load in dependency order using the migration manifest. Validate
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
  follow-ups and time totals. Compare unanswered skips, their effect on
  outstanding work and the default pause on open writing. Compare [targetStates](../priority.ts),
  [practiceInputs and deal](../journal.ts) and [collectCuration](../curation-pool.ts)
  equivalents at a day boundary and at capture time. Compare allowed and
  excluded candidates with reasons, due state, reminders, read checks, prior
  decisions, usable preparations and next eligible choices. Permit ties
  within equivalent choices. No fresh model ranking is required.
- Compare every lookup occurrence, source count, decision chain, wrong flag,
  accepted sense, learned extension, historical resolution, growth receipt
  and admission. Test one subsequent lookup and answer on disposable clones.
- Trace a model call, run a stub comparison and reopen a private developer
  note with its screenshot. Verify imported diagnostics against the chosen
  scope and account for anything kept only in the sealed source.

Block cutover on any unexplained difference, omitted required original,
broken required link, duplicate effect or owner mismatch. List source gaps
and intentional exclusions separately. Never fabricate missing evidence.

### One writer

**Final acceptance.** Repeat the complete import and comparison from a
stopped private copy. Verify all six essentials on a disposable destination.
Separately repeat the two-account isolation checks with synthetic data.
Review the full restore evidence, failure visibility, release match, private
tooling and real provider configuration. Keep tests and rehearsals stubbed.
Record outstanding limits and the go/no-go decision in the runbook.

**Production cutover requires separate, explicit authorization from Justin.**
A merged PR or successful rehearsal grants no permission to switch writers.
Once authorized, freeze the converter and source format briefly. Stop local
writers, workers and external intake. Preserve the final stopped set
off-machine, repeat the exact import and comparisons for the verified
personal binding and check the delta from rehearsal. Take and verify a
hosted backup including the load. With writes and workers held, check
sign-in, original links, images and practice resume through a read-only
acceptance session restricted to the confirmed owner.

Before opening hosted writes, failure can discard the closed destination and
reopen the preserved source. On acceptance record the boundary, keep SQLite
offline, open hosted writes and release validated jobs. Leave ChatGPT intake
paused. Observe daily use with service-managed models. **After hosted writes
begin, repair or recover PostgreSQL.** Returning to SQLite would lose new
work. Retain the source encrypted and read-only. No sync, compatibility
service or continuing migration lane.

## Owner decisions

These eight decisions govern implementation and acceptance.

1. **Sign-out ends browser access.** Authenticate incoming work and reject
   stale or unauthorized requests. Finish accepted requests, durable Tutor
   work and jobs for the original learner even when the browser gets no
   reply. Hide late output. Disabling a learner stops work and invalidates
   old claims.
2. **Prefer inexpensive same-tab text recovery.** After reload, verify the
   learner, session and exact conversation or exercise before restoring
   text. Clear on sign-out or account switch. Never replay across sessions.
   Unsent images can stay in memory.
3. **Phase in recovery targets.** Aim for five minutes of possible loss,
   roughly four weeks of point-in-time history and a best-effort four-hour restore.
   These are unmeasured targets with no high-availability or on-call promise.
4. **Keep useful private diagnostics.** Support model activity, comparisons
   and developer notes. Exact retention and historical import are open.
   Keep the sealed source if conversion is costly. Learning provenance
   survives diagnostic expiry.
5. **Restore one learner before beta invitations.** Preserve that option in
   the schema. Defer implementation until after personal deployment. Decide
   loss authorization and salvage when designing the operator procedure.
6. **Pause new ChatGPT intake at cutover.** Carry over existing notes and
   the practice they support. Future intake needs its own learner-bound
   authorization.
7. **Provide real models for real learners.** Share service-managed access,
   preserve existing integrations and comparisons and isolate each learner's
   inputs. Stub tests. Revisit provider disclosures before beta.
8. **Interpret normally submitted screenshots automatically.** Save the
   original independently. Keeping “Just keep it” for storage alone is
   recommended. Never send unsent drafts or developer screenshots to
   automatic Tutor processing.

### Still open

- Which imports beyond web addresses belong in daily use?
  Which Talk interactions, if any, must accompany access to past turns?
- How should Justin reach the private tools? Which historical diagnostics
  justify conversion, and how long should each class be retained?
- Which parts of the proposed local session machinery add necessary protection
  beyond verified Clerk sessions? Test a simpler implementation against the
  same sign-out, stale-tab and switch cases.
- Before beta, settle selective loss authorization and salvage, and review
  disclosures for providers, comparison calls and the context they receive.

## Build packets

Each row is a proposed review PR. Sizes estimate review scope. S covers a
focused check or procedure, M one workflow and L a workflow with several
coupled storage and runtime changes. Split larger rows further if a smaller
change can prove a useful result. “Needs” lists the dependencies for that
proof. Reuse the [isolation suite](#isolation-and-recovery-test-plan) on
every new surface.

The **hosted integration lead** coordinates edits to [journal.ts](../journal.ts)
with the local practice maintainer. Assign one writer at a time to that file,
land shared rule extractions with local regression cases and refresh comparisons
after local changes. Other contributors can work in parallel in separate
modules against agreed inputs, receipts, scoped transactions, job claims
and import ID mappings.

### 1–2. Packaged service and isolation

Foundation work starts with two changes, 1a and 1b. Both use synthetic
learners and deterministic model doubles. See the [stage 1a guide](../hosted/README.md)
for the capture store, disablement behavior and PostgreSQL tests.

| PR | Scope and size | Needs | Proof |
| --- | --- | --- | --- |
| 1a | PostgreSQL ownership, capture storage, receipt and worker · L | Empty PostgreSQL 17 database and synthetic identities | With runtime roles, save a note and JPEG atomically. A restarted worker reads the saved bytes and publishes one attributed stub result. |
| 1b | Sign-in, capture page, detail view and HTTPS package · L | 1a | Boot cleanly with pinned assets. Two restricted synthetic accounts can each submit, close and reopen their own original and result. |
| 2a | Two-account isolation harness · M | 1b | Force pool reuse, colliding IDs, foreign links, delayed replies, reload, switch, sign-out, disablement and worker restart through the package. Verify that accepted work finishes only for its owner and stale views cannot act. |
| 2b | Narrow saved-text lookup, wrong flag and stub growth · M | 1b, 2a harness | Look up the same word in two saved notes. A's flag affects only A's evidence, calls and learned sense. |

### 3. Import and basic operations in parallel

Start both paths after 2b. Import needs the ownership and reference rules.
A verified full restore is required before relying on hosted writes.

| PR | Scope and size | Needs | Proof |
| --- | --- | --- | --- |
| 3a | Stopped-set manifest and source reader · M | 2b | Reject live paths, unsupported formats, bad hashes and missing sidecars on synthetic sets. Identify hidden records and outstanding work. |
| 3b | ID mapping, atomic load and comparison harness · M | 3a | Load the foundation records twice in independent empty destinations. Compare links, bytes and receipts. Reject wrong owners and recover from interruption. |
| 3c | Off-machine backup, WAL, release archive and basic failure checks · M | 2b, independent of 3a–b | Locate matching build and language assets for a recovery point. Detect failed backup, archive lag and service or worker failure. |
| 3d | Full restore procedure and evidence · M | 3c | Restore to a marked point on an isolated host. Verify data, access and job fences, record observed loss and time, and reject gaps or mismatched assets. |

### 4. Daily use, one area at a time

Start once the shared interfaces in 3b hold. The operations path can
continue alongside the product work. Each area owns its migrations, scoped
reads and writes, conversion, source and destination comparisons, and worker
and browser cases. Add real provider adapters with the workflows that use
them and test through stubs. The rows below give integration order. Work
on independent modules can overlap once their shared interfaces are stable.

| PR | Scope and size | Needs | Proof |
| --- | --- | --- | --- |
| 4a | Capture, originals, board, settings and media · L | 3b | Reopen imported pieces, external notes and attachments. Compare visibility and media decisions. Save a new image through model failure without losing it. |
| 4b | Tutor context and conversation history · M | 4a | Resolve ordered Talk turns, reflections, takeaways and Tutor messages from imported sources. Build context for only the verified learner. |
| 4c part 1 | Quick chats and Tutor replies | 4b | Continue an imported quick chat and follow up on a saved screenshot. Restart mid-delivery and recover one reply. |
| 4c part 2 | Tutor actions and intake routing | 4c part 1 | Recover the reply and its actions together. Preserve external note destinations with new external intake closed. |
| 4d | Reading documents, [web addresses](#web-reading-imports) and progress · M | 4c | Compare immutable blocks, bookmarks and finishes. Import and resume on another device. Check outbound limits, preview isolation, expiry and replay. |
| 4e | Annotations, selections and reading discussions · M | 4d | Reopen a linked exchange at the same passage. Restore text only to the correct annotation. |
| 4f | Dictionary lookup, recheck, ledger and private catalog growth · L | 4d and 2b, parallel with 4e | Resolve imported senses against the pinned release. Compare decision chains and flags. Replay growth in order without duplicate or shared effects. |
| 4g | Private model activity and comparison tools · M | 4e–f, private access choice | Inspect a call and run isolated comparisons with stubs. Deny public access and preserve learning evidence when a trace expires. |
| 4h | Developer notes and screenshots · M | 4e–f and private access choice, parallel with 4g | Save and reopen private notes. Check diagnostic import or sealed exclusions and absence of developer images from Tutor inputs. |
| 4i | Operator controls and failure visibility for product jobs · M | 3c, 4e–f, parallel with 4g–h | Find a stuck job, pause dispatch, restart and retry safely. Check content-free logging and credential isolation. |

**Learning and Daily mix come last** because local practice is changing.
Only the pure selection work in 4j can start early against fixed evidence
fixtures. Integrate with the current local rules and cases before acceptance.

| PR | Scope and size | Needs | Proof |
| --- | --- | --- | --- |
| 4j | Selection rules and shared fixture cases · M | Fixed inputs and a coordinated extraction from local practice | At fixed instants match allowed and excluded candidates, reasons, priorities and day boundaries. |
| 4k | Learning events, judgments, admissions, targets and teaching · L | 4g–i | Follow evidence from a capture, external note and lookup to the same derived states. Compare withdrawals and corrections without relying on traces. |
| 4l | Curation history, preparation and selection integration · L | 4j–k | Compare selection on stored evidence with the shared rules, preserve decision ancestry, reject obsolete preparations and recover pending work once. |
| 4m | Daily mix sessions, serving and skips · L | 4l | Resume the same deck and cursor. Claim one ready card, skip an unanswered exercise, preserve obligations and respect the default open-writing pause. |
| 4n | Answers, attempts, feedback and follow-ups · L | 4m | Resume a pending answer. Under conflict and restart commit one submission, receipt and learning effect. Compare retries, teaching, grading comparisons and time totals. |

### 5. Rehearsal and personal acceptance

Run 5a as soon as the first area is ready. Apply it within each later area
PR. Keep private inputs and diffs out of review artifacts.

| PR | Scope and size | Needs | Proof |
| --- | --- | --- | --- |
| 5a | Per-area private rehearsal procedure and checks · S | 3b and first ready area, parallel with later ports | On a stopped private copy compare the ready area, identify deferred links and report only counts and categories. |
| 5b | Complete acceptance and cutover runbook · M | All of 4, area rehearsals and 3d | Repeat import and all six daily flows on disposable copies. Reconcile every route, job and required link. Record isolation, restore evidence, remaining risks and the single-writer checks. |

[Production cutover](#one-writer) is a separate operation after 5b. Obtain
Justin's explicit authorization before running it. Confirm the owner can
use the hosted journal daily and record real model and operational results
separately from test evidence.

### 6. After personal deployment, before beta invitations

History and single-learner recovery can proceed in parallel. Extend the
restore inventory for any new History records and exercise both together.

| PR | Scope and size | Needs | Proof |
| --- | --- | --- | --- |
| 6a | Chronological History and source navigation · M | Personal deployment | Follow an original through actions, interpretations, evidence and dependent practice in order. Preserve material when retiring the Scrapbook surface. |
| 6b | History corrections · M | 6a | Append a correction and find affected future work while retaining the attempt and its exact sources. |
| 6c | Single-learner export and validation · M | Personal deployment and 3d | Reconstruct A at T with all required links and bytes. Exclude B, current controls and erased content. |
| 6d | Fenced replacement and rollback · L | 6c and agreed procedure for loss and salvage | Restore A while B writes, inject failure, recover A and verify B's newer work, current access and rejection of stale claims. |
| 6e | Invitation readiness checks and disclosures · S | 6b and 6d | Verify both synthetic journeys through History and recovery on the packaged release. Review provider disclosures and document any blockers before inviting learners. |

The design establishes no production readiness by itself. Stub runs can prove
ownership and restart behavior. Real model quality, operating costs and actual
recovery times require separate evidence.
