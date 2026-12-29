# Hosted Mandarin Journal

Justin and invited learners sign in to the [Journal](../README.md) on
Railway and sign out from Home. Each learner has their own
journal, including private screenshots, conversations, learned words,
grades, scheduled reviews and pending work. The operator gets developer
notes, Model activity and dictionary diagnostics for their own journal.
With [Invitations](RUNBOOK.md#create-or-suspend-an-account), the operator
can also invite learners and turn access off or on. New signups through
that page open an empty journal automatically.

| I want to… | Start here |
| --- | --- |
| Build, test, invite or configure models | [Runbook](RUNBOOK.md) |
| Save from ChatGPT on web or iPhone | [Connect the Mini](RUNBOOK.md#connect-chatgpt-from-the-mini) |
| Collect operator notes in Shape Manipulator | [Connect the Inbox](RUNBOOK.md#collect-developer-notes-on-the-mini) |
| Import an article or selection from Chrome | [Pair the extension](../RUNBOOK.md#send-a-reading-from-chrome) · [Manage tokens](RUNBOOK.md#connect-chrome) |
| Deploy a fresh service | [Railway](RAILWAY.md) |
| Transfer one local journal | [Import](IMPORT.md) |
| Understand the guarantees, tradeoffs, measurements and SQLite exit criteria | [Service design](../design/hosted-service.md) |
| Save or load the hosted database | [Mini copies](RECOVERY.md) |

## Where to make changes

* Change a screen under [public](../public/). The hosted
  [entry point](../public/sign-in.js) verifies the account before it requests
  the screen and journal state in parallel. A link to a past practice attempt
  defers the choice of state request until the app checks for pending work.
  [App modules](../public/app.js) can load while the sign-in screen is still
  visible. Access journal elements only after the screen has mounted.
  Use [session.js](../public/session.js) for requests and tab drafts. Direct
  navigation to an image cannot carry the signed view. Use the [image helpers](../public/images.js).
* Change behavior in [src/server/application.ts](../src/server/application.ts) and the shared
  [Journal](../src/journal.ts). Both runtimes use the same action validation,
  receipts, preparation, model input construction and grading. Keep new
  hosted API paths explicit in [web.ts](web.ts). Check the role in the
  worker too. ChatGPT saves and Chrome imports each require their own
  [scoped connection](storage/connections.ts). [Developer note collection](storage/reports.ts)
  uses a separate operator connection directly in web. Diagnostics stay on the local server.
* Web and worker run exclusively on PostgreSQL 17 with SQLite disabled.
  [Single-resource reads](storage/content.ts) use the verified learner's
  transaction. [Commands](worker.ts) claim a learner temporarily and
  [commit changed rows](storage/records.ts) with their replies. Always
  derive the learner from the verified binding. Finish database transactions
  before calling a provider.
* Extend the appropriate repository operation for both PostgreSQL and
  SQLite. The development fixture and many tests still run on SQLite. The
  [hosted schema](storage/migrations/002_domain.sql) is independent of
  local storage. Pair new [relations](storage/relations.ts) with a versioned
  migration, [record mapping](storage/journal.ts) and a populated
  [import check](test/import.test.ts). The [read-only dictionary](language.ts)
  has its own interface. Keep learned words inside the learner boundary.
* Extend [scenarios](../scenarios/README.md) to check shared Journal
  behavior against both stores. Add [hosted checks](test/) for concurrent sessions,
  database boundaries, import fidelity or process failures. Use synthetic
  fixtures and offline doubles throughout.
