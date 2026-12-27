# How the tutor chooses what to practise

A reader asks about three expressions in a poem and saves 定型 from another
passage. The tutor can decide the answer to the poem question was enough
and spend the next minute on 定型. A reviewer can find both in one comparison
and check whether the card actually taught the intended use.

This guide explains the comparison, how it reaches [Daily mix](../MODEL.md#daily-practice)
and what survives for review.
See the [practice architecture](architecture/practice.md) for admission and
recall rules and the [runbook](../RUNBOOK.md#trace-practice-curation) to trace
a session or a form.

## Three different decisions

| Question | Example | What survives |
| --- | --- | --- |
| What did the learner want here? | Understand what the poet meant by 莫听, 何妨 and 徐行. | The question, its source, clarifications and explanation together form one encounter. |
| What could they learn? | Recognize the literary invitation to take one's time despite the rain. | One opportunity with a specific intention and supporting evidence. Admission to production practice is separate. |
| Is this the best use of time now? | The deliberate save could help the learner describe a habit taking shape. | A decision and rationale for each proposed addition. Unused evidence stays available. |

### What the tutor compares

The [collector](../curation-pool.ts) reconstructs the active candidates from
existing history at a single cutoff. It includes targets, admissions even
without practice, selections saved from readings or practice even without lookups, asks,
lookup senses, External tutor notes, noticed corrections and learner lines.
While open writing is paused, material whose only use would be an open
prompt remains available as evidence. The tutor leaves it out of the plan.
The everyday conversation candidate is also omitted. A resulting vacancy
can stay empty. Building this input creates no targets, lessons or grades.
Ordinary lookup admission runs separately before the comparison.

The [practice list](../curation-eligibility.ts) comes from that history on
each check. There is no second queue of words to keep in sync. Start with the
imported practice summary when present, then replay the journal’s events in
recorded order, including undated answers. Match a prepared card to the
original members of its plan. A question, discussion or observation keeps
its source event or thread identity through changes of focus. For a word,
match the recorded sense ID or its reading and meaning when available.
Practising 行 as “acceptable” leaves 行 as “line of work” available.

| Evidence | Effect on the tutor’s list |
| --- | --- |
| No practice yet, or passed over in a comparison | Keep the subject open. |
| Selected for writing, ready or waiting in the deck | Reserve it once. A mistake elsewhere while it waits needs no extra card. |
| Display receipt or learner action, including Skip exercise | Count it as practised even if the learner never answers correctly. |
| Writer gives up, or the card is discarded without evidence of display | Release the reservation. Withdrawal still excludes the subject. |
| Missed grade, revealed answer, **Didn't know**, **I'd forgotten** or a newly noticed slip | Reopen it until the next practice. The miss on an exercise wins over seeing that exercise. A flag removes the mistake. |
| Save, lookup, meaning question or passage of time | Leave earlier practice intact. An explicit practice request gets its own turn. |

For example, after practising 轻微 with 微小, a new focus, reverse order
or different exercise cannot bring the same pair back. A new mistake can.
The tutor can still bring in 微小 as a familiar companion to clarify
a different open expression. A learner’s **I already know this** continues
to exclude that pair from discretionary comparisons.

The journal keeps the full snapshot to match earlier decisions, carry
prepared work forward and detect changes to the evidence. Background
comparison and the private preview build the same [tutor input](../curation-view.ts)
from that snapshot. Each candidate keeps its short ID for this comparison.
Its stable key, earlier revision ID and judgment IDs stay in the journal.
The tutor follows event numbers to the learner's words, quoted material,
replies, private judgments and practice outcomes. Teaching IDs identify
delivered excerpts the tutor can cite. A correction includes the learner's
line, the wording at issue and the suggested change.
A lookup from feedback on a card can cite that card for context without
inheriting its grade. A practice save supplies the chosen expression, its
sentence and any learner note in `practiceSaves`. The sentence comes from the
displayed card. Only the answer record establishes what the learner wrote.
Flagged attempts lose their weight. The tutor sees
excluded spellings. The snapshot retains the reason for each exclusion.
The previous decision, intention, date and rationale travel with a returning
candidate. When the journal deferred an unsupported selection, each returning
member also carries `prior.infeasibilityReason`. The tutor can reconsider the
grouping or introduction with that constraint in view.
When open writing is enabled, the everyday conversation candidate identifies
topics the learner asked to see less often.

The separate `recentSkips` list contains up to ten exercises skipped before
answering in the last fourteen days. Each gives the time, task kind, a
short excerpt of the prompt and any expressions practised. The planner
can take this as weak evidence about which task to offer next. Skipping
a cloze for 心得 gives no evidence that the learner struggles with 心得
or wants to drop it. Skips supply no grades, teaching or candidate
history. Feedback’s **Skip for today** stays out of this list.

In `curate-v18`, the [tutor](../curation-report.ts) sees open candidates,
their cited evidence and any explicit requests. A returning candidate’s
`mistake` identifies the reason and, when recorded, the event. Attempt totals,
the prepared inventory and the full history stay private. The tutor returns
only `additions` in preferred order. A teaching citation must point to a
delivered excerpt that covers the selected focus.

Pick a point about Mandarin, including when revisiting an observation or
reading earlier feedback. For example, the learner’s choice of 您 or 你
may matter when addressing a customer. Advice to name the intended audience
belongs beside the original answer and stays out of practice.

For an expression with a vocabulary review or a one-time recall after
a [retired comparison](../MODEL.md#typed-recall-and-choice), the tutor sees
`practice.recallScheduled` in place of the review date and stage.
The journal filters out proposals that would render that recall or its
refresh. A mistake can still suggest a different exercise on the expression,
such as a contrast lesson. The tutor still chooses read checks.

Group IDs that support a single intention. Both halves of a joke about
喝西北风 and 喝喝 may belong together. Trying to use the idiom elsewhere
may warrant its own production objective. Judge usefulness to this learner,
frequency, register and transfer alongside what the next step could add
now and the work it would open. A single save can outrank recurring
difficulty. There are no source quotas or daily word allowance.

Each addition gives its members, precise focus, objectives, introduction,
applicable citation or contrast pair and rationale. The journal enforces
the discretionary limit and checks subjects and unordered pairs again
when publishing. Unused candidates keep their evidence without
a new decision. Earlier passes can include explicit declines, deferrals
and [usefulness ratings](../docs/evaluation/trials/2026-12-19-curation-value.md).

A saved `learnerRequest` earns a preparation attempt. The tutor chooses the
focus, introduction, companions and order. If omitted, the journal adds direct
practice on the requested aim. A comparison like 级别 versus 档次 can support
a choice without a recorded confusion. A requested pattern can support
a typed cloze without a vocabulary target. While open writing is paused, an
existing request needs a clear focus that fits an available exercise. Requests
without such a focus follow the ordinary preparation failure path. When the
journal removes an unanswered open card it keeps the preparation record and
returns any linked request to comparison. A late writer on another connection
cannot restore the card. To re-enable future cards, set `JOURNAL_OPEN_WRITING=1`
in the journal directory’s `.env` and restart.
[Request and card examples](../docs/evaluation/trials/2026-12-19-practice-requests/README.md)

## What the learner has actually seen

A private observation can preserve a possible refinement that immediate
feedback left aside. It is a tentative teaching intention grounded in the
learner's line. It creates no error, grade, target or owed exercise. It must
respect the tutor's reply. A reflection notice records flaws and needs only
where the reflection addressed them. A new chat line waits for its notice
before it can supply a refinement. When the notice finds a point, the
expression carries the encounter. That line cannot also supply a separate
refinement. Teach a chat slip or reach before testing the expression.

[Teaching events](../teaching-events.ts) record a reply on its first confirmed
display, an explicit reveal or a completed lesson. The event keeps the source,
objective, excerpt and time. The journal links relevant events to an
opportunity revision. A later display of feedback can be traced through the
card's assignment. Existing lesson and help records with the taught content
can establish earlier teaching. An old reply without confirmation leaves
delivery unknown. A prepared card or a mention proves nothing about teaching.

### Resuming an intention several sessions later

The tutor chooses an introduction for recognition, production, refinement,
contrast or a combination of objectives. [Preparation](../journal.ts) checks
that the selected form can teach or test that particular point.

| Introduction | Example and limits |
| --- | --- |
| Direct practice | A read check tests recognition of an eligible sense. For a distinction such as 通用 versus 互换, plan [one blank for one expression](../MODEL.md#typed-recall-and-choice) in a fresh situation. A discretionary choice needs evidence of confusion. Typed recall and choice each test a clear target in about one line. |
| Small lesson | Use the learner’s line to teach a refinement involving 怀旧 or 水瓶. Keep the intended meaning and show the change in context. A first vocabulary lesson needs a suitable grant or an unstudied imported stash word. A new lesson includes the first recall. |
| [Contrast lesson](#contrast-lessons) | Teach a specific difference between two expressions, then ask which fits a fresh situation. One encounter in the group can anchor the pair. |
| Vocabulary refresh | When the expression itself is unfamiliar, show a sentence in the encountered sense and offer help before a fresh recall. A distinction or a problem combining familiar words needs its own treatment. |

Revisit a taught point through a supported exercise or a lesson with its
own practice. If neither fits, leave it out. A teaching citation alone
cannot qualify a point for a correction or first vocabulary lesson.
A saved plan for standalone sentence revision still defers at preparation.
Revisions reserved by open writing feedback follow their own session rules.
There is no generic refresh fallback.

Before recording each pass the worker checks discretionary additions
using the same introduction rules as preparation.
For example, a lookup and a learner’s line alone cannot support a direct
contrast. The group keeps its focus, objectives, introduction and tutor
rationales. The journal records a separate reason, defers the group without
a rank and closes the gap in the order. It creates no target or preparation
and calls no writer. A request anywhere in the group bypasses this check.

Preparation checks the introduction again against current evidence.
A recognition check on cooldown keeps its rank. Preparation and serving enforce those limits.
A selection can therefore have a deferred preparation while the decision
itself remains selected.

### Writing from a reading

When open writing is [enabled](../README.md#the-record-and-priority), material
from a saved sentence, reading, discussion or Talk can compete for an open card.
The [writer](../situations/practice.ts) receives `openWriting.readingRole`
when the selection comes from a reading. For `passage`, the task quotes
one short line and depends on what the line says. For `savedExpression`,
`target.form` comes from the saved selection. The sentence in `encounter`
shows the sense. Preparation asks for a repair if the prompt omits the
expression or reproduces the whole surrounding sentence. The sample answer
uses the expression. A learner can express the idea another way.
[Comparison cases](../docs/evaluation/trials/2026-12-19-writing-origin/README.md)

A practice save can supply the expression and sentence for the same writing
task. Only a selection from a reading has a document to link back to.

For a reading save, the journal keeps the selected form and document ID together in the card’s
optional `readingOrigin`. The practice card and its linked answer show a
link to the note when that ID is in the Reader’s document list. An unavailable reading leaves a
plain note. Older cards without this record keep their original wording,
even when their prompt quotes the saved sentence.

### Contrast lessons

The tutor can select at most one discretionary `contrastLesson` per pass.
It names both expressions in `pair`, uses the contrast objective alone and
cites what the learner looked up, saved, wrote or asked about. Prefer
evidence for both. If the learner met only 只是 in 时间倒是有，只是路太远,
bringing in 只 should clarify how 只是 introduces a reservation here.
Common textbook pairings have no weight by themselves. A requested
comparison goes straight to an exercise.

The [evidence check](../contrast-lessons.ts) looks for a matching action
inside the selected group. A tutor suggestion or occurrence on a reading
page alone cannot support either expression. Unsupported selections and
extra contrast lessons keep a recorded deferral reason. The
[synthetic trial](../docs/evaluation/trials/2026-12-19-contrast-lessons/README.md)
compares lookups, weaker encounters and reading material alone.

The [writer](../situations/contrast-lesson.ts) receives the two expressions,
the precise focus, the encounter separately and prompts to avoid. When
`onlyFirstMet` is true, the first expression is the subject of the lesson.
The second usage note explains what the comparison clarifies about the
first, even when both words occur in the supplied passage. The writer gives
each form a natural sentence, translation and usage explanation and notes
real overlap. It assesses each substitution in a new two-way choice. The
journal rejects the whole draft if both or neither fit according to that
judgment. It also checks the examples, blank and reuse of earlier sentences.

Finishing the lesson records the prepared quiz. **I already know this**
on the lesson or unanswered choice records a `knownContrast` event for the
pair and ends any outstanding quiz. Later comparisons receive
`knownContrasts`. The journal checks either order before preparing or
serving discretionary work. No individual expression is excluded.

### Preparation retries

A selected plan has one retry for rejected content. Only the writer whose
output failed gets the reason and its rejected draft. This applies both to
a response that fails its schema and to a rendered card that misses the
selected point or repeats a prompt. Without a readable draft the writer
gets the reason alone. An exercise keeps its attempted form when eligible.

A word lesson and its first recall have separate writers. If the lesson
fails, its writer revises it. The recall writer then gets the new lesson's
examples in the usual way. If only the recall fails, the worker keeps the
accepted lesson and asks for a new recall. A correction lesson, contrast lesson or
refresh comes from a single call, so its writer gets the whole pair back.

The private attempt record lets a restart resume the same step. A rejected
draft stays out of card history, teaching receipts and all other prompts.
Both attempts face the same eligibility and evidence checks. A withdrawal
or a loss of support can invalidate the plan before serving. A second
failure defers discretionary work with both reasons, even if a different
step failed. For requested practice it ends preparation and names the
request in Journal activity. The worker keeps both attempts.
Missing sources, eligibility restrictions and provider errors get no retry.

The December 16 read-only trial illustrates why citations matter. One
comparison proposed a reminder for 定型 based on a save and a lookup. A second
on the same snapshot reported no teaching and proposed direct recognition.
Neither run established that the learner benefited. A valid citation
establishes provenance. Review the excerpt to check whether the explanation
covered the selected distinction.

## Background comparison, local serving

The [worker](../curation-worker.ts) checks supply locally on restart, at
the learner's 4 a.m. rollover, at session end (including exhaustion) and
after about ten quiet minutes following evidence changes. While the learner
is practising there is no routine refill. A prompt change has no effect on
valid cards.

[Daily usage](../curation-supply.ts) counts each distinct tutor-picked
opening at its first assignment in `curation_servings`. Combine sittings
on the same practice day and include today. Ignore days without such
openings. A resumed card contributes once. Lessons include their first
recall or contrast quiz. Scheduled reviews, owed work, retries and explicit
requests are excluded. Average the last five such days, substituting
`INITIAL_DAILY_OPENINGS` (10) for each missing day.

The target is twice that average, rounded up to a whole card. Count valid
unassigned cards and pending selections toward both the target and the
one-day refill threshold. Ten lessons waiting behind a
single outstanding quiz still count as ten cards. With a daily average
of ten, ten cards suffice and nine leave space for eleven. The comparison’s
`vacancies` is capped at the number of open discretionary subjects. With
three open subjects and room for thirty, at most three picks can be made.
With none and no requests, the worker records the check locally, skips the
model comparison and allows the ordinary break. New evidence starts the
usual quiet period even after an empty check.

### When another comparison is due

Below one day's worth, the tutor can compare once for the remaining
vacancies. Choosing few cards or none can leave supply low. The worker
waits until the next 4 a.m. practice day, a session ends, the learner
requests practice or enough new material accumulates. A deliberate
manual check can run at any time. If assignments took supply below a
day's worth, a restart can recover the refill even when the journal
stopped before its session-end check.

For a quiet-time comparison, **three distinct subjects must be open
that were absent from the last comparison's open list**. For example,
two new words and a new lookup sense qualify after ten quiet minutes.
More evidence for a word already on that list adds nothing to the count.
Moving through a reading changes passage context, but neither the current passages
nor the automatic everyday conversation suggestion count. A local
check with no comparison call starts no wait.

Requests trigger a run even with a full supply. They take no vacancies,
get prepared first and retain their decision until assignment or failure.
A request during a sitting adds no discretionary work. Routine reading
admission waits until a comparison is due. The worker takes the tutor
claim before checking history. It matches the open IDs in the last
tutor input to stable keys in `curation_members`. Scheduled reviews
leave that comparison and its timers alone. The worker freezes the input
and releases SQLite during model calls. It checks space and coverage
again on publication.

A failed comparison shows as an error in Model activity and keeps its
reason in the pass history. The worker retries once after five minutes
if practice still needs a refill or a request is waiting. Changes never
extend that allowance. An unfilled request from the failed input waits
with it. A new request can run immediately. A failed `retry` pass waits
for an ordinary trigger. Closing the journal during comparison records
no failure. This limit is separate from [card-writing retries](#preparation-retries).

The recorded practice day, failure time and trigger survive a restart
or upgrade. The [hosted worker](hosted-service.md) also resumes a saved
quiet deadline after sleeping. On a cold restart with enough new
subjects and no saved deadline, the worker observes ten minutes of
quiet from discovery. See [practice storage](practice-storage.md) for
ownership and recovery.

The original decision and card ID survive later passes, additional activity
and restarts. Withdrawal, a flagged source, changed sense or correction,
a known contrast or loss of an exercise's prerequisites can retire the
affected plan, including during comparison or writing. Serve older eligible
batches first and respect the tutor’s rank within each batch. Cooldowns,
pending corrections, lesson spacing and deck limits can hold a card.
If routine checks still find a tutor pick blocked after seven local days
(one recognition cooldown), retire it and record the blocker. An available
card has no expiry. This limit applies only to discretionary picks.
**Skip exercise** consumes the displayed assignment and rests
its expressions until 4 a.m. in the learner’s time zone. Other prepared
cards on those expressions wait, even if preparation finishes after the
skip. Feedback’s **Skip for today** holds its expression until midnight. The private pass trace records starting
supply, pending work, average, vacancies and cards kept or held. It links
retirement reasons and reports writing, retries and final rejections.

### Scheduled reviews

The same worker checks [recall schedules](../MODEL.md#recall-and-graduation)
on routine runs, at local midnight and as the learner starts or advances
Daily mix. A schedule check alone never triggers reading admission or
a refill. Due vocabulary reviews and check-ups take precedence over
one-time recalls after a comparison. Within each group the oldest eligible
due dates come first. The worker reuses pending and ready reviews and
looks ahead at most two cards. With only reviews available it uses the
current allowance. With other openings it can anticipate room after the
next two positions.

Each due recall or check-up gets a fresh cue. A settling word with no
clean recalls gets a sentence-first refresh when the lesson supplies
an encounter and the writer supports it. The paired recall is owed once
the refresh opens. The ordinary preparation checks and single content
retry apply. A failed review waits for a later routine check. The worker
and server recheck the due stage and date, withdrawal and current holds.

[Daily mix](../journal.ts) preserves the card in progress. Owed first
recalls, follow-ups and retries come first when their gap is filled, then
ready learner requests. With both reviews and tutor picks available,
a review can open the mix and the two then alternate. If one side has
nothing eligible, the other can continue within [session limits](../session.ts).
After `n` cards in this waking day’s deck, another scheduled opening is
allowed while fewer than `1 + floor(n / 2)` have been assigned. For
example, with only reviews ready, an empty deck can serve one. Only one
lesson can await its first recall or quiz. Each assignment checks exact
forms, cooldowns, duplicates, outstanding work and deck limits. When no opening is
ready, the session finishes any remaining obligations.

A skipped exercise leaves the deck without entering the completed cards.
The journal detaches its reservation so wrap-up can finish. The schedule
still owns any due review or first vocabulary recall. For a skipped retry or
follow-up the record keeps the outstanding expression and its source.
The background worker can prepare a fresh cue on a later practice day.
A replacement quiz or correction recall points back to the completed lesson,
so answering it closes that lesson’s obligation. A skipped lesson itself
never makes its paired cue due.

Finishing the last available exercise with no valid tutor supply left triggers
one session-end check. A scheduled review on hold or still being written
leaves the tutor free to refill. A held tutor pick, an empty first visit, a reload or
**Check again** does not trigger a refill. The usual restart, rollover,
quiet-time and explicit request checks still apply.

Home and Practice read the same Daily mix status. An eligible card can
be claimed immediately. Only tutor work signals that the next batch is in
progress. The latest tutor comparison determines whether preparation failed,
even when a scheduled review failed more recently.
A failed comparison or a batch that rejected its
exercises without producing a card counts as a failure. A successful
comparison that selected nothing is a valid stopping point. Valid held
cards stay available for later. [How the browser checks](practice-storage.md#reading-a-surface)

## Following a decision back from practice

The [history](../curation-history.ts) belongs to the journal's SQLite
database. An opportunity follows the set of member identities, independent
of the order of the candidates or the choice of group head. A newly admitted
target can retain a selection's identity when the source and forms match.
Spelling alone cannot establish continuity. A merge or split links the new
revision to its predecessors. A change of rank alone can reuse a revision.
Each comparison adds decisions without rewriting any previous ones.
A local `schedule` pass records the selected targets, stages and due
dates under separate keys. For a one-time recall it also links the choice
that retired the comparison. These decisions share the preparation and
serving history and never become a prior tutor assessment.

| Record | What a reviewer can recover |
| --- | --- |
| `curation_passes` | Supply and holds in `stock_json` for new runs, trigger, UTC time, waking day, previous pass, comparison input (`input_json`), full snapshot including cutoff and exclusion reasons (`snapshot_json` since `curate-v6`), event IDs, lookup fingerprint, model, prompt and hash, settings, usage, raw model result or failure. |
| `curation_members` | Each pass-local ID, stable key, forms, assessment or grouping reason and linked decision. Unused members and failed comparisons have no decision. |
| `curation_opportunities` and `curation_revisions` | Stable group ID, predecessors, reason, forms, evidence references including sense or construction where known, teaching intention, objectives and introduction. |
| `curation_decisions` | Pass and revision, rationale, chosen introduction, teaching citation, disposition, rank and optional `infeasibilityReason` in `body_json`. |
| `curation_preparations` | Current status, detail and prepared card for each selected plan. Attempts retain their times, outcomes, reasons and any failed step, rejected draft and accepted lesson through later status changes. |
| `curation_servings` | Session, position, card, reason, assignment time, open claims, applicable limits, higher selections bypassed and the decision when one applies. Follow-ups can inherit the opener's decision. |
| `practice_presentations`, `teaching_events` and `opportunity_teaching` | Confirmed card display, delivered teaching and links to revisions and objectives. A crash after assignment can leave display unconfirmed. |
| `events` and `practice_attempts` | Actions, answers, feedback, callbacks and flags linked by card or event ID. |

Compare the order with actual assignments. A missing candidate, a deliberate
deferral, an unrenderable introduction and a ready card passed over for
spacing call for different investigations. A poor selection is evidence
about the tutor's input or judgment. Check the encounter, citation and
generated card before changing a rule. The [private preview](../RUNBOOK.md#preview-tutor-led-practice-curation)
reports the proposed order without checking feasibility. Only the journal's history
establishes what produced a real session.
