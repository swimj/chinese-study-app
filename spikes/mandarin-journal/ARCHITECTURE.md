# Mandarin Journal architecture

How does “I looked this up” become “the journal asked me to recall it”? A lookup records an occurrence and sometimes a catalog sense ID. Admission can qualify an expression for productive practice. The tutor compares opportunities and chooses which openings to prepare. A later answer supplies evidence about what the learner could do. These records can point to each other while serving different purposes.

## How does practice remember what I am working on?

Words, expressions and sentence constructions share one table, `targets`. Each row has a numeric ID and a unique written form. Practice usually connects the history by that form. For example, a correction lesson can teach **把…看得太绝对** (“to see something in overly absolute terms”). The learner can later type **把这件事看得太绝对** in a new sentence. The journal keeps the exact answer and credits the reusable pattern **把…看得太绝对**. That link survives closing and reopening the journal. [Target identity](record.ts) · [Worked construction example](noticed-practice.test.ts)

**The journal saves the evidence and calculates what is due.** Suppose you learn **报备** on Monday under the schedule with one-day and three-day intervals. The lesson records the assigned schedule. If you recall the word correctly on Tuesday, the journal records the answer and its grade. When you return on Thursday, practice reads that history and calculates that the next scheduled recall is Friday. The tutor can supply a fresh cue or judge a plausible answer. The date comes from the recorded lesson, grades and scheduling rules. Separately, the journal saves the current deck and pending cards so you can resume an unfinished session. [Priority](priority.ts) · [Recall schedules](lifecycle.ts) · [Session storage](design/practice-storage.md)

**Some practice belongs to an encounter or exercise.** If you write a question using both **可不可以** and **吗**, the tutor can give you another sentence to repair. The journal links that revision and its result to your original answer. That exercise alone creates no ongoing target for “forming yes/no questions.” Likewise, a lookup can remain evidence about one sense, and a reminder can belong to one saved piece. A [curation opportunity](design/practice-curation.md) groups evidence for one intention and links its revisions across comparisons. One spelling may support multiple intentions. [Sentence revision example](revision-callback.test.ts) · [Lookup encounters](lookup-encounters.ts) · [Reminders](reminders.ts)

## Walkthroughs

