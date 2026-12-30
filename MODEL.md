# The journal's learning model

The hosted Journal and the development fixture use the same learning,
practice and grading rules. The product vision and
principles live in the [project context named in AGENTS.md](AGENTS.md#project-context).
Use `git config sm.context` to find it. Start with `DIGEST.md` and follow
`INDEX.md` to `practice.md` for practice decisions.

For a code walkthrough, follow [an encounter to a practice card](design/architecture/practice.md).
The [curation design](design/practice-curation.md) covers how the tutor compares
opportunities, prepares cards and records decisions.

## The learning record

- **Saves** have stable identities in [History](design/home.md#history).
  Archiving or deleting a reading in the Library preserves its saves,
  events, judgments and practice targets.
- **Events** are immutable. They preserve the learner's words and what they
  responded to. Each **judgment** adds an interpretation with its source
  and version. Reruns preserve earlier judgments. Derive target state from this
  [record](src/storage/record.ts).
- **Targets** identify words, expressions and constructions by exact written
  form. A target can have evidence for several senses. The
  [word catalog](src/reading/reader-catalog.ts) identifies readings and senses
  independently. A lookup can exist without a target.
- **Opportunities** group evidence for a learning intention. One spelling can
  support several intentions. The [curation history](src/practice/curation-history.ts)
  preserves decisions even when no card follows, and links new revisions
  to their predecessors after a merge or split.

The [practice store](design/practice-storage.md) separates mutable session
state from the event log. The singleton `practice_state` holds the deck,
pending cards, time credits and notice. Ordered `practice_attempts` rows keep
the submission ID, card, answer and result. Later feedback, a flag or a
self-report can update that row. Commit practice changes and their evidence
together, checking the practice revision and current card. Unassigned
curation plans stay outside that revision.

### External tutor notes

An [External tutor note](src/tutor/external-learning-moment.ts) retains the original
capture. Its event preserves the forms, learner quotation, difficulty, save
request, source and time, with outside feedback in a separate field.
[Review](src/tutor/external-triage.ts) uses the quotation as evidence and the feedback
as context. The journal keeps the `explicitSave` flag out of the model input
and uses it when routing words to intake. Review records destinations and
reasons on the note. Retries and reopening preserve existing destinations.

- Routed words enter intake with `save` intent for a learner request and
  `ask` intent for a tutor-initiated capture. Both go through admission.
  Several intakes can share one word piece.
- An attributed correction requires a flaw in an identifiable learner line.
  It can introduce a target or teach an existing one. Later observations
  retain their sources and preserve the original lesson and recall history.
- A broader difficulty can stay in the note as evidence. One capture can
  take several routes, each linked back to the note.

## Intake and admission

Intake explains the expression in context and saves the piece regardless of
admission. The request, clarification and saved explanation form one
encounter. An explicit save records interest. A separate, rerunnable
[admission judgment](src/intake/admission.ts) can grant eligibility for a production
lesson. Curation decides whether to offer one.

For a new Stash word, including one routed from a ChatGPT note, intake sees
the catalog and this learner’s learned senses for the spelling. A matching
sense supplies the reading and meaning. The save keeps its time, source,
learner context, explanation and example. Older saves keep their original
wording and reuse behavior.

Only a proposed new meaning goes to the [growth judge](src/reading/reader-growth.ts)
after intake. A bare spelling can support a conventional, unambiguous word.
An unusual use needs evidence from the learner’s situation. The tutor’s own
example cannot supply that evidence. Keep passage-specific meanings with
the save. A pending or failed check leaves the explanation available.

A repeat can reuse a matching save. A distinct sense can have its own save.
When the tutor makes a reasonable guess, the learner can switch to the other
common sense in one step. The same save then points to that sense. Practice
discards outstanding work for the old meaning and keeps admission, attempts
and due dates. The latest admitted intake for a spelling supplies the saved
word for that target. A matching popup and save share one practice candidate
even when the explanations differ.

A lookup on a card leaves the card open and records no practice attempt.
One lookup can inform an intake judgment. Two independent gestures for a
form and sense can trigger [lookup admission](src/intake/lookup-admission.ts) on their
own. [Read checks](design/architecture/practice.md#read-checks-and-open-work)
have separate eligibility rules. Use a sentence mainly in Mandarin that
shows the word in use without explaining it. A brand name or occasional
English word is fine. An explanation still counts as an encounter. Prefer
an earlier suitable example of the same sense or show the word alone.

Losing the last grant retires that exact form from practice, including queued
work and owed follow-ups. Readmission restores eligibility with the history
intact. **Not worth studying** also withdraws forms that never needed
admission. It removes comparisons and correction groups involving the form.
Other words sharing its characters remain eligible. Automatic judgments
cannot reverse a withdrawal. **Undo** is available through the next card,
and a later explicit save can reopen the spelling. Withdrawal and undo are
events. Neither grades the card.

The [hosted vocabulary importer](src/tools/hosted-import.ts) keeps studied words and
unstudied stash words as targets with a per-word summary of recall history,
recent mistakes, schedule and dismissal. It excludes unstudied words outside
the stash. [Target selection](src/practice/priority.ts) excludes dismissed targets and
allows an unstudied stash word to qualify for a first lesson without an
intake grant. Imported recall counts are distinct from journal attempts.

## Daily practice

Store timestamps as UTC instants. Derive both [day keys](src/practice/day.ts) in the
learner's time zone. Local midnight starts the calendar day for recall,
clean days, cooldowns and **Skip for today**. The waking day starts at
4 a.m. for practice time, pool renewal and **Skip exercise**.

[Practice time](src/practice/practice-time.ts) counts while the learner has a visible,
focused Practice window on a card, its feedback or the wait for the next
card. Asking the Tutor there counts. Leaving the room, opening a linked
answer or losing focus pauses the clock. After two minutes without input
the clock pauses until the next activity. A session crossing 4 a.m. gives
each waking day its share, even within one card.

Daily mix has a ten-minute daily target. A learner can continue past it when
exercises are ready and take a break earlier when the prepared work runs out.
The learner can take as much time as needed on an exercise.

When the learner asks the tutor for focused practice, the journal records
the aim and attempts to prepare a card in the background. While open writing
is paused, the tutor declines requests for free writing and suggests a
focused alternative. The journal attempts a focused card for an existing
request when its aim supports one. A terminal failure ends preparation for that
request and leaves a record in the [internal activity log](design/practice-storage.md#prepared-openings-and-their-history).
A question about meaning or practice status alone creates no request.

For its own picks the tutor works through an [open list](design/practice-curation.md#what-the-tutor-compares).
A subject starts there if it has never been practised. Preparing a card takes
it off, even before the learner answers. If writing fails or the journal
discards the card unseen, the subject returns unless it was withdrawn.
Skipping a displayed card counts as seeing it.

A miss anywhere, including on a scheduled review, can bring a subject back.
So can revealing an answer, **Didn't know** on a read check, **I'd forgotten**
on a refresh or a new slip in the learner’s Chinese. A flagged exercise
supplies no mistake. A waiting card already covers its subject. Another save,
lookup or change of day alone never reopens it. An explicit request always
gets a preparation attempt. Review dates and work owed in a session still
apply independently.

Daily mix keeps up to about two days of tutor picks ready, limited to what
the list supports. The tutor can leave items for later. A day’s worth is the
mean number of distinct tutor-picked openings on the last five practice
days with such openings, counting ten for each missing day. Scheduled
reviews, requests, follow-ups and retries contribute nothing to the supply
or its daily average.
Below one day’s worth, the tutor can refill between sittings. If a
comparison leaves few or no picks, the next one waits for the next
practice day, a session end, a practice request or three newly open
subjects. A failed comparison gets one delayed retry.
[A valid card](design/practice-curation.md#background-comparison-local-serving)
keeps its place through temporary holds. Cards still blocked after seven
local days retire with a reason.

Daily mix preserves the current card. When the next slot opens, it serves
owed first recalls, follow-ups and retries as their gaps allow, then ready
learner requests. Showing a requested card fulfills that request. Ready
scheduled reviews alternate with the tutor’s eligible picks, keeping the
picks in the tutor’s order. Reviews can take roughly half the cards in the
current waking day’s deck. Even with only reviews available, the first one
can open an empty deck. Serving never waits for a writer or a comparison.

Once the learner finishes the prepared exercises and their follow-ups,
Daily mix suggests a break. The tutor uses the pause to plan exercises
around what it just saw. Running out triggers one background supply
check. Scheduled reviews can wait or finish writing while the tutor
prepares the next batch. A failed review leaves the tutor’s status
unchanged. When valid exercises are waiting for later, Daily mix says so
and leaves them in place. A failed comparison or tutor batch gets a plain
explanation. A first visit with no exercises gets its own message.
The learner can check again without triggering another comparison.

Lessons, refreshes, corrections and misses can each leave work open.
Normally two cards intervene before a follow-up. **Wrap up** keeps the
unanswered card on screen and parks unseen, unrelated cards. After the learner
finishes or skips that card, Daily mix finishes outstanding work, including
any retry or first recall the card just earned. The gap can shorten on
wrap-up or exhaustion. After a voluntary finish, the session summary offers
**Practice again**. The deck and its reservations survive a restart. See
[how the session matches follow-ups](design/architecture/practice.md#following-through-on-open-work).

## Teaching and follow-ups

[Teaching events](src/practice/teaching-events.ts) record the excerpt and source on a
reply's first confirmed display, an explicit reveal or lesson completion.
Assignment, display and teaching have separate records. A mention or an
undelivered reply cannot establish teaching. A reveal of the expected answer
alone does not establish that the learner saw an explanation.

A point already taught can return as a supported exercise or a lesson
with practice. Otherwise the tutor leaves it out. Feedback observations
and practice selections concern the learner’s Mandarin, such as word
choice, grammar, usage and register. Comments on completeness, reasoning
or the strength of an argument stay with the exercise.

A [language notice](src/tutor/situations/notice.ts) records evidence about individual
expressions. Chats stay ungraded. Five minutes after the
last reply in a thread, a [chat notice](src/tutor/situations/chat-notice.ts) reads
the unchecked learner lines together. Only new sends carry this deadline.
Each point needs an exact quote from one learner line. The partner supplies
context. Images, pasted passages and quotations cannot establish mistakes.
A clear slip or a missing expression can lead to teaching. Casual wording,
style and typing slips need no practice.

Stored reflections remain available to practice. Each one covers the
exchange since the previous reflection.
Its private notice reads only lines the chat notice has yet to check. It
can record natural uses and only the flaws and needs the takeaways addressed.
The two paths share a worker and daily budget. A completed stretch costs
one model check regardless of its length. A failed call spends a check
and ends automatic work on those lines.
A private suggestion for refinement creates no error, grade, target or owed
exercise. Teach an unseen refinement before testing it.

- **Vocabulary lesson.** The learner steps through teaching beats. The
  completed lesson records the teaching, example sentences, source sense
  when available, graduation assignment and paired first recall. Finish the
  first recall before opening another lesson.
- **Contrast lesson.** When the learner has met at least one expression,
  the tutor can offer two examples that show where the expressions differ
  and where they overlap. No error or vocabulary target is required.
  After two other cards, a fresh situation asks which expression fits.
  Wrap up or a shortage of cards can bring that choice forward.
  **I already know this** on either step before answering closes the pair
  without a grade. The tutor remembers this in either order across days.
  The learner can still request that comparison or practise either word.
  **Skip exercise** rests both words until the next waking day. **Not
  worth studying** lets the learner choose which word to withdraw.
- **Sentence-first refresh.** Show the expression in a new sentence in the
  encountered sense. **I know it** advances, **Let me check** reveals the
  meaning and **Refresh my memory** adds a note and source callback. The
  `refresh` event records the sentence and help choice. A check adds
  `confirmed` or `forgotten` to the same ungraded attempt. Every choice
  reserves one typed recall in a fresh situation. Only that recall supplies
  a grade. Opening pinyin adds no practice evidence.
- **[Noticed correction](src/practice/noticed-lessons.ts).** A lesson quotes the learner's
  line and shows the change in context. The explanation names the wording
  used in the corrected sentence, including a simpler verb when that sounds
  more natural. A separable verb can take an aspect marker between its parts.
  A point from an unreflected chat needs teaching even when the expression
  already has a practice history. For a reach, the quote anchors the missing
  expression. Teach it in context and elicit it in the paired recall.
  Targets from one slip can share the lesson. Its event stores a prepared
  recall, separate from vocabulary
  graduation. The recall and its spacing carry across sessions. Its answer
  supplies evidence for the original target. See the [practice examples](README.md#the-record-and-priority).

## Attempts and grading

### Typed recall and choice

Each typed recall asks for one expression. For a comparison, use one
Mandarin sentence with one blank where the difference matters. Explain
both expressions after the attempt. Each accepted alternative works alone.
Keep lists of separate answers joined with 、 out of every entry. A single
thought can include commas or an embedded enumeration.

A standalone word can use a short English equivalent. Signal a specialized
sense or field when needed. Mark any brief example with “e.g.” or similar.
A new cloze starts with the shortest natural English hint that evokes the
missing idea, then the Mandarin sentence. Keep small words like 是
in 被认为是 and cue the object inside a short phrase like 把这件事看得太绝对.
For a pattern across clauses, test one complete part and keep the rest
visible, as in 我们____改坐火车，是因为航班取消了。 The learner supplies 之所以.

Typed recall and choice show one situation in about one line. Show the
decisive moment once. Leave a second version with a small change for
the explanation if the contrast helps. Idioms
generally belong in what the speaker is doing, such as giving advice.
The hint and sentence together must give a fair chance to answer.
Writers can sharpen the cue or accept other answers that fit.

The learner can open a faithful English translation of the sentence.
The English hint and translation use gender only when the Chinese shows
it. For 小雨 alone, use the name or neutral wording. 她 supports “she”.
Opening the translation preserves the draft and leaves the answer hidden. Feedback and
history always include the translation. Graders get the wording the
learner saw, including the translation only if opened. Opening it carries
no penalty and has no role in scheduling.

Before serving an older card, check for clear answer lists and copied
passages, including in paired exercises. Discard a faulty cue without
recording practice. Reviews and promised follow-ups remain due. Keep
other older cue formats and leave the current card and past answers alone.

On typed recall, a [possible typo](src/practice/recall-typo.ts) can prompt one check
before revealing the answer. Only the submission the learner keeps counts.
On first attempts and retries, the rule accepts the reference and listed
alternatives. For a nonmatch the journal saves the pending submission before
the tutor reads the completed sentence, or the answer on its own if there
is no blank. Natural wording that meets the visible cue earns full credit.
For example, in “孩子该不该用手机？我觉得不能____，还得看孩子多大。”
both 一概而论 and 把事情看得太绝对 work. If the hint explicitly asks for
把…看得太绝对, only the second meets that requirement.
[Grading comparison](docs/evaluation/trials/2026-12-22-typed-recall/README.md)

**Correct** confirms what the learner wrote. Any tutor comment follows it,
then the card’s answer appears as another option for this cue. Spacing or
punctuation alone never calls for a second option. A Tutor link can reopen
the specific answer with the same feedback. Opening the link records no new
attempt.

On a typed miss, the tutor's comment starts with how the learner's own
words sound and what they convey in the visible cue. Give one useful
point, such as why a phrase sounds awkward and how to fix it. Acknowledge
what works in the learner’s wording. Show how a clearly requested form
fits and treat extra detail in the reference as optional.
[Feedback comparison](docs/evaluation/trials/2026-12-21-recall-feedback/README.md)

When the learner gets the target right and the intended meaning remains
clear, a small typing slip elsewhere earns credit with a brief fix. For
example, 同时 for 同事 can pass on a card practising 之所以…是因为….
It misses on a card practising 同事. An extra or missing 了 matters when
了 is the teaching point. A change of meaning or a failed attempt such as
把事情看太绝对 still misses. A forgiven slip creates no retry, follow-up
exercise or correction lesson.

An ambiguous cue can leave evidence for both
readings without changing the grade. If the tutor returns no usable
decision, the Journal records a miss with
`rule_fallback`, shows the prepared explanation and keeps the ordinary retry.
The [answer record](design/architecture/tutor.md#typed-recall-and-the-answer-evidence-ledger)
separates the effective grade from interpretations and shadow judgments.

A choice is graded against the expected option. Correct choices count for
recognition and can close session work. Each pair of target and competing form
has its own [contrast history](src/practice/contrast.ts). Correct choices on two distinct
local days retire the pair. A later substitution reopens it and resets its count.

When a pair retires, the journal [schedules one review](design/practice-curation.md#scheduled-reviews)
for the next local day, starting at midnight. The learner types the practised
expression in a new Mandarin sentence. Several retired pairs for the same
expression share that chance. A vocabulary lesson with an assigned schedule
already covers the expression. A correct typed recall elsewhere after
retirement also clears the obligation.

One graded attempt settles this review. A miss or **Show me** gets the usual
feedback and retry without starting a vocabulary schedule. Skipping rests
the expression as usual. Flagging the recall removes its grade. In either
case the review remains due. Withdrawing the expression cancels the review.
A pair stops contributing if it reopens, the learner says they know it, or
a flag leaves it short of two correct days. Finishing it again earns a new
recall. Only retirements recorded after the journal first opens with this
rule qualify. Earlier correct days still count toward an unfinished pair.

The [contrast lesson](design/practice-curation.md#contrast-lessons) checks
recognition of one difference. Its lesson and quiz create no vocabulary
targets, graduation schedules or word retries. The quiz records the
chosen answer and grade. The quiz itself opens no typed review.

**Show me** on recall or choice records an incorrect attempt with outcome
`revealed`. It differs from a submitted wrong answer but has the same
effect on priority and the recall schedule.
A flag discounts the named attempt as learning evidence without deleting it.

**Skip exercise** moves past any unanswered card, including a partially
viewed lesson or a revealed read check awaiting self-assessment. A `skip`
event identifies the exercise, its kind and the expressions it practises.
Those expressions rest until the next waking day.
A card without an expression simply goes away. Time spent before skipping
or leaving a card unfinished counts. A skip adds no attempt, teaching,
grade or schedule credit. Earlier misses and reveals stay on record.
Skipping a lesson opens no first recall, and the tutor can select the
lesson again later.

Daily mix can return to owed work, including a first recall after a
completed lesson, with a fresh cue. On answer feedback, **Skip for today**
sets aside the chosen retry until local midnight and keeps the original grade
on record.

### Retries and corrections

In Daily mix a miss normally reserves a retry. Feedback can keep it, release
the work from that miss or supply a fresh contrast. Release preserves the
grade and independent work owed to other cards. A correction for the same
target can share its retry. A correction for another expression can reserve
its own recall.

When a long typed answer bundles several useful expressions, the tutor can
[focus on a part](docs/evaluation/trials/2026-12-21-phrase-parts/README.md)
after a miss. Prefer the spot where the learner sounded a little unnatural.
For example, 升级了 after 称为 describes an event where the speaker needs a
label. A new sentence about a library renovation can give 全面升级 another
use. If the learner already wrote 一次全面升级, look instead at what they
needed to say about visibility. Keep a whole unit such as 看不出来 together.

Usually one part earns a turn. Two need separate reasons, and sometimes
the original retry is enough. Each part is a fresh short recall with
its own target and follows the usual gap and **Wrap up** rules. The parts
replace the full retry for this session unless the tutor deliberately
keeps it for a separate purpose. If the follow-up cannot be reserved, the
ordinary retry stands. The learner can set aside either part independently.
The tutor can choose this follow-up for an initial submitted miss.

A [single-word lapse](src/practice/word-lapse.ts) needs two successes after the latest
miss unless released or set aside. The original exercise remains available
while fresh clozes are prepared. Expressions and constructions need one
success on the retry. These counts govern session work independently of
graduation.

### Recognition and open writing

- **Read check.** Revealing the meaning records teaching even if the learner
  leaves. **Knew it** or **Didn't know** then records an ungraded recognition
  attempt. Neither changes admission, recall strength or graduation.
- **Open writing.** New open cards are paused by default, including everyday
  questions, material-based prompts, retries and requested cards. Opening
  the journal removes unanswered open cards from every practice queue,
  including the active card, without recording a miss, skip or withdrawal.
  Records stay in the journal. Re-enabling open writing makes future cards
  eligible and leaves previously removed cards retired. To enable it, set
  `JOURNAL_OPEN_WRITING=1` in the journal directory’s `.env` and restart. Answered cards stay
  readable, including their [reading notes](design/practice-curation.md#writing-from-a-reading).
  Feedback can finish and keeps its ungraded judgment in `landed`. Target
  use can inform priority independently. Practice hides **Less of this topic**
  during the pause and retains saved topic preferences. Writing in chats,
  Tutor and elsewhere in the journal remains available.
- **Sentence revision.** Feedback on an answered open card can reserve a
  fresh sentence with the same flaw. A natural edit that preserves the meaning and fixes
  the point earns credit. The revision has its own grade within the session,
  separate from the original answer's aptness. It has no word target or
  graduation schedule.

## Recall and graduation

[Lifecycle replay](src/practice/lifecycle.ts) uses the random policy and version recorded
on the vocabulary lesson. The first interval starts at teaching or the
latest miss. Subsequent intervals start at the preceding clean recall.

| Policy | Intervals in local calendar days | Clean recalls to graduate |
| --- | --- | --- |
| A | 1, 1 | 2 |
| B | 1, 3 | 2 |
| C | 1, 3, 7 | 3 |

Only a correct typed recall on or after its due day advances the schedule.
An earlier recall can close session work. A miss on recall or choice resets
the schedule, even after graduation. The first typed recall at least 14 days
after graduation is the check-up. Passing ends the schedule. The journal brings
back each due recall by rule until the schedule ends or the learner
withdraws the expression. Mistakes remain evidence for the tutor.
The [priority report](src/tools/priority-report.ts) also replays
each policy in shadow to compare check-up results and recalls to graduation.

[Weakness tracking](src/practice/priority.ts) separately counts clean days after a need,
flaw or other qualifying weakness, including older teaching without an
assigned policy. A correct recall or natural use outside practice can earn
a clean day here. Two distinct clean days settle the weakness. Neither a
correct choice nor use in open practice earns a clean day.
