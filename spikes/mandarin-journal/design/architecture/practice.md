# From an encounter to a practice card

A saved word, a lookup and a correct answer tell the journal different things. Follow an encounter through the learning record to see when it can supply a lesson, a recall or a recognition card. [Architecture overview](../../ARCHITECTURE.md)

## The learning record

`journal.ts` commits what happened alongside the state change that made it visible. In `events`, an intake can preserve the learner's wording and source, a lesson can preserve what was taught, and an answer can preserve the cue, submission and grade. A later flag refers back to its answer. In `judgments`, several interpretations can cite the same event. For example, a bounded recall grade and a tutor's reason for accepting an alternative answer both use the submission's event ID. [Record schema](../../record.ts) · [Answer evidence](tutor.md#typed-recall-and-the-answer-evidence-ledger)

```mermaid
erDiagram
    events ||--o{ judgments : "interpreted by"
    events {
        INTEGER seq PK
        TEXT id UK
        TEXT kind
        TEXT ref "depends on event kind"
        TEXT text
        TEXT context_json
        TEXT targets_json "intended forms"
    }
    judgments {
        TEXT id PK
        TEXT event_id FK
        TEXT at
        TEXT source "rule, demo or model and version"
        TEXT body_json
    }
    targets {
        INTEGER id PK
        TEXT form UK
        TEXT origin
        TEXT hosted_json
        TEXT correction_json
    }
```

