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
| Save from ChatGPT on web or iPhone | [Connect the Mini](RUNBOOK.md#connect-chatgpt-from-the-mini) |
| Import an article or selection from Chrome | [Pair the extension](../RUNBOOK.md#send-a-reading-from-chrome) · [Manage tokens](RUNBOOK.md#connect-chrome) |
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
  worker too. ChatGPT saves and Chrome imports each require their own
  [scoped connection](storage/connections.ts). Diagnostics stay on the local server.
* Web and worker run exclusively on PostgreSQL 17 with SQLite disabled.
  [Single-resource reads](storage/content.ts) use the verified learner's
  transaction. [Commands](worker.ts) claim a learner temporarily and
  [commit changed rows](storage/records.ts) with their replies. Always
  derive the learner from the verified binding. Finish database transactions
  before calling a provider.
* Extend the appropriate repository operation for both stores. The
  [hosted schema](storage/migrations/002_domain.sql) is independent of
  local storage. Pair new [relations](storage/relations.ts) with a versioned
  migration, [record mapping](storage/journal.ts) and a populated
  [import check](test/import.test.ts). The [read-only dictionary](language.ts)
  has its own interface. Keep learned words inside the learner boundary.
* Extend [scenarios](../scenarios/README.md) for behavior both apps
  should preserve. Add [hosted checks](test/) for concurrent sessions,
  database boundaries, import fidelity or process failures. Use synthetic
  fixtures and offline doubles throughout.
