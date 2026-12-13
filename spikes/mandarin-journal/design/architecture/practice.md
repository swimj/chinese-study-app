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

For an event, the latest completed admission counts. Any qualifying encounter can grant the form. A new Daily mix can also review up to three groups with at least two independent lookup gestures for the same form and accepted sense ID (including a group for an unknown ID). Two gestures can come from one reading. These reviews have no intake event, so `storeLookupReview` appends to `lookup_admissions` and upserts a target on admission. A lookup judgment counts while the evidence it assessed still matches. [Lookup candidates and outcomes](../../lookup-admission.ts) · [Practice admission](../../journal.ts)

`npm run journal:rejudge` previews what would gain or lose admission. It reconstructs legacy saves and eligible stored requests, including deliberate saves and asks supported by current or previously assessed lookup evidence. It also considers one batch of lookup candidates. With `--apply` it checks that the evidence still matches its starting snapshot, then atomically appends the results and invalidates practice. A failed judgment preserves an earlier completed judgment on the same evidence. Losing the last grant on rejudge retires the form, including queued work, while its attempts remain in history. A learner withdrawal takes precedence until undone or reopened by a later explicit save. [Rerun implementation](../../admission-rerun.ts) · [Rejudge scope and procedure](../../RUNBOOK.md#rejudge-saved-words)

```mermaid
flowchart LR
    A["admission-rerun.ts<br/>readSnapshot"] --> B["rejudgeAdmissions<br/>judge with admit-v3"]
    B --> P["Dry run<br/>report gains, losses and failures"]
    B -->|with --apply| W["appendPlan<br/>recheck fingerprint, append decisions"]
```

## Priority, lifecycle and contrasts

When Daily mix needs a card, `practiceInputs` gathers the evidence relevant to that choice. Priority ranks due recalls, observed weaknesses and eligible new lessons. It uses the learner's dated signals and discounts older evidence. A flag discounts the named answer. A saved target row alone says little about which card to show next. [Priority signals and ranking](../../priority.ts) · [Card selection](../../journal.ts)

```mermaid
flowchart TD
    E["events + judgments"] --> S["priority.ts · signalsFrom<br/>misses, uses, lessons and bounded grades"]
    S --> L["lifecycle.ts · lifecycle<br/>first recall, settling, graduation, check-up"]
    S --> C["contrast.ts · contrastsFrom<br/>target and competing form"]
    S --> R["priority.ts · rank"]
    L --> R
    E -->|original choice events| C
    C --> R
    T["targets + current grants"] --> R
    R --> J["journal.ts · prioritySources<br/>lesson, typed recall or contrast choice"]
```

A completed lesson records its assigned graduation policy. Replaying later outcomes gives the first recall, subsequent due days, graduation and a check-up 14 learner-local days later. A correct typed recall on or after its scheduled day advances settling. A correct choice supplies recognition only. A miss can reset the schedule or reopen a graduated word. The due dates use local calendar days. The new-word allowance and practice-time target use a waking day beginning at 4 a.m. [Lifecycle replay](../../lifecycle.ts) · [Day boundaries](../../day.ts)

A contrast is directional. For a target and a particular competing form, the journal looks for evidence such as repeatedly typing that competitor or choosing it on a contrast card. The learner can retire that pair by choosing correctly on two distinct local days. Confusing the pair again can reopen it. This lets a word keep its recall schedule while a particular choice exercise stops appearing. [Contrast replay](../../contrast.ts)

## Read checks, reminders and open work

Daily mix first makes room for owed or prepared cards and ranked work. When those leave room, it can offer a read check, then draw on fresh journal material such as a passage, Talk turn or triaged note. A reminder can fill a slot when that material is exhausted, repeats or yields no usable exercise. The practice worker turns the selected source into a card. Read checks and reminders are built locally. Lessons and fresh exercises use tutor situations. For Past mistakes, the journal instead replays eligible earlier misses from `practice_attempts`. [Daily mix and missed exercises](../../journal.ts)

```mermaid
flowchart TD
    E["lookup-encounters.ts + lesson events"] --> C["read-checks.ts<br/>recognize meaning"]
    P["Saved pieces, lookup outcomes<br/>reminders.ts · reminderDays"] --> R["journal.ts · nextReminder"]
    C --> N["journal.ts · nextSource"]
    R --> N
    M["journal.ts · practiceSources<br/>Talk, reading, Tutor, external notes"] --> N
    N --> G["journal.ts · generateCard"]
    G --> D["practice_state.practice<br/>Daily mix deck"]
```

- **Read check.** A sense can qualify through two distinct lookup sources or a recent non-correction lesson (last 14 learner-local days). Each reading, practice card, or Tutor or Talk message with a lookup contributes one source for that sense. Two lookups in different messages in one conversation count as two sources. Re-tapping the same sense in the same message counts once. Without a sense ID, lookup samples must agree on reading and meaning. The card uses the recorded meaning and an example when available. **Knew it** suppresses read checks and reminders for the form for seven local days. **Didn't know** can bring it back in a later session. The selector caps read checks at three in the current deck's waking-day slice. [Lookup source counts](../../lookup-encounters.ts) · [Read-check selection and cooldown](../../read-checks.ts)
- **Reminder.** A saved word with a meaning, or a lookup judged suitable for recognition only, can supply a local card. The return interval belongs to the saved piece or lookup group. **Good reminder** sets three days and **I've got this** sets 21. The response writes a `reminder` event. Flags discount the relevant responses, and neither recognition path advances typed-recall graduation. [Reminder intervals](../../reminders.ts) · [Reminder and read-check events](../../journal.ts)

### Following through on open work

A completed lesson's first recall belongs to the same session. Practice usually serves two intervening cards. **Wrap up** parks unrelated cards and serves owed follow-ups before the summary. If preparation stops or material runs out, the remaining cards can also come closer together. Leaving the app preserves the deck, including a wrap-up in progress.

`openWork` matches a generated first recall by its lesson form and a reserved follow-up or retry by card ID. A skipped lesson form owes no recall. Noticed corrections keep the prepared cue in the lesson event. On **Wrap up**, the journal adds eligible cues from completed lessons to the deck before checking whether the session can end. A lesson that needs generation keeps wrap-up waiting. If the tutor exhausts its sources, the session can end with that cue unavailable. [Session obligations](../../session.ts) · [Correction lessons](../../noticed-lessons.ts)

```mermaid
flowchart TD
    D["practice_state.practice<br/>session deck"] -->|completed prefix| W["session.ts · openWork"]
    D -->|reserved retry or follow-up| C["session.ts · scheduleReserved<br/>place matching card"]
    W -->|lesson owes first recall| L["journal.ts · nextSource<br/>supply first recall for form"]
    Q["practice_state.pending<br/>prepared exercises"] --> N["journal.ts · nextQueued"]
    C --> A["Daily mix deck in practice_state"]
    L --> A
    N --> A
```
