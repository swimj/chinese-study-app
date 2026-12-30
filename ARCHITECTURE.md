# Mandarin Journal architecture

How does “I looked this up” become “the journal asked me to recall it”? A lookup records an occurrence and sometimes a sense ID from the word catalog. Admission can qualify an expression for productive practice. The tutor compares opportunities and chooses which openings to prepare. A later answer supplies evidence about what the learner could do. These records can point to each other while serving different purposes.

## How does practice remember what I am working on?

Words, expressions and sentence constructions share one table, `targets`. Each row has a numeric ID and a unique written form. Practice usually connects the history by that form. For example, a correction lesson can teach **把…看得太绝对** (“to see something in overly absolute terms”). The learner can later type **把这件事看得太绝对** in a new sentence. The journal keeps the exact answer and credits the reusable pattern **把…看得太绝对**. That link survives closing and reopening the journal. [Target identity](src/storage/record.ts) · [Worked construction example](src/practice/noticed-practice.test.ts)

**The journal saves the evidence and calculates what is due.** Suppose you learn **报备** on Monday under the schedule with one-day and three-day intervals. The lesson records the assigned schedule. If you recall the word correctly on Tuesday, the journal records the answer and its grade. When you return on Thursday, practice reads that history and calculates that the next scheduled recall is Friday. The tutor can supply a fresh cue or judge a plausible answer. The date comes from the recorded lesson, grades and scheduling rules. Separately, the journal saves the current deck and pending cards so you can resume an unfinished session. [Priority](src/practice/priority.ts) · [Recall schedules](src/practice/lifecycle.ts) · [Session storage](design/practice-storage.md)

**Some practice belongs to an encounter or exercise.** If you write a question using both **可不可以** and **吗**, the tutor can give you another sentence to repair. The journal links that revision and its result to your original answer. That exercise alone creates no ongoing target for “forming yes/no questions.” Likewise, a lookup can remain evidence about one sense. A [curation opportunity](design/practice-curation.md) groups evidence for one intention and links its revisions across comparisons. One spelling may support multiple intentions. [Sentence revision example](src/practice/revision-callback.test.ts) · [Lookup encounters](src/reading/lookup-encounters.ts)

## Walkthroughs