`targets` gives a written form an identity, gloss, reading and origin. Code associates events with it by form or by interpreting the referenced material. The `events.ref` of an answer is a card ID, while the `ref` of a flag is an answer ID. The notice worker can interpret a reflection, tutor question, annotation or open answer later and append a sourced judgment. Reader lookup decisions live in their own file ledger and join this process through encounter summaries. [Learning record](../../record.ts) · [Notice situation](../../situations/notice.ts) · [Lookup evidence](reader.md#catalog-growth-and-learner-evidence)

## Admission and rejudge

Admission asks whether producing this expression would be useful to this learner. A word intake can keep a scrapbook piece regardless of the outcome. The `admit-v3` situation sees the prepared form and sense, what the learner sent, any context and clarification, their intent to save when known, and independent encounters such as a reading selection, previous intake, lookup or reach for a word in Talk. A deliberate save is evidence of interest. One useful encounter can qualify. The judge returns one ordered yes/no decision and reason per form. [Admission request and effective grants](../../admission.ts) · [Judge and demo policy](../../situations/admit.ts)

```mermaid
flowchart TD
    I["journal.ts<br/>prepared word intake or tutor stash"] --> A["situations/admit.ts<br/>admit-v3"]
    L["lookup-admission.ts<br/>repeated lookup group"] --> A
    A -->|save event-backed decision| J["judgments<br/>linked to events.id"]
    A -->|lookup decision| R["lookup_admissions<br/>encounter in body_json"]
    J --> P["journal.ts · practiceAdmission<br/>effective grants by form"]
    R --> P
    L -->|current encounter evidence| P
    W["events<br/>withdrawal or undo"] --> P
```

For an event, the latest completed admission counts. Any qualifying encounter can grant the form. Before freezing a comparison, the curation worker reviews up to three groups with at least two independent lookup gestures for the same form and accepted sense ID (including a group for an unknown ID). Two gestures can come from one reading. These reviews have no intake event, so `storeLookupReview` appends to `lookup_admissions` and upserts a target on admission. A lookup judgment counts while the evidence it assessed still matches. [Lookup candidates and outcomes](../../lookup-admission.ts) · [Practice admission](../../journal.ts)

`npm run journal:rejudge` previews what would gain or lose admission. It reconstructs legacy saves and eligible stored requests, including deliberate saves and asks supported by current or previously assessed lookup evidence. It also considers one batch of lookup candidates. With `--apply` it checks that the evidence still matches its starting snapshot, then atomically appends the results and invalidates practice. A failed judgment preserves an earlier completed judgment on the same evidence. Losing the last grant on rejudge retires the form, including queued work, while its attempts remain in history. A learner withdrawal takes precedence until undone or reopened by a later explicit save. [Rerun implementation](../../admission-rerun.ts) · [Rejudge scope and procedure](../../RUNBOOK.md#rejudge-saved-words)

```mermaid
flowchart LR
    A["admission-rerun.ts<br/>readSnapshot"] --> B["rejudgeAdmissions<br/>judge with admit-v3"]
    B --> P["Dry run<br/>report gains, losses and failures"]
    B -->|with --apply| W["appendPlan<br/>recheck fingerprint, append decisions"]
```

## Eligibility, lifecycle and contrasts

The [collector](../../curation-pool.ts) brings the learner's active opportunities together. It asks which forms are eligible, which senses the learner encountered and which exercises could measure the next step. The [comparison](../practice-curation.md) chooses what to prepare. The numeric ranking in `journal:priority` is a diagnostic. Serving never reads that order.

```mermaid
flowchart TD
    E["events + judgments"] --> S["priority.ts · signalsFrom<br/>misses, uses, lessons and bounded grades"]
    S --> L["lifecycle.ts · lifecycle<br/>first recall, settling, graduation, check-up"]
    S --> C["contrast.ts · contrastsFrom<br/>target and competing form"]
    E -->|original choice events| C
    T["targets + current grants"] --> P["priority.ts · targetStates<br/>eligibility and possible practice forms"]
    C --> P
    L --> P
    S --> P
    P --> F["curation-pool.ts · collectCuration"]
    E --> F
    H["teaching-events.ts · evidenceOfTeaching<br/>confirmed excerpts"] --> F
    R["lookup senses, reading saves,<br/>asks, notes and open material"] --> F
```

A completed lesson records its assigned graduation policy. Replaying later outcomes gives the first recall, subsequent due days, graduation and a check-up 14 learner-local days later. A correct typed recall on or after its scheduled day advances settling. A correct choice supplies recognition only. A miss can reset the schedule or reopen a graduated word. The due dates use local calendar days. The curation rollover and practice-time target use a waking day beginning at 4 a.m. [Lifecycle replay](../../lifecycle.ts) · [Day boundaries](../../day.ts)

A contrast is directional. For a target and a particular competing form, the journal looks for evidence such as repeatedly typing that competitor or choosing it on a contrast card. The learner can retire that pair by choosing correctly on two distinct local days. Confusing the pair again can reopen it. This lets a word keep its recall schedule while a particular choice exercise stops appearing. [Contrast replay](../../contrast.ts)

## Read checks, reminders and open work

Direct retrieval, read checks, open writing, lessons, vocabulary refreshes and light reminders compete in the same pass. The tutor can group related candidates into one intention. The worker prepares selected openings outside the learner's deck. It checks the generated card and any paired first recall before publishing them. A preparation gap leaves an inspectable reason on the plan. [Comparison and audit](../practice-curation.md#following-a-decision-back-from-practice) · [Worker](../../curation-worker.ts) · [Card preparation](../../journal.ts)

```mermaid
flowchart TD
    F["curation-pool.ts · collectCuration<br/>evidence and prior decisions"] --> C["curation-report.ts · curate<br/>assess, group and order"]
    C --> D["curation-history.ts · appendPass<br/>members, revisions and decisions"]
    D -->|selected| Q["curation_preparations"]
    Q -->|next selection| G["journal.ts · preparePlan<br/>build, validate and recheck"]
    G -->|ready or deferred with reason| Q
    Q -->|ready cards in rank order| R["curation-worker.ts · takeReady<br/>fresh evidence and eligibility"]
    R -->|one opening| S["journal.ts · deal<br/>deck and serving record"]
    R -.->|low supply| G
```

- **Read check.** A sense can qualify through two distinct lookup sources or a recent non-correction lesson (last 14 learner-local days). Each reading, practice card, or Tutor or Talk message with a lookup contributes one source for that sense. Two lookups in different messages in one conversation count as two sources. Re-tapping the same sense in the same message counts once. Without a sense ID, lookup samples must agree on reading and meaning. The card uses the recorded meaning and an example when available. **Knew it** suppresses read checks and reminders for the form for seven local days. **Didn't know** can bring it back in a later session. The session caps read checks at three in the current deck's waking-day slice. [Lookup source counts](../../lookup-encounters.ts) · [Read-check selection and cooldown](../../read-checks.ts)
- **Reminder.** The tutor cites a teaching event covering this point. A reminder can revisit an expression, a pattern or a contrast. The return interval belongs to the piece, lookup group or taught focus. **Good reminder** sets three days and **I've got this** sets 21. The response writes a `reminder` event. Flags discount the relevant responses, and neither recognition path advances typed-recall graduation. [Reminder intervals](../../reminders.ts) · [Reminder and read-check events](../../journal.ts)

### Following through on open work

A completed lesson's first recall belongs to the same session. Practice usually serves two intervening cards. **Wrap up** parks unrelated cards and serves owed follow-ups before the summary. When material runs out the remaining cards can also come closer together. Leaving the app preserves the deck, including a wrap-up in progress.

`openWork` matches a first recall by lesson form and a reserved follow-up or retry by card ID. A skipped lesson form owes no recall. The lesson event can supply the paired cue after a restart. Older lessons without a cue can require background generation to close their existing obligation. [Session obligations](../../session.ts) · [Correction lessons](../../noticed-lessons.ts)

```mermaid
flowchart TD
    D["practice_state.practice<br/>session deck"] -->|completed prefix| W["session.ts · openWork"]
    W --> C["scheduleReserved and placeCorrectionRecall<br/>owed retries and paired work"]
    W --> L["journal.ts · owedRecall<br/>first recall for a taught form"]
    Q["practice_state.pending<br/>explicit requests"] --> N["journal.ts · nextQueued"]
    C --> S["journal.ts · deal"]
    L --> S
    N --> S
    S -->|discretionary opening only| R["curation-worker.ts · takeReady"]
    R --> A["practice_state and curation_servings"]
    S -->|existing work| A
```

Each assignment records the rule or decision that supplied the card. **Past mistakes** draws on earlier misses in `practice_attempts`. With no eligible prepared opening and no work remaining, Daily mix ends. A later comparison can replenish the pool. [Trace a session](../../RUNBOOK.md#trace-practice-curation)