| Question | Walkthrough |
| --- | --- |
| Why did this card appear? | [Events, admission, curation and Daily mix](design/architecture/practice.md) · [Session and form report](RUNBOOK.md#trace-practice-curation) |
| What happens when I tap a word? | [Reader lookup, the decision cutoff and catalog growth](design/architecture/reader.md) |
| Where does my message go? | [Home capture, quick chats, Talk and Tutor](design/architecture/tutor.md#home-talk-and-the-tutor) |
| Who grades my answer or carries out a tutor request? | [Tutor situations, answer evidence and action delivery](design/architecture/tutor.md#tutor-situations) |
| What did ChatGPT save? | [The MCP route and External tutor note review](design/architecture/tutor.md#from-chatgpt-to-an-external-tutor-note) |
| Which calls did an action cause? | [Model activity](#model-activity) |
| Could I see everything the journal knows about one word? | [Open questions](#open-questions) |

The [situation registry](situations/index.ts) defines each tutor task’s inputs and outputs. It includes background work such as `externalTriage` and `notice` alongside tasks that produce dialogue.

## Storage and revisions

`storage.ts` selects the database path. At startup, `server.ts` creates the model-activity store and `openJournal` reuses its SQLite connection. The default worktree journal is `.local/fixture.sqlite`. In write-ahead logging (WAL) mode a reader can see a consistent snapshot while another connection commits. These three tables hold the journal and practice state the browser can resume. The lines describe how the application reads them together. Both singleton rows have ID 1, and one practice revision covers the ordered attempt history. [Server wiring](server.ts) · [Journal reads and writes](journal.ts) · [Practice serialization](practice-storage.ts)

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

`journal.body` holds saved pieces and the board, word intakes, tutor messages, Talk threads, readings, annotations, media and settings. **New chat** creates a Talk thread, and **Open in Talk** selects that same thread. The rightmost **Tutor** tab uses the separate tutor history shared across rooms.

Learning events, judgments, [practice requests](practice-requests.ts), curation history, unassigned preparations, teaching events, action receipts and model traces have their own tables in the same database. For example, `receipts` identifies requests that have already committed, and `reading_import_receipts` links an import request to the document it created or reused. A practice answer can commit its attempt, learning evidence and a tutor observation together. A reading bookmark can advance the journal revision independently.

`GET /api/state` assembles both slices. Its full `revision` is the sum of the two revisions. `GET /api/practice?revision=P` reconciles the deck, then returns 304 if the practice revision still equals P. A change such as a new admission can invalidate that view even when the stored cards stay put. The storage design note covers migration, snapshot reads, conflicts and writes across both owners. [Carving the journal by surface](design/practice-storage.md)

`GET /api/state` and `GET /api/practice` can change practice through
`reconcileAndGet` and `reconcileAndGetPractice`. On a new practice day or
when a card's expression has been retired, reconciliation can save the deck,
deal a new card, and wake background preparation that may call a model.
The opened journal's `getForAttempt` (used by `GET /api/state?view=attempt`)
and `getAttempt` are pure reads, as are `readPracticeStorage` for stored
practice and `inspectSupply` for checking supply.

### Files beside the database

| Owner | Data that travels together |
| --- | --- |
| [storage.ts](storage.ts) | On opening an existing live journal, and on `journal:backup`, SQLite's online backup API takes a consistent database snapshot including committed WAL changes. The live backup directory keeps the newest 30 snapshots. `journal:copy-live` also copies the database. All SQLite tables, including learning evidence and model activity, travel with it. |
| [attachments.ts](attachments.ts) | `POST /api/attachments` saves a JPEG under `<db>.attachments/<sha256>.jpg`. A message or event stores its attachment ID. `GET /api/attachments/<id>` resolves the bytes. |
| [reader-ledger.ts](reader-ledger.ts) and [reader-catalog.ts](reader-catalog.ts) | `<db>.lookups/` holds lookup decisions and flags. `<db>.catalog.json` holds the journal's catalog changes and growth receipts. Its `.bak`, when present, is the previous catalog file. The selected language release supplies separate base assets. |

The automatic snapshots and the copy command cover SQLite alone. To recover the screenshots, lookup history and learned catalog as well, preserve matching sidecars alongside the database while the journal is stopped. The runbook gives the file set and restore procedure. [Matching database and sidecars](RUNBOOK.md#select-install-or-roll-back-a-language-release) · [Restoring the journal](RUNBOOK.md#restore-the-live-journal)

## Model activity

To follow the cost or latency of a lookup, open **Scrapbook → journal menu → Model activity** and expand its action. One gesture can produce a foreground decision, a contextual answer and a later dictionary job. The root span ID groups them in `activity_spans.actionId`. The request ID is a separate reference. Parent IDs nest work. Dependency IDs connect tools to the calls that requested them and later calls to the results they used. Durable links let a worker find its originating action after the HTTP reply. [Activity store](activity.ts) · [SDK instrumentation](agent-activity.ts)

```mermaid
flowchart TD
    A["server.ts or journal.ts<br/>activity.action"] --> S["activity.ts<br/>activity_spans"]
    P["agent-activity.ts · SDK runs and tools<br/>reader-decision.ts / reader-model.ts · calls"] --> S
    A --> L["activity_links<br/>job kind + reference"]
    L --> B["activity.background<br/>worker job and child spans"]
    B --> S
    S --> R["GET /api/operator/activity<br/>GET /api/operator/activity/:id"]
    R --> UI["public/model-activity.js<br/>/operator/activity"]
```

Spans record operation, foreground or background phase, timing and outcome. Each provider attempt, including a retry, can have its own span. Provider/model, token usage and reported or estimated cost are attached when available. The report identifies unpriced calls. Lookup traces also carry the gesture, bounded context excerpts, offered options and stage timings. The reader-comparison and typed-recall-shadow tables (`activity_reader_comparisons`, `activity_recall_shadows`) supply the evaluation panels. Full provider transcripts and tool payloads stay outside this ledger. A learner-facing entry in `journal.body.activity` is a separate scrapbook history item. [Operator view](public/model-activity.html) · [Reading an action trace](RUNBOOK.md#inspect-model-activity)

## Read-check evidence

A lookup sense can qualify for a read check with lookups in two distinct sources. Each reading, practice card, or Tutor or Talk message with a lookup contributes one source for that sense. Two messages in one conversation can qualify a sense. Re-tapping the same sense in the same message still contributes one source. [Source counts](lookup-encounters.ts) · [Read checks in Daily mix](design/architecture/practice.md#read-checks-reminders-and-open-work)

## Open questions

### What would a per-word review unit show?

Suppose the learner asks why a word appeared as a read check last week and is due for typed recall today. Did both cards test the same sense? There is no stored per-word review unit. A view could start from the spelling, list the encounters that support each sense, then show the admission reason, practice history and next obligation with links back to their sources.

```mermaid
flowchart LR
    A["lookup-encounters.ts<br/>form, sense and source"] -.-> V["Proposed per-word view"]
    B["admission.ts / lookup-admission.ts<br/>grants and withdrawals"] -.-> V
    C["priority.ts / lifecycle.ts / contrast.ts<br/>target, due date and confusion pair"] -.-> V
    D["read-checks.ts / reminders.ts<br/>recognition and return windows"] -.-> V
    E["practice_attempts / session.ts<br/>answer and owed follow-up"] -.-> V
    F["curation-history.ts / teaching-events.ts<br/>intention, decision and teaching"] -.-> V
```

The design choice is what to group. `targets.form` identifies a spelling, a catalog sense can identify one reading and meaning, and a reminder can belong to one saved piece. A lookup can exist before there is a target row. Attempts and their judgments join by submission/event ID, and a particular follow-up may belong to a card rather than to the word as a whole. Some read checks preserve a meaning and example without a stable sense ID. Should the learner see one timeline per spelling with sense-specific entries, or a separate review unit for each sense? How should the view present evidence whose sense cannot be recovered? [Practice history by form](practice.ts) · [Lookup encounter identity](lookup-encounters.ts) · [Read-check payload](read-checks.ts) · [Pieces, targets and opportunities](MODEL.md#the-learning-record)

### When should the read-check cap reset?

Daily mix limits read checks to three in the current waking-day portion of the deck. A learner who resumes a session after the 4 a.m. rollover can therefore get more than three across that session. Should the cap follow the deck for its lifetime or reset each waking day? [Daily mix selection](journal.ts) · [Deck rollover](session.ts)
