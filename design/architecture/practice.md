# From an encounter to a practice card

Trace a card from stored evidence through admission, eligibility and assignment. See the [architecture overview](../../ARCHITECTURE.md) for the surrounding system and the [learning model](../../MODEL.md) for what each attempt counts toward.

## The learning record

[Journal actions](../../src/journal.ts) commit events with the corresponding state change. Use these keys to trace a card through the [record schema](../../src/storage/record.ts).

| Table | How to follow a record |
| --- | --- |
| `events` | Replay in `seq` order. A recall's `ref` is a card ID. Read the submission from `text`, cue and grade from `context_json`, and intended forms from `targets_json`. A flag's `ref` is the answer event ID. |
| `judgments` | Join `event_id` to `events.id`. Each row has its own ID, time, source and JSON body. A grade and a [tutor interpretation](tutor.md#typed-recall-and-the-answer-evidence-ledger) can cite the same submission. |
| `targets` | Match the unique `form` to event forms or referenced material. The row carries origin, kind, gloss, pinyin and any hosted summary or attributed correction. |

[Chat checks](../../src/tutor/chat-notices.ts) use a deadline on each new chat event. The latest send in each thread sets the five-minute wait. On restart the worker reconstructs pending stretches from events, reflections and judgments. Hosted accounts park until the earliest outstanding deadline or other scheduled work. One atomic write attaches results to the original turns. The last turn identifies the batch for daily accounting. A reflection keeps its turn IDs so its private notice can exclude completed checks even if a call was in flight.

The [notice worker](../../src/tutor/situations/notice.ts) can append judgments after a reflection, question, annotation or open answer. For a margin question, the event separates the learner’s words (`text`), selection (`respondingTo`) and reply (`tutorSaid`). Plain notes and older questions have no recorded reply on the event. Earlier judgments still count.

[Reader decisions](reader.md#catalog-growth-and-learner-evidence) enter practice through lookup summaries. The ledger uses separate files locally and the [`lookups` table](../../hosted/storage/migrations/002_domain.sql) on the hosted service.

## Admission and rejudge

[Admission](../../src/intake/admission.ts) sends `admit-v3` the prepared forms and senses, request, clarification, save intent and independent encounters. The [judge](../../src/tutor/situations/admit.ts) returns a decision and reason per form in input order. [`practiceAdmission`](../../src/journal.ts) combines two paths.

- **Intake.** Use the latest completed admission judgment per event. A grant
  from any event suffices. Legacy saves retain their grant until rejudged.
- **Lookups.** Before comparison, [lookup admission](../../src/intake/lookup-admission.ts)
  reviews up to three groups with at least two gestures each, keyed by form
  and accepted sense ID (possibly null). Both gestures can come from one
  reading. `storeLookupReview` appends the encounter and decision to
  `lookup_admissions` without an intake event and upserts admitted targets.
  A positive judgment can survive more taps on the same sense while
  its original support remains available.

An active withdrawal overrides both paths until undo or a later explicit save. Losing the last grant retires the form and clears queued and owed work while preserving attempts.

[`npm run journal:rejudge`](../../RUNBOOK.md#rejudge-saved-words) previews gains, losses and failures for legacy saves, explicit requests, asks with current or previously assessed lookup evidence, and one lookup batch. With `--apply`, [`appendPlan`](../../src/tools/admission-rerun.ts) rechecks the snapshot fingerprint, appends results and invalidates practice in one transaction. A failed judgment preserves the previous completed decision on that evidence.

## Eligibility, lifecycle and contrasts

```mermaid
flowchart TD
    E["Events and judgments"] --> S["src/practice/priority.ts · signalsFrom"]
    S --> L["src/practice/lifecycle.ts · lifecycle"]
    S --> C["src/practice/contrast.ts · contrastHistory"]
    E -->|choice options| C
    S --> T["src/practice/priority.ts · targetStates"]
    L --> T
    C --> T
    A["Targets, grants and exclusions"] --> T
    T --> P["src/practice/curation-pool.ts · collectCuration"]
    T --> R["src/journal.ts · reviews"]
    H["Teaching excerpts, encounters and writing material"] --> P
```

[Priority](../../src/practice/priority.ts) derives signals from bounded grades, lessons and the latest successful notices, excluding flagged answers. [Lifecycle replay](../../src/practice/lifecycle.ts) uses the lesson's assigned [graduation intervals](../../MODEL.md#recall-and-graduation). A correct typed recall on or after its due day advances the schedule. A miss on recall or choice resets it. Due dates use [local calendar days](../../src/practice/day.ts).

[Contrast replay](../../src/practice/contrast.ts) tracks each directional pair separately. Repeated misses or a slip followed by a bounded exercise can enable choice. Correct choices on two distinct local days retire a pair. Substituting that competitor again reopens it. Settling still requires typed recall.

On upgrade the journal records the last event sequence in `record_meta` as
`comparison_recall_after`. Replay can use earlier days, but only a choice
after that boundary can earn a [one-time recall](../../MODEL.md#typed-recall-and-choice).
For targets without a vocabulary policy, the earliest eligible retirement
supplies the due date and choice event ID. The schedule decision and card
keep that ID so the worker and deck can recheck them against replay. The
graded opening records it as `comparisonEvent`. Correct recalls on retries
and in saved **Past mistakes** attempts can earn recall credit. Misses on
those attempts cannot settle a later comparison review.

[Contrast lessons](../practice-curation.md#contrast-lessons) have their own
pair on the lesson and answer events. Both leave the vocabulary target list
empty. The lesson's teaching receipt names both forms. A `knownContrast`
event suppresses that pair in either order even if a directional comparison
is open. Explicit learner requests can still use it.

The [collector](../../src/practice/curation-pool.ts) combines these states with [confirmed teaching](../../src/practice/teaching-events.ts) and other evidence. The [practice list](../../src/practice/curation-eligibility.ts) keeps unpractised subjects, later mistakes and explicit requests. Preparation reserves each subject until the card is shown or retired. The [comparison](../../src/practice/curation-report.ts) proposes additions within [available space](../practice-curation.md#background-comparison-local-serving). The numeric `journal:priority` ranking is diagnostic only.

Before [`appendPass`](../../src/practice/curation-history.ts) records decisions, the [worker](../../src/practice/curation-worker.ts) checks discretionary selections with the same [`supportedIntroduction`](../../src/journal.ts) rules used in preparation. For example, a lookup and a learner’s line can motivate a direct contrast without supplying a practice target. The worker records that group as deferred, keeps the tutor’s rationale, and supplies the journal’s reason as `prior.infeasibilityReason` on each returning member. The remaining selections keep their relative order. Withdrawal, lost support or a changed sense can retire a selection during comparison or writing. More activity alone leaves valid plans in place.

[`preparePlan`](../../src/journal.ts) checks the introduction again and builds the selected card and any paired recall outside the deck. The worker also takes due recalls directly from target states and publishes [local schedule decisions](../practice-curation.md#scheduled-reviews) into the same pool. The worker retries a content rejection once with feedback and records deferral reasons. See the [curation design](../practice-curation.md) for preparation and recovery.

An explicit request enters comparison under its learner event. The [collector](../../src/practice/curation-pool.ts) supplies the aim as `learnerRequest` and links the original message and source through the evidence. [`honorRequests`](../../src/practice/curation-report.ts) selects the request even if the tutor omits it or groups it with another candidate. Publication links the request to that preparation. Further passes leave the preparation and its grouped evidence together. A failed comparison leaves the request available for the next pass.

When no established target supports the requested comparison or pattern, [practiceGen](../../src/tutor/situations/practice.ts) can write a recall or choice directly from the request. Open writing is [paused by default](../../MODEL.md#recognition-and-open-writing). The writer receives the message and aim in `learnerRequests`, the original passage or discussion in `encounter`, and the plan in `focus`. Eligibility, cue checks and the single content retry still apply. An unsuccessful preparation ends the request and records its name in the internal activity log.

New cards mark `sourceIsEncounter` and store the original encounter in `source`, or an empty string when none is available. Feedback, Show me, observations and follow-ups use only marked sources. Older cards keep their stored text. Session skips and writing counts use the selection key independently of the card text.

## Read checks and open work

**Read checks** require two [distinct lookup sources](../../src/reading/lookup-encounters.ts) for a sense or a vocabulary lesson within the last 14 local calendar days. Each reading, practice card or individual Tutor or chat message counts once. Without a sense ID, lookup samples must agree on reading and meaning. [Selection](../../src/practice/read-checks.ts) offers the tutor each eligible open sense with a matching example when available. **Knew it** suppresses checks for that sense for seven local days, including after a new mistake. Older responses without a meaning cool the whole spelling. Expiry alone never reopens the subject. **Didn't know** adds no cooldown. A flag discounts the response. Daily mix allows up to three checks in the current deck per waking day.

**Earlier reminders.** On startup the [journal](../../src/journal.ts) removes unanswered reminders from the deck and queue. In the same transaction the [worker](../../src/practice/curation-worker.ts) retires ready and unfinished reminders. Unanswered requests return to comparison without a failure notice. [Practice history](../../src/practice/practice.ts) counts unflagged past responses as exposure to the expressions shown. They carry no recall credit.

### Counting active practice

The [browser clock](../../public/practice-clock.js) tracks one continuous stretch of focused practice at a time, including feedback, preparation waits and the Tutor beside a card. It sends the growing interval every five seconds and on pause. The `X-Practice-Interval` header keeps the action body identical on retries. A lost final message can cost the last few seconds.

The [server](../../src/practice/practice-time.ts) clips the start to the current session, rejects future endpoints and merges overlaps from retries and other tabs. Only newly covered time increases `session.spent`. The [daily credits](../practice-storage.md#the-practice-slice) split at local 4 a.m.

### Following through on open work

[`openWork`](../../src/practice/session.ts) scans the completed deck prefix. Reserved follow-ups and retries match by card ID. An unreserved first recall matches by lesson form unless skipped. [Correction and contrast lessons](../../src/practice/noticed-lessons.ts) reconstruct waiting recalls and quizzes from events across sessions. Two intervening cards normally separate each pair. Wrap up and exhaustion can shorten the gap.

On **Wrap up**, [the journal](../../src/journal.ts) saves the unanswered card’s ID in `session.releasedCardId` and keeps its original `shownAt`. This preserves the draft and identifies the showing that an answer belongs to. A scheduled review stays assigned. The scheduler leaves that card in front even if a background recall arrives or the journal restarts. Finishing or skipping clears the ID before the scheduler selects outstanding follow-ups. Unseen, unrelated cards stay parked. From feedback, Wrap up completes the card immediately.

For a long recall miss, [feedback](../../src/tutor/situations/feedback.ts) can return
one or two clozes in `callback.parts`. Each expression must occur in the
reference and reply. A malformed proposal drops out before scheduling.
[`applyRetryChoice`](../../src/journal.ts) checks the current deck before a
`focus` decision releases the full retry. An unavailable proposal falls
back to `keep`. With an explicit `keep`, an expression already covered by
the retry needs no duplicate reservation. The opener stores the new cards
in `followUp` and, when needed, `secondFollowUp`. Each has its own card ID
and callback event. The source answer and form identify the individual
Skip controls. The session tests cover [restart and dismissal](../../src/practice/phrase-parts.test.ts).

[Daily mix](../../src/journal.ts) keeps the current card. When a slot opens, `deal` places ready reservations and prepared lesson follow-ups, then checks `nextQueued` and `owedRecall`. A due first recall takes precedence over requested practice. Usable pending exercises keep their original IDs. A [copied passage or list of answers](../../src/practice/cue-content.ts) disqualifies an unseen exercise, including a lesson’s paired cue. The background writer can supply a fresh exercise for work already owed. Read checks drop unsuitable context at presentation. The lesson event can restore its cue. Older lessons without one can require background generation.

[`takeReady`](../../src/practice/curation-worker.ts) checks ready requests first, then alternates eligible scheduled openings with tutor picks by batch age and then rank. Assignment binds the card to the deck. A request whose card disappears unseen returns to comparison. `planGap` checks validity. `planHold` checks cooldowns, duplicates and deck limits. Only one lesson can await its first recall or quiz. The scheduled review limit is roughly half the cards in the current deck for this waking day. With no eligible opening, Daily mix finishes outstanding work and stops.

[`curation_servings`](../practice-curation.md#following-a-decision-back-from-practice) records the assignment reason, decision when applicable and bypassed plans. Earlier assignments can carry the **Past mistakes** reason. [Trace a session](../../RUNBOOK.md#trace-practice-curation)

### Opening a saved answer

Tutor links use `#practice/attempt/<id>`. The browser reads the specific
attempt through `GET /api/practice/attempt?attemptId=<id>` and renders its saved
card, answer and feedback. The deck stays in place and the practice clock
pauses while the answer is open.
The displayed attempt supplies the context for **Ask**, flagging and
[developer notes](../../RUNBOOK.md#collect-developer-notes). The return link
leads to the active card or session summary.
