# Hosted Journal capture store

Stage 1a implements the storage and shared worker part of the
[hosting design](../design/hosted-service.md). The local Journal still starts
and stores its captures independently. There is no sign-in or HTTP service here.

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

## Boundaries for the next slice

- [Offline administration](storage/admin.ts) bootstraps a dedicated database
  once as administrator. The migrator assumes the non-login owner role for
  versioned migrations, provisioning and enablement changes. Add migrations
  in order to the version list. Keep the schema inventory test in sync.
- The web process should use a `journal_web` pool. Only a trusted server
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
  claim lasts 30 seconds. Failed calls back off for one then two seconds.
  A third failure or expired third lease ends the job. A crash may repeat a
  call. The unique interpretation and job completion commit together.
- Disablement cancels all queued and running jobs and advances the access
  generation. Re-enabling allows fresh saves. Replaying an old request with a
  fresh scope returns its original IDs without reviving cancelled work.
  There is no automatic resume or manual retry interface in this slice.

The [first migration](storage/migrations/001_capture.sql) separates control
from learner tables. Only the job lease token and deadline are transient.
The trace records job events and attempts without note text or image bytes.
An interpretation references its job, which binds the exact action and
encounter. Actions have a stable recorded order within each learner. Follow the encounter through the saved piece to the immutable
original and attachment.
