# Hosted Mandarin Journal

Invited learners sign in, use the [Journal](../README.md) and sign out
from Home. The local and hosted apps share screens, articles, Tutor,
Talk, the Scrapbook, lookup and Practice. Each learner has their own
journal, including private screenshots, conversations, learned words,
grades, scheduled reviews and pending work. The operator gets developer
notes, Model activity and dictionary diagnostics for their own journal.

| I want to… | Start here |
| --- | --- |
| Build, test, invite or configure models | [Runbook](RUNBOOK.md) |
| Deploy a fresh service | [Railway](RAILWAY.md) |
| Transfer one local journal | [Import](IMPORT.md) |
| Understand the guarantees, tradeoffs, measurements and SQLite exit criteria | [Service design](../design/hosted-service.md) |
| Check the old recovery commands | [Compatibility warning](RECOVERY.md) |

## Where to make changes

* Change a screen under [public](../public/). The hosted
  [entry point](../public/sign-in.js) adds authentication and loads the
  existing markup. Use [session.js](../public/session.js) for requests
  and tab drafts. Direct navigation to an image cannot carry the signed
  view. Use the [image helpers](../public/images.js).
* Change behavior in [application.ts](../application.ts) and the shared
  [Journal](../journal.ts). Both runtimes use the same action validation,
  receipts, preparation, model input construction and grading. Keep new
  hosted API paths explicit in [web.ts](web.ts). Check the role in the
  worker too. Diagnostics, ChatGPT intake and browser extension import
  stay on the local server.
* PostgreSQL is the hosted system of record. The worker takes ownership
  with one dedicated connection per initialized learner. See
  [storage](storage/records.ts) for loading, change tracking and writing
  ordered batches, [worker](worker.ts) for execution and recovery, and
  [the initial migration](storage/migrations/001_journal.sql) for forced
  row security and role grants. Never let an unverified request choose a
  learner. Never block a database transaction on a provider.
* Extend [scenarios](../scenarios/README.md) for behavior both apps
  should preserve. Add [hosted checks](test/) for concurrent sessions,
  database boundaries, import fidelity or process failures. Use synthetic
  fixtures and offline doubles throughout.
