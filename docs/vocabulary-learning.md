# Vocabulary learning implementation

This guide describes how the Mandarin vocabulary runtime realizes the
[product contract](../SPECS/vocabulary-learning.md) and
[architecture contract](../SPECS/vocabulary-architecture.md). It owns persistence,
selection, session execution, background preparation, and compatibility mechanisms.
Its implementation policies and measured limits describe current code.

For presentation and input behavior, use [Vocabulary study UI](implementation/vocabulary-ui.md).
For model-call stages and publication fences, use the
[content-improvement pipeline](implementation/vocabulary-content-improvement.md).
The [operator workflow](operator-panel.md#content-improvement-workflow) explains
review and application; the [migration notes](ops/migration-notes.md#adaptive-vocabulary-cutover)
record the cutover. The [first delivery plan](../notes/active/2026-10-16-vocabulary-first-deliverable-plan.md)
retains design rationale and original conversion scope.

**Reactions** are learner input about exercises: helpfulness ratings, dissatisfaction,
and comments. **Feedback** is the app's read-only teaching response to the learner.
Improvement assesses reactions as evidence, including concerns beyond its stated
quality principles. It can reject mistaken claims or requested remedies, and a
personal preference can justify another option without making the original bad.

Application helpers and model inputs use reaction terminology. Protocol v1 keeps
the historical `feedback` action/command and payload field, the `feedback` and
`effectiveFeedback` fields in frozen encounter evidence, and the `learner_feedback`
storage table. These compatibility spellings preserve log replay and retry
identity; they represent reactions. The separate `learner_feedback` job and
`/api/vocabulary/feedback` routes produce and expose app-generated feedback.

## One study write path

```mermaid
flowchart LR
  UI[Study controls] --> Commands[Validated commands]
  Commands --> Log[Session actions and exact encounters]
  Log --> Projection[Session projection]
  Projection --> UI
  Log --> Closure[Completion boundary and atomic effects]
  Closure --> State[Learner modes and schedules]
  Closure --> Feedback[Private lessons]
  Closure --> Repair[Internal repair cases]
  Closure --> Connections[Connections queue]
  Repair --> Operator[Preview and manual approval]
  Operator --> Content[Current shared or private content]
  Content --> Start[Start freezes payload]
  Start --> Commands
```

`server/vocabulary/study.ts` freezes ready material at Start and turns trusted commands
into ordered actions. `src/domain/vocabulary-session.ts` derives the live state
and final report. `server/db/vocabulary-sessions.ts` enforces ownership, retry
identity, snapshots, completion fencing, and atomic learning effects. HTTP clients
cannot submit their own grades, arbitrary encounter snapshots, or learner IDs.

`useVocabularyStudy` retains its controller at the app level across navigation.
A volatile ordered queue sends interactions incrementally while reveal content
is visible. Failed work keeps the same client ID for retry; Next and finalization
wait for outstanding saves. Pending/failed completion is recoverable, while active
session restoration after reload is unsupported. Cancellation and resume form a
single frontend transition so an automatic staging effect cannot race them.

## Retained session payload and hot-path work

While a session is open or finalizing, its `vocabulary_sessions.context_json` freezes the versioned payload at Start, including
lexical facts, reachable exercise pools for admitted words, selected pure cues,
and complete encounter templates with answer and reveal facts. Unstudied words
retain teaching plus Solidify general material for More after teaching completion.
Solidify retains its priming introduction and general pool; Practice and Maintain
retain their own general pools. Automatic graduation applies at closure. The
player selects dynamically within those pools as the learner answers, skips,
requests More or undoes an action.
Teaching recognition rotates examples within its retained source. Publication,
edits, retirement, deactivation and external skill or proxy changes affect
subsequent sessions; admission to a new session does not guarantee an exercise
will be shown. Account and private-content access checks remain live. The current
card's personal notes remain a separate indexed learner lookup.

Presentation validation compares accepted-answer forms with the retained content
version as sets of exact strings: order and duplicate entries do not change
membership. Grading criteria and source material must still match exactly. This
comparison preserves the frozen snapshot and its display order.

The session owns the single frozen context used during study and finalization.
Each completion revision records the last acknowledged action number, active
duration and report. Closure reads the session context and replays its immutable
action log in order through that number. If the learner cancels, resumes and
finishes again, each revision still identifies the actions it saw.
Each dispatch references its same-learner, same-session closed revision. Reflection
reads the revision’s report after claiming the dispatch. Reconciliation checks
the revision’s actions and report and the retained session context for affected content.

Successful closure discards the exercise pools and unused encounter templates in
the same transaction that saves the final report and applies learning effects.
Pending, failed, and cancelled completion attempts leave the full repertoire
available to resume or retry. Closed history retains the action log, including
skips and Undo, exact served encounter snapshots, frozen word labels when
available, and session settings. Historical reads return the saved completion
report. The set of alternative exercises available to the selector at Start is
discarded on closure.

A connection-scoped cache holds at most 64 session runtimes, keyed by learner
and session. SQLite remains authoritative. Every access probes session ownership,
status and the latest indexed action sequence/identity. A mismatch, eviction or
new connection reloads the context and log. Crossing the closure boundary also
invalidates the cached active repertoire, including after a transaction rollback. Including action
identity detects rolled-back writes replaced at the same sequence. Cached values
are frozen so callers cannot mutate durable authority through shared references.

Ordinary appends validate the served version/access and response, write the log
and related evidence transactionally, then advance the projection using only new
actions. The next exercise is selected from the payload. Responses omit the
unserved repertoire. Existing sessions without a payload cannot continue study;
their evidence and completion records remain readable. The payload format was introduced without a schema migration. Compatibility is
determined by payload presence; an older active session without one cannot resume.

This focused implementation still copies and scans in-memory session evidence
and returns full action/encounter history. Undo and completion replay the log;
a cold cache replays once for a session that can still change. These costs grow with session length. It removes
live content discovery and repeated database history reads, without claiming
constant total work for an indefinitely long session.

A local synthetic benchmark (one word, repeated Next, in-memory SQLite, five
samples per checkpoint) measured the retained limits below. This excludes HTTP,
authentication, disk latency and hosted contention; it is not a production SLA.

| Encounters / actions | Median Next | Median JSON serialization | Response size |
| --- | --- | --- | --- |
| 15 / 29 | 0.41 ms | 0.15 ms | 30 KB |
| 105 / 209 | 0.85 ms | 1.10 ms | 197 KB |
| 505 / 1009 | 1.42 ms | 5.21 ms | 940 KB |

Run `RUN_SESSION_BENCHMARK=1 node --import tsx --test --test-name-pattern='measure retained-session' tests/vocabulary-study.test.ts`
to repeat the experiment. Regression tests also inspect SQL to ensure warm
progression does not reload context/history or query live content pools, rather
than relying on timing thresholds that vary by machine.

See the [state ownership](diagrams/vocabulary-session-state.svg),
[transition work](diagrams/vocabulary-session-transitions.svg), and
[content improvement](diagrams/vocabulary-session-improvement.svg) diagrams.

## Content identity and eligibility

`vocabulary-content.ts` owns complete current content and immutable full history,
including initial and current versions. Update preserves identity; replacement
creates a new identity and retires the predecessor atomically. Expected versions
reject stale changes. Session composition captures authored versions and current
identity-level sense mappings. Later serving uses that retained material.

`sense-readiness.ts` distinguishes an unestablished catalog from an established
catalog with zero active senses. The latter is a valid result and does not call
the inventory provider again. `sense-inventory-contract.ts` accepts an empty
`senses` array; readiness establishes the catalog and resolves unknown useful
defaults to `[]`. A fresh nonempty inventory leaves unknown defaults for Decisions to initialize
when needed. If Decisions selects no senses, its recommendation goes to operator review.

`server/db/vocabulary-sense-eligibility.ts` supplies the shared empty-inventory
check that excludes those words from new session admission and from ordinary and pure-cue accepted answers.
It applies before capacity allocation and when retaining the session's content.
Stash membership, learner scheduling and historical content are not deleted.
Existing session payloads keep their pinned material. The learner interface has
no dedicated explanation or customization flow for this state.

`content_words` describes targets and contextual relationships. Accepted-answer
membership is separate; an answer word must also have a content relationship.
General selectors exclude teaching. Maintain prefers current curated versions;
a shared dictionary baseline is an explicit fallback when curated material is
unavailable, not a claim of curation. Its learner-independent identity is reused
across learners. Migrated legacy identities retain their original controls;
composition excludes duplicate stock fallback copies. Eligible authored word-specific
production excludes previously stored dictionary baselines from the composed
repertoire. Sense mapping and curation changes emit
transactional retained events.

`src/domain/production-proxy.ts` owns the shared proxy decision and the usable
targeted-cue exception. `server/vocabulary/production-coverage.ts` reads accepted-answer membership and
the current targeted repertoire to apply that policy.
`review-selection.ts` applies it before objective ranking and session capacity;
`study.ts` also filters definition fallback when composing Practice or Maintain pools,
including baselines already stored as private content. A usable owned targeted
exercise remains eligible. Explicit prompt edits and replacements record authored
prompt provenance while retaining the dictionary source as ancestry; editing only
an explanation leaves fallback classification intact. This also applies to
single-improvement proposals that create an additional cue from a fallback.
The predicate reads current vocabulary content rather
than the retained legacy publication tables, so subsequent repairs affect it.
Pure-cue due dates and learner deactivation do not change shared proxy coverage.
The [selection contract](../SPECS/vocabulary-learning.md#learner-mode-and-selection)
defines its boundaries with suppression, recognition and Solidify.

## Learner state and composition

`vocabulary-learners.ts` owns word modes, stash membership, dismissal, and separate
scheduler records. Mode changes preserve schedules. Both timed and untimed Start
read only recognition and production objectives when ranking review words. An
overdue contrast schedule therefore contributes no review priority or pressing
status. New general exercise pools exclude contrast cards. Sessions that already
selected contrast use their frozen pool and apply the usual contrast schedule at
closure. Pure cues retain independent learner schedules. Learner reactions do not
implicitly deactivate an exercise.

Practice/Maintain composition reads existing learner-owned production skill enablement and
relevance records. At composition, production relevance `suppressed` excludes
individual-word production, including authored exercises, despite the legacy command name
`suppress_definition_production`. This is the intended skill-level meaning in
the vocabulary runtime. Mode changes, refresh and content repair leave that flag
intact. Pure-cue adoption and selection require at least one unsuppressed eligible
member; other suppressed members remain accepted answers. Recognition has its
own eligibility. The initial vocabulary UI and operator proposals do
not expose suppression or its reversal.

New teaching and Solidify use fixed recognition and production directions, regardless
of review skill enablement or relevance. Solidify freezes both in `solidifySkills`
at session start; daily coverage and automatic graduation require both directions.
Content validity, reconciliation, and availability checks still apply. Familiar
priming uses the last completed introduction when the learner has a source on
record and it is still eligible. Older records without a source use default
introduction material. Priming uses a
[separate reveal sequence](implementation/vocabulary-ui.md#introduction-and-warmup).
Previously retained sessions keep their recorded skill subset and coverage rules;
see the [retained payload](#retained-session-payload-and-hot-path-work).

Initial policies are deliberately simple: ordinary Solidify covering is daily,
Practice uses spacing and shortens after a lapse, Maintain receives temporary
refresh after a lapse. Three consecutive clean covered Solidify sessions recommend
Practice; initial teaching does not count. Clean means successful general recognition
and production recall, coverage, and no effective rejection. The recommendation is shown in the
summary and applied at finalization unless the learner chooses otherwise. Covered
Solidify work becomes eligible on the next UTC day; extra practice within the same
session does not add another qualifying session. Uncovered work remains eligible.

An explicit Solidify choice, including choosing the current mode, persists
`learner_words.automatic_promotion_paused`. That word stays in Solidify until the
learner manually changes mode. Choosing another mode clears the pause. Closed
summary and word-panel choices apply immediately to future sessions. The pause
is frozen into session context,
and a newer external choice takes precedence when an older session closes.
Automatic Maintain is disabled. Refresh gives a bounded three-day priority window.
These are versioned policy choices, not claims of measured mastery.

The reducer implements these requirements from the product contract:

| Mode | Ordinary completion |
| --- | --- |
| Unstudied / teaching | Introduction and three consecutive successes per skill, recognition and production. A rejection resets only that skill's streak. |
| Solidify | Warmup, then successful recognition and production. |
| Practice / Maintain | One selected due skill per word; first success completes it, or three consecutive successes after a rejection. |

Explicit Enough also covers learned words without granting successful recall.
Teaching, recognition, production and Solidify
warmups rotate across words: the selector aims for two intervening presentations
before returning to a word, shortening the gap when fewer candidates remain.
New-word admission still respects the introduction composition settings; finishing
only selects already admitted work. The effective presentation log determines
rotation. The frozen context records each review word's `selectedSkill` and a
`reviewOrder` containing word and independent pure-cue entries. Pure cues interleave
with word exercises and use the same first-success / three-after-rejection rule;
their coverage never becomes word credit. Pure-cue admission reads the learner's
scheduling columns, keeps only due rechecks and cues with a routine role (a due
fragile cue, or a strong cue that won today's roll), checks content eligibility and
reconciliation for those cues only, selects, then hydrates the chosen cues during
composition. The session freezes their content before play begins.

Untimed composition retains the shared 1,000-item cap and 50/30/20 review/learning/new
bucket weights, mapped to Practice/Maintain, Solidify, and Unstudied. Unused bucket
capacity is redistributed. Review selects the most urgent eligible skill for each
word and updates only the exercised skill at closure. Its first read is one range
of the learner's due-time indexes (`review_due_at`, see the
[database map](server-db.md#review-scheduling-columns-and-due-times)); the rows read
then pass mode, enablement, relevance, recency-guard and sense-eligibility checks,
and ranking happens in memory before content-dependent eligibility checks. Solidify checks its recall directions independently.
Completed review assessment
also applies the shared six-hour word recency guard, preventing another due skill
from immediately bringing that word back. Production lapses shorten its interval
to six hours; Maintain retains its temporary-refresh policy.

Clean Practice/Maintain word-skill recall uses
`(interval + max(0, elapsed - interval) / 2) × ease`, rounded up to hours before
the existing ±1-hour jitter. A four-day interval recalled after twelve days at
2.5 ease therefore earns about twenty days. Elapsed time runs from that skill's
stored last-study timestamp to its first effective response in the session;
help-used responses earn no extra elapsed credit. Failures still reset to six
hours, and no-response coverage grants no recall credit. The policy applies to
production, recognition and contextual selection, including Maintain review,
but not Solidify or independent pure cues.

Session closure sets a word-skill's scheduling clock from the latest effective
response, preserving a newer stored timestamp when an older session closes.
[Unfair-lapse compensation](#feedback-and-scheduling-compensation) can restore
the production clock independently of the attempt log. Older schedules can
still contain finalization timestamps. Due dates and the shared recency guard
use finalization time, so delayed finalization and retries cannot increase the
elapsed retention credit.

### Start and admission

Home does not compose a session before Start, so it shows no prospective ready
count; Start is available as soon as Home renders. Start composes and admits in
one request, consuming reserve readiness hints and existing cue schedules
without reconciling or waking preparation, and seeds its pure-cue draw from the
new session identity. When nothing is ready, Start creates no session and
returns a reason: replacement content or new-word introductions still being
prepared, or no ready material. Pressing Start again is the retry.

Home's active-time section shows Today and 3-/7-day averages from consecutive UTC
daily totals, including zero-activity days. Unmeasured sessions are disclosed and
never filled with estimated durations.

### Timed daily practice (prototype)

The `timed_sessions` service control, on by default, makes Start use the timed
paradigm from the [iterator prototype note](../notes/active/2026-11-11-timed-session-iterator-prototype.md).
A session keeps the paradigm it started under: Start freezes a `timed` context with
the local study day (04:00 boundary), the learner's `daily_study_minutes` (10, 20 or
30; default 20, recorded as `default` or `chosen`), the day's earlier active time,
the day active time at which this session wraps up, pressing keys, and each admitted
item's classic due date and prior-lapse flag. That context stays server-side; the
client receives only `timed` state (wrap-up, Study a little more, active time, note).

[Timed admission](../server/vocabulary/timed-admission.ts) caps each stream on its
own terms and shares no capacity between them. New words take ready reserve hints
up to the day's remaining quota; learning takes every eligible due Solidify word
with usable content. Review words and due fragile pure cues share one bound of
five items per minute of the session's allowance (`untilDayActiveMs - dayActiveMsAtStart`:
100 for a fresh 20-minute day, 25 for a five-minute entry into a spent day).

A review objective must pass its due-time and eligibility checks to enter the
ranking. For a studied objective, urgency is elapsed time since last study
divided by its interval; an objective without study history ranks first but
does not count toward Pressing. A due fragile cue's urgency is one plus elapsed
time past its due time divided by its interval. Review words rank by their
highest-ranked due objective; equal urgency keeps the review ranking's own tie
order, words ahead of cues.

A review word qualifies as Pressing if any studied due objective has urgency 2
or more (`PRESSING_OVERDUE_URGENCY`); a fragile cue needs both study history and
urgency 2 or more. Admission checks a word's due objectives in rank order and
uses the first with usable content, which can differ from the one that made it
Pressing. The walk skips unusable candidates and stops checking once the bound
is filled. Only admitted review words and fragile cues that meet the Pressing
threshold are frozen as `pressingKeys`.

Usable due strong-cue rechecks are placed first and do not count toward the
shared bound; due fragile-cue rechecks rank with the other fragile cues. Strong-cue
maintenance draws today's rolled cues with slots scaled to the admitted review
items. Untimed Start keeps the 1,000-item cap and 50/30/20 allocation.

The scheduled due-backlog report answers a different question from Start: how
much usable work is already due, regardless of what fits in one session. Its
Due Pressing count includes ready due Solidify words with usable content, and
usable fragile cues that meet the Pressing threshold. It counts each review
word once if one due objective meets the threshold and one due objective is
usable; these can be different objectives. The count is taken before session
limits and excludes Strong maintenance, separate Strong rechecks, and work
that becomes pressing only after it starts. It is neither a count of
`pressingKeys` nor a forecast of what will be served.

Selection treats Solidify words, any started item still owed work (teaching begun, a
missed review or pure cue) and items in `pressingKeys` as pressing. While any is
still available, a not-yet-started new word does not begin. Each appearance rests an
item for a seeded random 2–5 cards. Seven picks in ten choose at random among rested
pressing items (`server/vocabulary/timed-selection.ts`); the rest, and any pick with
no rested pressing item, choose uniformly at random among all rested items, pressing
included, whatever their kind. So a pressing item never has worse odds than an
ordinary one, even when pressing items outnumber the rest. If nothing is rested, the
item that has waited longest is served.
There is no top-up: when admitted work runs out before the allowance, the session
records `finish_for_now` without a source and completes. A new word admitted but
never reached stays an enrolled Unstudied record, uses none of the day's quota, and
can be admitted again.
Introduction order and spacing settings do not apply and the settings panel hides
them. Admitted new words that never start remain enrolled, hidden Unstudied records
and stay eligible for later admission.

Each Next carries the client's active time, accepted within wall-clock bounds and
never moving backward. When the day's active time reaches the threshold, Next
records `finish_for_now` with `source: "budget"`; open work finishes and nothing new
begins. Replay reads that action and never recomputes the client clock. After a
budget wrap-up, the summary offers Study a little more: `studyMore` records `resume`
with a new threshold five minutes of active time ahead. A fresh Start into a spent
day also runs at least five minutes. Timed sessions offer no manual finish,
wrapping-up banner, remaining count or Home item count.

Home shows the current Monday-to-Sunday week as a row of dots, filled on local
study days (the same 04:00 day key, from the browser's time zone) with a finished
session. A session counts from staging, so it fills today's dot during its Undo
window; a cancelled completion does not count. There is no count, streak or empty
day marking. In the timed paradigm, once today has a finished session, Start reads
Study a little more. Home requests only completion dates for the dots and Start label
through `GET /api/vocabulary/study-days`. The separate statistics endpoint also
includes UTC daily totals and legacy review summaries.

### Progress indicators

`GET /api/vocabulary/progress` (`server/db/vocabulary-progress.ts`) reads the
learner's closed vocabulary completions in staging order, plus feedback
judgments, and never writes learner state. Legacy review summaries do not count.
Units are items: a word skill (`recognition`, `production`, or
`contextual_selection` for contrast) or a pure cue. Only active vocabulary and
first productions count words.

- A countable encounter is general (not teaching or priming), presented, not
  skipped and answered. An item's attempt is its first countable encounter in a
  session, judged by the first effective response. Accepted without help is a
  success; rejected, or accepted with help, is a failure.
- A rejected production attempt that the latest succeeded feedback judgment lists
  as unfair is void; one without a succeeded judgment is pending. Both are left out
  of rates and reported as counts. A pronunciation rejection is always a failure.
  Recognition and contrast keep the live result.
- Rates need ten successes plus failures; below that the rate is null. Recognition,
  stickiness and transfer use held attempts (Practice or Maintain words, and pure
  cues). Recognition covers 30 days. Stickiness covers 90 days of attempts at least
  21 days after the item's previous attempt. Transfer covers 90 days of attempts on
  content the learner had never been shown, for a pure cue or an item already
  attempted on other content.
- Active vocabulary counts words with an accepted, unaided general production. A
  pure-cue answer names a word only when exactly one reveal word matches it. First
  productions list the 12 most recent, leaving out the learner's first 14 days.
- Efficiency groups words by the month their teaching completed and counts the
  sessions they appeared in as Unstudied or Solidify before first appearing as
  Practice or Maintain. A month needs five settled words for a median.
- Daily activity covers 14 local study days by staging time: distinct word items,
  distinct pure cues, and reported active time.

Progress derives compact facts from each immutable closed report on first use.
Each server process keeps up to 4 MiB of serialized facts per open database and
evicts the least recently used entries to stay within that budget. A restart
or eviction means the next request reconstructs the missing facts. Each request
checks current closed completions, applies current feedback judgments and time
windows, and looks up missing word labels only for displayed first productions.
The `vocabulary.progress.computed` log records total completions, full reports
read, UTF-8 report bytes read, and load and compute milliseconds.

Home shows these below Connections and What's New (`src/pages/HomeProgress.tsx`),
and the week's measured active time beside the dots. Progress loads separately
from the Start card. Home stays mounted when the learner switches panes, so its
loaded data and open controls are there on return. A fresh mount loads these metrics when Home first becomes visible. Returning from a study session refreshes progress, statistics, and
Connections. A failed progress request offers an explicit retry. The compact
layout (Connections expanded) hides progress and the study-week dots.

Closure reads no schedules and changes no learner state; an item left unstarted
is simply more overdue at the next Start. It fills `vocabulary_timed_session_records`:
session and day active time, extensions, whether the budget ended the session,
whether the new-word gate held, new words started, unstarted pressing keys and, per
served item, its class, classic due date, prior lapse and outcome. Unstarted pressing
keys are the admitted overdue items left unstarted, kept for reading how well the
threshold fits the day's time; selection never reads them. The summary's optional
line is saved to that record through its own endpoint and is never read by
selection. Abandoned sessions keep their last accepted active time in the day.

## Session actions and completion

During active wrap-up, “Complete everything due” records `resume` to return the
projection from `finishing` to `active`. The current encounter and prior progress
are retained; ordinary selection can serve unstarted words and pure cues from
the frozen composition. No new composition or learning effects are created by
this choice. Undo returns to wrap-up. If no eligible work remains, ordinary Next
reaches completion. The same action also serves summary cancellation, behind
the existing pending-revision and durable-closure fences.

The study controller flushes queued work and retrieves any pending or failed
prior completion before Start. It closes that completion before requesting a
new session. Failed closure leaves Start retryable and prevents the new session
request; this ordering is owned by `useVocabularyStudy`, not independently
performed by the server's session-creation function.

Recognition records learner self-assessment. Typed production compares normalized
input with the retained accepted-answer forms. When that comparison accepts the
written form, the learner can mark the attempt wrong before it is saved. The
server retains the matching text, a rejected outcome, and that pronunciation
self-assessment. A production self-assessment on any other written form is
rejected. Contrast validates a selected
served word identity against the retained correct-choice criteria. The server
verifies the outcome against the served assessment before retaining the response.

Before the answer is revealed, Try another way logs an `exercise_exclude` alongside the skipped encounter and
next presentation. Its content identity is excluded for the session, across
versions and manual revisits; Undo reverses the transition. Teaching and recognition
do not offer this control. Correct results offer continuation rather than Skip.
After a wrong answer, ordinary continuation rotates onward and leaves the failed
exercise available for a later retry; it does not exclude the exercise. Ordinary
Skip retains the possibility of a later retry.
When a learned word has no eligible remaining exercise, it is left unfinished
without new coverage; recognition is not repeated as a substitute for production.
Recognition self-ratings advance after saving, including successful save retries.
Production retains the answer reveal before continuation.

Selecting a covered word sends `requeue`, which records the existing `word_more`
transition without serving another exercise. The current encounter and input
remain in place; ordinary selection later interleaves the reopened work. Queued
words have disabled queue actions. The same command identity retries once;
a second queue request for already open work returns a conflict. Undo reverses
the reopening while retaining coverage evidence. Extra practice remains open
until the learner ends it with “I’m satisfied” or leaves it. Finish for now waits
for that explicitly queued work, including requests made while finishing;
Finish immediately can end the session before extra practice is finished.

Extra practice retains prior coverage and rejoins the ordinary queue when finished.
Summary mode choices require successful closure and issue learner-state commands
for future sessions. The API rejects new session mode commands while retaining
historical mode actions for replay and acknowledged retries. Old payloads remain
usable; new payloads keep the same versioned shape with empty unreachable pools.
Unstudied defers fresh teaching to the next session.

The controller closes the pending revision at its 15-second deadline and
returns to Home after successful closure. “Keep summary open” retains the report
while finalization proceeds and makes post-closure choices available. Cancellation and Undo operate
only within the pending window; keeping the report open does not extend it.
Save failures preserve the report and expose retry. The controller records
active study duration across visibility and focus changes, freezing that value
at the acknowledged completion boundary.

## Background work and operator repair

This section describes worker execution and preparation. The
[operator workflow](operator-panel.md#content-improvement-workflow) owns review
controls; the [provider pipeline](implementation/vocabulary-content-improvement.md)
explains repair stages.

### Dispatch and model routing

Dispatch polling uses partial indexes for queued work in creation order and
running work by lease expiry. Completed and failed dispatch evidence remains
available for investigation without entering either active-work index. Queue
membership follows status, not session age, so old queued work and expired
claims remain discoverable after an interruption.

`processing-worker.ts` closes due completions and ingests evidence even when
provider work is disabled. Ingestion records one receipt per closed vocabulary
session and opens cases for the flagged encounters. The receipt identifies the
completion that owns the final report. Reprocessing returns the existing cases,
including an empty list for a session that raised none.

Learner-feedback and exercise-improvement jobs have
separate claims and outcomes. Teaching issues stay manual. Sense-mapping availability
failures, assessment-output validation failures, and preparation dependencies have
bounded automatic retry cycles. Other failed calls and expired unknown outcomes
require explicit retry; lease tokens fence late results.
Maintenance and disabled-learner checks protect dispatch and publication.

Individual learner-feedback jobs select GPT-6 Luna or Sol with equal probability.
Unassigned first repertoire jobs share the
[word-level Sol/Luna allocation](implementation/repertoire-preparation.md#automatic-authoring-model)
with post-teaching preparation. Other exercise-improvement jobs and second opinions
select GPT-6 Luna, GLM, or Sol with equal probability, regardless of how many
encounters their evidence contains.
The separate batched policy retains GLM/Luna at 70/30 for up to ten items and
Sol/GLM/Luna at 60/20/20 for larger bundles; vocabulary jobs do not currently
batch unrelated cases. Selection is
retained across stages and retries for learner feedback, improvements, and AI
second opinions, except for sense mapping. Saved GLM learner-feedback routes use
GPT-6 Luna for subsequent calls while retaining the saved route and original
invocation evidence. Saved GPT-5.6 Luna routes and reflection retries resolve to
GPT-6 Luna for new calls; original run metadata and pricing remain historical. Sense-inventory authoring uses GPT-6 Luna
with high reasoning. The admission step that maps an authored exercise to the
existing sense inventory starts with OpenAI `gpt-6-luna` with high
reasoning, including operator reassessments. Mapping availability failures receive
three attempts, with 30- and 60-second backoff. After the third consecutive failure,
the next queued attempt switches to ZAI `glm-5.3-flash` with high reasoning and a
fresh three-attempt budget using the same backoff. Exhausting both providers requires
explicit operator retry, which starts a fresh Luna cycle. The durable mapping counter
is independent of job claims, sense-inventory preparation, and later authoring calls.
Each attempt runs through ordinary worker controls and lease fencing; expired unknown
outcomes require manual retry rather than automatically making another call.

Timeouts, recognized network failures, and HTTP 401/403/408/429/5xx responses qualify
as availability failures. Missing credentials and other HTTP errors (including
provider incompatibility) require manual retry. For exercise-improvement jobs,
including second opinions, invalid JSON, truncation, or an explicit schema/domain
validation failure triggers at most three automatic retries, for four total attempts
in that retry cycle. Learner-feedback jobs do not use this validation retry policy.
The durable budget spans stages, is separate from availability retries, and resets
on explicit operator retry.
Successful stages are retained; validation retries keep the selected model and run
under the usual source and lease fences. OpenAI requires
`OPENAI_API_KEY` and honors `OPENAI_BASE_URL`; fallback requires `ZAI_API_KEY`.
Cached mapping evidence includes the actual provider/model configuration in its
identity. A successful fallback mapping retains that identity when later authoring
needs a retry. Manual retry without successful mapping evidence starts a fresh
Luna cycle. Practice and sense-inventory authoring keep their independently
configured model and retry policies.

### Teaching reserve

`preparation-reserve.ts` maintains a normal buffer of twice the configured daily
new-word limit and retains explicit top choices even when that limit is zero.
Membership is capped at 40: newest top choices take precedence, followed by
stable fallback members. Priority writes admit top words immediately; maintenance
uses the stash/diet planner to replenish the remaining buffer. Eviction affects
membership only; generated material, outstanding jobs and failure evidence remain.

Migration `0070_background_teaching_reserve` adds nullable readiness/check
timestamps and schedules existing reserve owners for an initial check. It does
not infer readiness from old membership or create work for dormant nonmembers.
Vocabulary add, stash, dismissal, mode, settings, priority and closure writes
request reconciliation. Diet enrollment during Start does not request it.

The preparation runtime processes at most five pending learners and five overdue
reserve owners per 30-second tick, yielding before work and between learners.
Wakes share one in-flight pass. Audits are due five minutes after the oldest member
check; backlog can extend that delay. Empty or partial buffers retain durable
replenishment requests so future eligibility can be discovered without a visit.
Failed passes retain requests and rotate their audit priority. Disabled learners
and maintenance mode are excluded; shutdown stops workers and awaits maintenance.
Provider-disabled operation may still discover already-published usable content.

Usable content establishes readiness even if an older operational job is paused.
Otherwise failed members keep their slots, compatibility refresh respects leases
and retry budgets, and only reserve members request bootstrap/teaching work.
Established empty inventories are excluded. Periodic checks pick up publication
and manual edits without cross-learner cancellation or publication fanout.

Composition examines only ready reserve members, resolves newest usable coherent
teaching, and reuses that resolution in the frozen payload. Readiness is not a
version pin. Missing material is skipped; `vocabulary.reserve.stale_hint` records
one diagnostic per membership/readiness epoch rather than one per Home poll.
Operators can inspect the private diagnostic references read-only with:

```sh
node --import tsx scripts/inspect-reserve-diagnostics.ts --database=/absolute/path/app.db --limit=20
```

This command shows observation, learner, word and readiness timestamps; it neither
changes readiness nor retries work. Repeated distinct readiness epochs remain
separately diagnosable. These diagnostics are not reflection cases and do not
close or reset existing failure records.

### Teaching set identity

`teaching-sense-sets.ts` names the default compatibility lane `default` and
encodes a concrete set as a JSON array of sorted, distinct canonical sense IDs.
`word_introduction_preparation` is keyed by `(word_id, teaching_set_key)`;
`word_preparation_work` is unique by word, set and stage. Source documents carry
the same key. Their actual authored senses remain in the immutable document and
its canonical source-use mappings, including when defaults later differ.

The worker carries this identity through prerequisites, source reads, claims,
component reuse, publication and crash recovery. Unknown-default demand can be
queued in the default lane before inventory discovery. Concrete demand requires
active senses of that word and authors only that set. Review-stage preparation
remains word-wide in the default lane. Model invocation output links lead to
source documents and packages, allowing costs to be grouped by their set without
putting a learner identity in shared content.

Learner reserve and composition resolve the learner's teaching set. With no active
overrides they use the default compatibility lane. Explicit choices, including a
context's target pin, keep the effective set as their request identity. The current
or automatically superseded default package can meet that request when it crosses
the compatibility boundary and its canonical mappings prove the same set.
The reserve can wait for default work already preparing teaching
from a matching source. A ready concrete package remains usable during that work
or if it fails. Learners choosing the same set share preparation and teaching.
Existing opened library pins remain completable after a scope change. Teaching
recognition snapshots use the source selected for that session's introduction.

Operator reconciliation of default teaching reads and resets that lane;
inventory reconciliation continues to fence affected shared content and
preserve historical evidence across all sets. Package repair keeps the source's
set key. Concrete repairs must preserve current canonical source-use mappings;
the replacement copies those mappings and materializes its teaching for normal
readiness resolution.

The operator teaching-set report at `/api/operator/teaching-sets` counts retained
packages and joins preparation attempts to the invocation ledger. Recorded cost
includes failed attempts as well as successful preparation. Null cost and unpriced
invocation counts remain visible; a missing historical ledger is not a zero cost.

### Preparation compatibility

Migration `0057_preparation_compatibility` records an explicit preparation epoch
on the shared preparation pointer; existing rows start at zero, with no eager
queueing. The current boundary is epoch 1. Prompt or model revisions alone do not change
this compatibility epoch or invalidate prepared teaching. Reserve reconciliation clears old
source/package pointers and requeues bounded bootstrap/teaching work while
retaining artifact and attempt history. Active provider work defers refresh;
paused failures retain their operator retry boundary. Repeated reconciliation
does not reset the current cycle's failure budget. Imported teaching admission
requires the current source/package at a compatible epoch. Native vocabulary
introductions already use the current content contract.

The preparation runtime also audits the scope of published teaching. A source
with current one-to-one canonical mappings and a strict superset of the saved,
nonempty defaults is eligible for automatic supersession. Maintenance defers
while related generation or an editorial decision is active. Supersession
retires the source and package from default teaching, clears the default
preparation pointers and invalidates default reserve hints. The next default
reserve request opens a bounded bootstrap and teaching cycle against the current
defaults. Exact-scope requests can reuse the archived package. Historical
artifacts, attempts, compatible general practice and frozen sessions remain
available through their retained identities.

Runtime publication preserves established or partial sense inventories and their
identities. Refreshed source uses have unresolved mappings until explicitly
mapped; no text-based identity merge is inferred. Cold words can establish their
initial inventory. Existing general practice remains usable and shared
improvements can enter later sessions.
Applying migration `0057_preparation_compatibility` requires the stopped-writer
procedure. Later code-only changes are classified separately by the release runbook.

### Post-teaching practice preparation

This section describes ordinary learner-triggered demand. The
[repertoire preparation guide](implementation/repertoire-preparation.md)
explains the shared authoring machinery and operator-driven batch path, which
can prepare general repertoire independently of teaching completion.
Automatic first pools share the [Sol/Luna allocation](implementation/repertoire-preparation.md#automatic-authoring-model)
with first repertoire generation in reflection.
The same worker also [prepares missing review practice ahead of demand](implementation/repertoire-preparation.md#proactive-review-preparation),
independently of teaching completion and without starting a learner session.
It also handles [explicit sense demand](implementation/repertoire-preparation.md#learner-sense-demand)
from a scope save, including for an already studied word in Maintain.

Successful session closure queues general practice for completed teaching in the
same transaction as learning effects. Undo before closure and failed closure
create no practice demand. Queueing does not require configured credentials;
provider dispatch retains its configuration and hosted-control gates. The
vocabulary preparation worker consumes the durable practice queue without
scanning active session JSON. Start and live Next, command and read routes
never wake workers. Refresh and closure can schedule a wake after returning
the response. Publication supplies future session composition.
The shared teaching pipeline generates the introduction first, then exercises
conditioned on that delivered material. A failed companion call preserves the
successful introduction. No session waits for either workflow.

For a wholly unprepared word with eligible selected senses, the pipeline uses
six provider calls across the workflow. Inventory generation establishes the
senses, Decisions selects defaults, and example enrichment, introduction and
teaching exercises establish a ready teaching repertoire. After committed teaching
completion, the sixth call authors the independent general-practice pool. An empty inventory stops after
inventory generation. These are shared artifacts, not per-learner or per-session
calls. The general v5 and teaching-exercise v2
briefs come from the retained [editorial trials](implementation/vocabulary-prompt-handoff.md).
Existing artifacts are reused; retry creates additional attributable attempts.
General preparation creates no demand for a word with an established empty
inventory. A queued general-practice job settles as ready with a no-demand
diagnostic, without an authoring call. Content-improvement admission records
`no_senses_requested` before mapping or authoring when readiness returns that state. General authoring for
nonempty inventories trusts selected senses, including specialized learning needs.
Each new automatic exercise binds to one supplied sense so future serving policy
can include or exclude it. Unmapped legacy/manual content keeps its existing rules.
An empty authoring result preserves its valid invocation and recommendation,
publishes no exercises, and requires operator review without automatic retries.
An explicit operator retry can start another bounded cycle; selected coverage
is unchanged. The v5 prompt and empty-output schema change generation identity,
but each source keeps its existing automatic lifecycle: earlier ready pools,
queued/running work and exhausted budgets are retained. A prompt rollout does
not add a second pool or reset attempts. Unstarted work binds the current authoring
contract when claimed. Operator content review and explicit retries remain
separate from automatic preparation.

### Preparation retries

Failed practice preparation appears in operator review with its retained invocation and
attempt count after its automatic retry cycle is exhausted. Practice and sense
preparation make up to three attempts per cycle, retrying after 30 and 60 seconds.
Operator retry starts a new cycle while retaining earlier attempt provenance.
A provider-wide outage pauses new practice-worker dispatch for 60 seconds using
the shared preparation error classification. Per-job retry deadlines and budgets
remain intact; invalid generated content stays an item-local failure. Calls already
in flight may still publish if their ordinary control and lease checks pass.
Retries do not bypass provider-work or maintenance controls.

## Feedback and scheduling compensation

Learner lessons are queued for a word or an independent pure cue when its
effective general-production evidence contains a rejection or an effective
comment. The lesson stores that subject's general-production encounters and
keeps only each encounter's effective responses. An undone response remains in
the session projection and completion report, and it is absent from the lesson.
A later effective rejection or comment for the same subject still queues a
lesson from the retained evidence. Re-ingesting one closed completion returns
the original lesson cases. Exercise-improvement selection uses the same
effective general-production evidence: an undone response does not open an
improvement case and is omitted from its stored encounters, and
presentation-undone encounters are excluded. Teaching-review selection uses
the recorded encounters, including observations Undo retained.

Pronunciation-failure encounters, including their comments and reactions, do
not trigger post-session review and are excluded from model inputs even in
mixed cases for the same exercise or word. Internal case evidence retains them
so compensation cannot erase a genuine pronunciation lapse.

The learner-feedback judgment is the sole authority for scheduling compensation.
The decision covers all effective general-production rejections for one word
or independent pure cue in the originating completion. A genuine or pronunciation
lapse in that group blocks compensation. Recognition and contrast keep their
separate schedules. Uncovered work can still receive feedback and content review,
while compensation requires a lapse effect from the original closure.

Closure records the schedule immediately before and after its write in
`learner_state_effects`. Compensation looks up that receipt by completion,
learner, and subject. It restores interval, ease, the last-practised scheduling
clock, and the covered-session counter from the prior schedule. Pure cues also
recover their strong timestamp and maintenance success count. Subsequent study
can have changed these fields by judgment time. Its session actions and
completion reports remain intact, as do explicit mode and active requested
refresh. An automatic Maintain refresh is reversed if the originating lapse
created it and it is still the current refresh.

The scheduler records the end of the pause 24 hours after judgment, subject to
a later reset gate. For regular words, `postCompensationEarliestCheckAt` only gates production.
Ordinary due dates, interval eligibility, and skill ranking apply once it ends.
For independent pure cues, `postCompensationRecheckAt` (column `recheck_at`)
schedules a recheck that takes priority within the review bucket and bypasses
routine strong-cue sampling. The recheck exists for strong cues, whose routine
maintenance is a random daily roll that would otherwise leave the compensated cue
unchecked indefinitely. Fragile cues share the field because both kinds live in one
schedule table. For a fragile cue in a timed session, it acts only as the cue's
earliest check time, as `postCompensationEarliestCheckAt` does for words: the cue
is not selected before it and answers before it do not count; once it passes, the
cue is ranked by urgency with the other fragile cues. Strong-cue rechecks are still
admitted ahead of the review bound. (Classic sessions keep the recheck priority for
both.)

A session's pool is frozen at Start, so a hold written while a session is open
(feedback judged mid-session) is not reflected in it. Before serving, selection
looks up the chosen item's hold (word production or pure cue) and passes over a
held item for that pick; the item can be served again in the same session once the
hold ends. This is best effort; completion's rule above remains authoritative.
A refresh preserves the pause, and
completion clears its timestamp only when covered production was assessed after
the break. Earlier responses still enter the session history. The judgment,
schedule write, and compensation receipt commit
together. The receipt records actual before and after state, the source effect
key when present, and an unavailable reason when reliable evidence is missing.
Pending judgments can use existing completion receipts. Completed judgments
replay their saved results, and historical receipts block repeat compensation.

## Events and model provenance

`emitBackendEvent` accepts an event name and JSON data with optional identity,
actor, session, and causal context. Domain-change evidence is written inside the
same transaction as its effect. Retained rich records join through content,
encounter, invocation, case, proposal, and application identities.

The common provider transport retains exact request/response evidence, prompt
and schema metadata, settings, workflow attribution, timing, usage, and cost.
Service calls have explicit service ownership and optional source learner context.
Content/sense links point to the exact versions consumed or produced. Human edits
and imports retain their own origins. Missing legacy provenance stays unknown;
credentials and transport headers are not retained.

## Cutover compatibility

Migrations 0039–0048 introduce content/provenance, learner state, session evidence,
legacy import, internal reflection, authoring links, integrity guards, dismissal,
and Connections sources. Migrations 0049–0055 add sense readiness, improvement
admission, pure-cue promotion, promotion controls, second opinions, provider
retry/routing state, and feedback dismissal. This vocabulary cutover sequence follows migrations 0037/0038. The migration runner refuses to copy learner state while
legacy completion or authorized reflection effects remain pending. Settle them
under the previous runtime; the failed migration rolls back. Preserve other old
records as history. Mandarin legacy session/proposal, introduction open/complete,
and content-editor write routes return a cutover conflict. Legacy session-payload
reads are also retired because they composed and reserved work. Historical editor
reads remain available; legacy application workers do not resume those writes.

The conversion makes no model calls. Existing learning → Solidify, review →
Practice; stash, scheduling values, scoped content, teaching history, and explicit
deactivations are retained. Unsupported empty answer spaces remain in their
original tables with an exclusion record. Sense associations can be enriched
incrementally. Import identity and source mappings make repeats safe without
overwriting subsequent authored improvements.

Applying the vocabulary cutover migrations required the
[offline migration procedure](ops/schema-migrations.md#operator-procedure); its
[cutover note](ops/migration-notes.md#adaptive-vocabulary-cutover) records
the rehearsal.
Subsequent releases are classified against their own pending schema and data
changes; the cutover does not make every later release schema-changing.
Migration and deployment status require operation-specific evidence.

## Contributor verification

For a disposable, provider-disabled local fixture:

```sh
node --import tsx scripts/prepare-vocabulary-fixtures.ts --data-dir=/absolute/new/directory
```

The directory must not exist. It contains its own database, seed, and manifest.
The full fixture admits 12 words through normal session composition:

| Mode | Words | Starting scenario |
| --- | --- | --- |
| Teach | 藤椒、泡沫 | Prepared teaching, not yet completed |
| Solidify | 不堪 | 0 clean sessions |
| Solidify | 石沉大海 | 1 clean session |
| Solidify | 为所欲为 | 2 clean sessions; clean coverage recommends Practice |
| Solidify | 花卉 | 3 clean sessions; a previous-day explicit Solidify choice prevents automatic promotion |
| Practice | 报备、鼓舞、百分点、部署、馋、阐述 | Due today, with authored general exercises |

The five added Practice words and 花卉 each have three general exercises for
trying another way. Incidental seed words are scheduled outside this walkthrough.
The fixture records 花卉's synthetic prior session through actual finalization:
it first qualified for Practice, then the learner chose Solidify. The manifest
retains that session/completion and the expected progression for each Solidify word.
Provider work stays disabled; closure and persistence still run normally. A fresh
directory restores the starting scenarios without overwriting an earlier run.
For interactive UI review, default to a fresh fixture when bringing it back for
a new review round; reopening the previous run can leave only a few due items.
Preserve an in-progress run only when requested. Verify that Start admits all
12 study items before handing the fixture back.

Start the backend with that directory, the printed learner, and seed; point Vite's
`VITE_API_BASE` at that API. The presentation fixture is
`/tests/browser/vocabulary-ui.html`, the operator review fixture is
`/tests/browser/vocabulary-case-review.html`, and the real-hook cancellation regression
fixture is `/tests/browser/vocabulary-controller.html` (also `?mode=undo`).
The prompt experiment harness retains offline inputs, outputs, variants, and
review notes; see [its handoff](implementation/vocabulary-prompt-handoff.md).


## Learner sense choices

`server/db/vocabulary-learner-senses.ts` resolves a learner's active inventory,
shared defaults, private overrides and effective set. The authenticated learner
context owns every scope read and write. Confirmation checks the learner-word,
catalog and selection versions in one transaction, preserves retired identity rows,
stores only default deviations plus the target, and records its surface and before/
after state in `vocabulary.learner_senses.changed`. It uses the existing
`scope_established_at` and `intended_use_text` columns and requests reserve
reconciliation without changing mode, schedule or teaching history.

General production pools apply this scope when composed. Pure cues, recognition,
contrast and unmapped cues retain their existing policy; retained session pools
remain frozen. Review production's empty-scope gate considers learner choices,
while shared pure-cue proxy classification still uses the shared default selection.
`vocabulary-learner-senses.test.ts` covers private resolution, confirmation and
serving, and `vocabulary-study.test.ts` covers retained pools and the fallback case
when a learner excludes the only shared targeted sense.