| Question | Walkthrough |
| --- | --- |
| Why did this card appear? | [Events, admission, curation and Daily mix](design/architecture/practice.md) · [Session and form report](RUNBOOK.md#trace-practice-curation) |
| What happens when I tap a word? | [Reader lookup, the decision cutoff and catalog growth](design/architecture/reader.md) |
| Where does my message go? | [Home capture, chats and Tutor](design/architecture/tutor.md#home-chats-and-the-tutor) |
| Who grades my answer or carries out a tutor request? | [Tutor situations, answer evidence and action delivery](design/architecture/tutor.md#tutor-situations) |
| What did ChatGPT save? | [The MCP route and External tutor note review](design/architecture/tutor.md#from-chatgpt-to-an-external-tutor-note) |
| Which calls did an action cause? | [Model activity](#model-activity) |
| Could I see everything the journal knows about one word? | [Open questions](#open-questions) |

The [situation registry](src/tutor/situations/index.ts) defines each tutor task’s inputs and outputs. It includes background work such as `externalTriage` and `notice` alongside tasks that produce dialogue.

## Storage and revisions

The [hosted service](design/hosted-service.md) runs the Journal rules on a typed working set backed by its [PostgreSQL schema](hosted/storage/migrations/002_domain.sql).

The following tables describe the local SQLite storage used for development and tests. `src/storage/storage.ts` selects the database path, by default `.local/fixture.sqlite`. [src/server/application.ts](src/server/application.ts) creates the model-activity store and `openJournal` reuses its SQLite connection. In write-ahead logging (WAL) mode a reader can see a consistent snapshot while another connection commits. These three tables hold the journal and practice state the browser can resume. The lines describe how the application reads them together. Both singleton rows have ID 1, and one practice revision covers the ordered attempt history. [Server wiring](src/server/server.ts) · [Journal reads and writes](src/journal.ts) · [Practice serialization](src/storage/practice-storage.ts)

```mermaid
erDiagram
    journal ||--|| practice_state : "assembled by id"
    practice_state ||--o{ practice_attempts : "revision covers history"
    journal {
        INTEGER id PK
        INTEGER revision
        TEXT body "JSON"
    }
    practice_state {
        INTEGER id PK
        INTEGER revision
        TEXT practice "session and deck"
        TEXT pending "legacy and parked cards"
        TEXT practice_time
        TEXT notice
    }
    practice_attempts {
        INTEGER position PK
        TEXT id UK "submission"
        TEXT body "card, answer and feedback"
    }
```

`journal.body` holds saved pieces and the board, word intakes, tutor messages, chat threads, readings, annotations and settings. **New chat** starts a thread on the bottom bar. History and message links reopen the thread in its window. The focused question on Home and the resizable **Ask** window elsewhere use the same tutor history, separate from the chat threads.

Learning events, judgments, [practice requests](src/practice/practice-requests.ts), curation history, unassigned preparations, teaching events, action receipts and model traces have their own tables in the same database. For example, `receipts` identifies requests that have already committed, and `reading_import_receipts` links an import request to the document it created or reused. A practice answer can commit its attempt, learning evidence and a tutor observation together. A reading bookmark can advance the journal revision independently.

`GET /api/state` assembles both slices. Its full `revision` is the sum of the two revisions. `GET /api/practice?revision=P` reconciles the deck, then returns 304 if the practice revision still equals P. A change such as a new admission can invalidate that view even when the stored cards stay put. The storage design note covers migration, snapshot reads, conflicts and writes across both owners. [Carving the journal by surface](design/practice-storage.md)

### History on Home

Browser state and full action replies use `getHome` and `actHome` in
[src/journal.ts](src/journal.ts). They carry 15 [History](design/home.md#history)
previews, the selections needed by the message and practice toolbars, and
the data other rooms use. Internal full views still expose saved items,
definitions, exchange summaries, activity and all attempts for tools and import checks.

Home and compact practice replies include the latest attempt and the one for
the displayed result or refresh choice. An action such as flagging an older
answer also returns the affected attempt. History and Tutor links open one
answer through `GET /api/practice/attempt?attemptId=…`. The browser tracks
that answer’s revision separately because a newer deck can omit it.

After an interrupted answer, reveal, refresh choice or topic preference, the
browser checks `GET /api/practice?committed=…` with the original action ID.
This returns only whether the learner has a receipt. A read-check reveal
can have a receipt before there is an answer. The browser replays confirmed
actions with the same ID and keeps unconfirmed requests available for Retry.

[History](src/reading/history-page.ts) groups the signed-in learner’s
snapshot before paging. `X-Journal-Zone` supplies the device time zone for
calendar days. The worker still loads the journal and scans its entries.
Only an open row needs its saves’ dictionary lookups.

`GET /api/history` uses the same learner scope as state. `after` names
the last timestamp and row key. If the journal revision changed, the
server replaces the loaded rows through that boundary and adds the next
batch in one snapshot. `through` refreshes the visible range. `save` and
`locate` reach a linked save or exchange, and `open` includes the row’s
contents. Practice can request one original note and a reloaded tab can
check a save by request ID.

Home can also offer one deferred photo from beyond the loaded rows.
`invite` keeps the same invitation for this visit. `photo` fetches one
saved conversation. Photo actions include the affected conversation.

While a word, note or photo reply is pending, `progress` checks the
journal revision. An unchanged check returns 304. A changed check
refreshes the loaded History range, watched and new intakes, the Tutor
tail, routing data and the open photo conversation, if any.


### Files beside the database

| Owner | Data that travels together |
| --- | --- |
| [src/storage/storage.ts](src/storage/storage.ts) | On opening an existing database under the `live` profile, and on `journal:backup`, SQLite's online backup API takes a consistent database snapshot including committed WAL changes. The backup directory keeps the newest 30 snapshots. `journal:copy-live` also copies the database. All SQLite tables, including learning evidence and model activity, travel with it. |
| [src/storage/attachments.ts](src/storage/attachments.ts) | `POST /api/attachments` saves a JPEG under `<db>.attachments/<sha256>.jpg`. A message or event stores its attachment ID. `GET /api/attachments/<id>` resolves the bytes. |
| [reader-ledger.ts](src/reading/reader-ledger.ts) and [reader-catalog.ts](src/reading/reader-catalog.ts) | `<db>.lookups/` holds lookup decisions and flags. `<db>.catalog.json` holds the journal's changes to the word catalog and growth receipts. Its `.bak`, when present, is the previous catalog file. The selected language release supplies separate base assets. |

The automatic snapshots and the copy command cover SQLite alone. To recover the screenshots, lookup history and learned catalog as well, preserve matching sidecars alongside the database while the journal is stopped. The runbook gives the file set and restore procedure. [Matching database and sidecars](RUNBOOK.md#select-install-or-roll-back-a-language-release) · [Restoring the local fallback](RUNBOOK.md#restore-the-local-fallback)

## Model activity

To follow the cost or latency of a lookup, sign in as the operator. At the bottom of Home, open **Developer tools → Model activity** and expand the lookup action. One gesture can produce a foreground decision, a contextual answer and a later job to update the word catalog. The root span ID groups them in `activity_spans.actionId`. The request ID is a separate reference. Parent IDs nest work. Dependency IDs connect tools to the calls that requested them and later calls to the results they used. Durable links let a worker find its originating action after the HTTP reply. [Activity store](src/activity/activity.ts) · [SDK instrumentation](src/activity/agent-activity.ts)

```mermaid
flowchart TD
    A["src/server/server.ts or src/journal.ts<br/>activity.action"] --> S["src/activity/activity.ts<br/>activity_spans"]
    P["src/activity/agent-activity.ts · SDK runs and tools<br/>src/reading/reader-decision.ts / src/reading/reader-model.ts · calls"] --> S
    A --> L["activity_links<br/>job kind + reference"]
    L --> B["activity.background<br/>worker job and child spans"]
    B --> S
    S --> R["GET /api/operator/activity<br/>GET /api/operator/activity/:id"]
    R --> UI["public/model-activity.js<br/>/operator/activity"]
```

Spans record operation, foreground or background phase, timing and outcome. Each provider attempt, including a retry, can have its own span. Provider/model, token usage and reported or estimated cost are attached when available. The report identifies unpriced calls. Lookup traces also carry the gesture, bounded context excerpts, offered options and stage timings. The reader-comparison and typed-recall-shadow tables (`activity_reader_comparisons`, `activity_recall_shadows`) supply the evaluation panels. Full provider transcripts and tool payloads stay outside this ledger. The Journal stores internal activity entries in `journal.body.activity` separately from the operator ledger and the learner’s [History](design/home.md#history). [Operator view](public/model-activity.html) · [Reading an action trace](RUNBOOK.md#inspect-model-activity)

## Read-check evidence

A lookup sense can qualify for a read check with lookups in two distinct sources. Each reading, practice card, or Tutor or chat message with a lookup contributes one source for that sense. Two messages in one conversation can qualify a sense. Re-tapping the same sense in the same message still contributes one source. [Source counts](src/reading/lookup-encounters.ts) · [Read checks in Daily mix](design/architecture/practice.md#read-checks-and-open-work)

## Open questions

### What would a per-word review unit show?

Suppose the learner asks why a word appeared as a read check last week and is due for typed recall today. Did both cards test the same sense? There is no stored per-word review unit. A view could start from the spelling, list the encounters that support each sense, then show the admission reason, practice history and next obligation with links back to their sources.

```mermaid
flowchart LR
    A["src/reading/lookup-encounters.ts<br/>form, sense and source"] -.-> V["Proposed per-word view"]
    B["src/intake/admission.ts / src/intake/lookup-admission.ts<br/>grants and withdrawals"] -.-> V
    C["src/practice/priority.ts / src/practice/lifecycle.ts / src/practice/contrast.ts<br/>target, due date and confusion pair"] -.-> V
    D["src/practice/read-checks.ts<br/>recognition and return windows"] -.-> V
    E["practice_attempts / src/practice/session.ts<br/>answer and owed follow-up"] -.-> V
    F["src/practice/curation-history.ts / src/practice/teaching-events.ts<br/>intention, decision and teaching"] -.-> V
```

The design choice is what to group. `targets.form` identifies a spelling and a catalog sense can identify one reading and meaning. A lookup can exist before there is a target row. Attempts and their judgments join by submission/event ID, and a particular follow-up may belong to a card rather than to the word as a whole. Some read checks preserve a meaning and example without a stable sense ID. Should the learner see one timeline per spelling with sense-specific entries, or a separate review unit for each sense? How should the view present evidence whose sense cannot be recovered? [Practice history by form](src/practice/practice.ts) · [Lookup encounter identity](src/reading/lookup-encounters.ts) · [Read-check payload](src/practice/read-checks.ts) · [Pieces, targets and opportunities](MODEL.md#the-learning-record)

### When should the read-check cap reset?

Daily mix limits read checks to three in the current waking-day portion of the deck. A learner who resumes a session after the 4 a.m. rollover can therefore get more than three across that session. Should the cap follow the deck for its lifetime or reset each waking day? [Daily mix selection](src/journal.ts) · [Deck rollover](src/practice/session.ts)
