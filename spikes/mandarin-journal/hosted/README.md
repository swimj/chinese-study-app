# Hosted Mandarin Journal

Use the [runbook](RUNBOOK.md) to build and rehearse the two-account HTTPS
service. Stage 1b serves a note, optional JPEG, History and a stub result.
The local Journal keeps its own entry point and data. The
[hosting design](../design/hosted-service.md) also covers later stages.

## How a tab stays with its learner

[Web](web.ts) exposes only the sign-in shell, its two assets, health, view
bootstrap, sign-out, saves and their images. The browser sends a Clerk bearer
token on every private request. [Verification](auth.ts) checks RS256 with a
pinned public key, issuer, required authorized party, times, v2 session claims
and the enabled database binding. There is no enrollment path over HTTP.

The server hashes the verified issuer, subject, session ID, learner and access
generation into a stable view identifier. The browser pins that identifier
once per document. It has no authority by itself. Even if an old tab gets a
new account's token, its view header fails. A separate cookie or local login
exchange would duplicate session identity here. External revocation alone
can lag until JWT expiry. Explicit sign-out also persists the revoked session
in PostgreSQL and blocks the old token immediately.

[The page](public/journal.js) shares only a session marker across tabs. It
checks for switches before rendering or sending, aborts callbacks and drops
the private DOM on invalidation. It restores text and the retry ID only for
the verified view in the current tab's capture form. A reload drops unsent
image bytes. Reattach the same file to retry an unanswered save. No draft
submits automatically. Editing the text starts a new request.

[Session checks](storage/sessions.ts) serialize admission and delivery with
logout. Between them an accepted operation retains its learner and generation.
A lost reply or sign-out cannot move or cancel a valid save. A disablement
can fence that work and its job. Both processes require the ordered migrations
and open the pinned v1 language release read-only.

## Run the isolation suite

From `spikes/mandarin-journal`, use a non-root account with PostgreSQL 17's
`initdb`, `postgres` and `pg_ctl` on PATH. No running server is needed.

```sh
npm ci
npm run check
npm run test:hosted
```

The [runner](test/postgres.sh) creates an empty temporary cluster with trust
authentication on a private Unix socket and TCP disabled. It stops the cluster
and removes that directory on exit. The suite creates its own roles and uses
synthetic notes and one-pixel JPEGs. The [source fixture](test/fixture.ts)
pairs a local piece and screenshot with the expected hosted text, digest,
length and media type. The local ID supplies a repeatable request key. It
never becomes the hosted piece ID.

Run `npm test` separately for the local Journal. Those tests need no PostgreSQL.

## Storage and worker boundaries

- [Offline administration](storage/admin.ts) bootstraps a dedicated database
  once as administrator. The migrator assumes the non-login owner role for
  versioned migrations, provisioning and enablement changes. Add migrations
  in order to the version list. Keep the schema inventory test in sync.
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
  There is no automatic resume or manual retry interface in this slice.

The [first migration](storage/migrations/001_capture.sql) separates control
from learner tables. Only the job lease token and deadline are transient.
The trace records job events and attempts without note text or image bytes.
An interpretation references its job, which binds the exact action and
encounter. Actions have a stable recorded order within each learner. Follow the encounter through the saved piece to the immutable
original and optional attachment.
