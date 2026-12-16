# The journal's learning model

This document is for anyone changing how the journal decides what the learner
practices, how it records learner activity, how it teaches, or how the hosted
app's learners and data will move into it. It explains where the product is
going, the principles that rule ideas in or out, and what remains open. The
[README](README.md#the-record-and-priority) explains the current mechanisms;
[Media on the board](MEDIA.md) covers pictures. [The journal's interface](DESIGN.md)
covers how the learner sees all of this.

The principles are product decisions. Change them only with Justin and
update this document when they change. Thresholds and weights are policy
and may change through dogfooding.

The [December practice note](design/practice-from-encounters.md) records how
to weigh encounters and the rationale for a sentence-first refresh.

## Daily practice

Practice has a target of ten active minutes per waking day. Time on cards
accumulates across short sittings in Daily mix and Past mistakes. The learner
can keep practising as long as useful work is available, including after
reaching the target. In Daily mix, **Wrap up** finishes the work already
opened by lessons, refreshes, corrections and misses. Each open expression
keeps its own follow-up.

The [tutor compares learning opportunities](design/practice-curation.md)
in the background and prepares the strongest next steps. A question about
several expressions in a poem can be one opportunity to understand the verse.
A deliberate save from another reading may be a better use of practice time.
Admission allows teaching an expression. The tutor decides whether to teach
it and what the learner should be able to do afterwards.

Daily mix honours work already begun and explicit practice requests. Each
new opening takes the next eligible prepared card. If nothing is ready and
there is no work left to finish, the learner sees
**Nothing more ready right now**. This can happen before the daily target.
They can check again later.

## Where this is going

The journal is a new app. The [local prototype](README.md) runs separately
from the hosted study app. The longer-term plan is to move the journal
into the hosted server, keeping only a bare shell (sign-in, hosting,
validation) and replacing everything above it. Every learner moves over at
once to a fresh start with good onboarding; production never supports old and
new behavior side by side. This is a migration in the logical sense only: no
backward compatibility, and storage may mix relational, document and other
stores, each covered by per-learner access checks, backup and restore.

The hosted app was a prototype that restricted learning to words so its
behavior stayed predictable. The journal takes the next step: a hazy,
agent-managed set of things to train, organized around the learner's own
language rather than around fighting forgetting. The spike is where the model
is shaped while iteration is cheap; the hosted build is planned separately once
it holds.

The north star, not built yet, is a holistic tutor that forms a map of the
learner's abilities from everything they give it, including strengths that
show up in open answers, not only from exercises aimed at one target.

## Vocabulary

- **Pieces**: things with an identity that the learner brought in or made:
  readings, saved words, notes, takeaways, conversations. The scrapbook
  arranges pieces; the tutor may occasionally leave one.
- **Record**: the append-only history of what happened. *Events* hold the
  learner's own words and what they responded to; *judgments* are separate
  interpretations of events that name the model and prompt that made them and
  can be rerun. The record is mostly invisible. [Traces on individual
  pieces](DESIGN.md#later) are a possibility for later.
- **Opportunities** describe what the learner could learn, including a
  particular sense, pattern or distinction. The record keeps the tutor’s
  intentions, evidence and decisions even when practice never follows.
- **Internals** include practice queues, background jobs and materialized views.
- **Targets**: what the learner trains: words with their uses (senses),
  expressions and constructions (patterns with slots, such as 本来想…结果…),
  all first-class.
- **Days**. The **waking day** starts at 4 a.m. in the learner’s time zone
  and governs daily practice progress and pool renewal. Practice
  at 1 a.m. counts toward the preceding waking day. Recall schedules, clean
  days and other day-based learning rules use the learner’s local calendar
  day, which starts at midnight. The journal stores times as UTC instants and
  derives both day keys in the learner’s time zone.

Targets are distinct from the reader's **dictionary** (`reader-catalog.ts`): a
shared lexical catalog of readings and senses that grows from lookups. The
dictionary says what a form can mean; a target says the learner is training it.

The line is between things and traces, not between learner content and
annotations: a margin note is a piece and also produces record entries.
"Journal" in the code means the whole store; prefer these terms in design.

Learners curate the scrapbook independently of the learning record. Archiving
or deleting a board item changes what appears there. Deleting a margin note
also removes it from the passage or conversation where the learner wrote it.
Its recorded event, judgments, and any practice targets keep their own lifecycle.

A ChatGPT tutoring chat can contribute an **External tutor** note to the
scrapbook. The linked event keeps the relevant Mandarin forms, the learner’s
own wording, the difficulty, whether the learner asked to save it, its ChatGPT
source, and the time of capture. Feedback ChatGPT already gave has its own
field. The journal tutor reviews each new note, using the learner’s quotation
as evidence and the outside tutor’s explanation as context. The note retains
its original text and gains the destinations and a reason the learner can read.

- A word or expression goes through intake and admission. A learner-requested
  capture supplies save intent for its routed words. A capture initiated by
  ChatGPT supplies ask intent. Both receive an admission judgment. A later
  explicit save of a spelling can reopen a learner withdrawal. A model-initiated
  capture preserves that withdrawal, even when admission judges the word useful.
- A specific slip needs flawed Mandarin in an identifiable line of the learner’s
  own wording. Its first attributed correction can introduce a new target or
  teach the correction for an existing word. An existing correction keeps its
  lesson and recall history. Each new observation retains its own source.
- A broader difficulty can supply material for open writing. A memory or a
  point with too little evidence stays a note. Independent learning points in
  one capture can take different routes.

Routed intakes, correction evidence and material identify the original note.
A word piece can be shared by several intakes. Reopening the journal or
retrying the same capture preserves the destinations already recorded.

## Principles

1. **The log is the source of truth.** Learner events are immutable. Teaching
   and curation decisions also belong to the record. Preserve what was known
   and decided at the time. Rebuild current state from that evidence, including
   after targets are merged or split. A target's state is always derived.
2. **Priority, not memory.** The app does not exist to fight forgetting; with
   an explosion of possible targets that framing becomes a burden. Forgetting is
   fine while the overall trend rises. Priority comes from everything the
   learner does. Priority can motivate memory practice over a bounded span, as
   an athlete's strength block serves the season: some memory improvement is
   essential, but it stays subordinate to priority. *Rules out:* SRS-style
   maintenance of every target on a schedule, lifetime maintenance, and
   validating that everything cycles back.
3. **Production is the product.** The strongest signal is the learner's
   produced language, especially where they reached for something they lacked.
   The experience is keyed off speaking and writing (writing is the early proxy
   for speech); there is no design for long-term quiet learners. The design work
   is making production low-stakes and easy to fall into.
4. **What the learner sees is decoupled from scheduling.** Open answers get
   feedback without a grade; judgments feed priority internally. Scheduling is
   an internal construct, never a product feature (the SRS mistake).
5. **One tutor voice.** The tutor responds in the moment. Later judgments
   must respect what the tutor accepted or explained. In Talk, **Reflect
   with tutor** reviews a stretch of conversation. The language notice can
   recognize uses throughout that stretch, but records flaws and needs only
   where the reflection’s takeaways addressed them.

   The tutor may keep a private reserve of other possible refinements in
   the learner’s own lines. Spotting a possibility creates no learner error,
   grade or owed exercise. Introduce an unseen refinement in a small lesson
   before testing it. Record teaching on a reply’s first confirmed display,
   an explicit reveal or a finished lesson. A mention or undelivered reply
   leaves teaching unconfirmed. Seeing an explanation leaves mastery open.

   The [two-character design](DESIGN.md#two-characters-where-structure-lives)
   also counts a partner’s explanation or recast as something the learner
   has seen. Direct practice from those moments is a later possibility.

6. **Targets are hazy and agent-managed.** The agent creates and merges targets;
   near-duplicates and messy data are expected. Identity is the exact form for
   now.
7. **One practice surface; form follows what it measures.** An exercise has an
   origin and a grader, and each form measures something different. Real
   production is set off by an intention or by the words already said, like
   predicting the next word; nothing on the page offers the answer.
   - **Bounded exercises test targets.** Typed recall is the default for a new
     word, a word being reviewed or settling, and a weakness from the
     learner’s own language. For example, the slip 有意思的避开下乡 can lead
     to a recall of 有意. A short English cue like “Wick trimmer” can directly
     evoke 烛芯剪. For a construction or collocation, prefer a natural Mandarin
     sentence with a single blank and a short English frame. The surrounding
     words give the learner the rhythm of the sentence. After 会被认为荣誉,
     the tutor can explain the role of 是, then ask the learner to supply all
     of 被认为是 in 这部电影____中国电影史上的一部经典之作。

     The main answer and listed alternatives are graded by rule. For any
     other submission, on a first attempt or a retry, the
     tutor judges whether the wording fits the full cue and demonstrates the
     intended skill. On a card practising 把…看得太绝对, 把事情看得太绝对
     supplies the construction with a different object. 一概而论 conveys a
     similar opinion and leaves that construction to retrieve. A valid
     alternative counts as a correct recall for open practice work, priority
     and graduation. A correct answer shows **Correct** and the reference. When
     the tutor credits an unlisted answer, its reply explains why it fits.
   - **A genuine miss gets feedback and a chance to practise again.** The
     explanation addresses the cue and the learner’s answer, with any
     reference to earlier practice named explicitly. A cue that supports
     another reading can leave evidence about both readings. The tutor can keep
     the retry, release work from the miss, or ask for the target in a fresh
     situation where the difference matters. A release closes work from that
     miss, including a single-word lapse. Recalls owed to another lesson,
     refresh or correction keep their place. If the tutor cannot return a
     usable decision, the rule miss supplies the grade and the learner gets
     the card’s prepared explanation and ordinary retry. The recorded grade
     governs Past mistakes, priority and the target’s lifecycle.
   - **Teach a noticed correction from the learner’s words.** When the background
     notice identifies a flawed use in the learner’s own writing and creates a
     target for it, its first practice card quotes their wording, acknowledges
     the point they were making and shows the change in context. One slip can
     introduce both a construction and the word the learner used. When a
     comparison helps, a separate step explains which pattern fits their point
     and shows how the other wording works for a different intention. After two
     other cards, Daily mix asks them to recall the corrected pattern in a fresh
     situation that avoids the comparison’s setting and register. The gap
     carries across sessions.
   - **A possible typing slip gets one pause.** Before grading a typed recall,
     the journal can ask the learner to check what they entered. The answer
     stays hidden. Only the submission the learner keeps supplies evidence for
     priority and graduation.
   - **A refresh asks how much help the learner wants.** Reserve this for
     unfamiliarity with the expression itself. Show it first in a fresh
     sentence using the sense the learner encountered. Highlight the
     expression. The surrounding words are available for incidental lookup.
     **I know it** moves on. **Let me check** shows the meaning, then the learner can
     say **I had it right** or **I’d forgotten**. **Refresh my memory**
     adds a brief explanation and a callback to the reading, chat or word
     intake. Each response leaves one follow-up open.
     After two other cards, a fresh situation calls for the same word in typed
     recall. The opening records the help requested and any reported
     outcome of a check. The graded follow-up
     supplies the evidence for priority and graduation.
   - **A correction can earn another turn.** When practice feedback supplies an
     expression the learner was reaching for, the tutor can choose one fresh
     situation where the learner could use it again. Most corrections stand
     on their own. A corrected expression chosen for practice stays open until
     the learner recalls it in an accepted form or skips it for the day. Each
     recall supplies evidence for priority.
   - **A writing correction can return as a sentence to revise.** When a
     language point merits another turn, the tutor can give the learner a
     fresh sentence with the same flaw after two intervening cards. A natural
     edit earns credit when it keeps the intended meaning and fixes the point.
     For 我可不可以明天再交吗？, either dropping 吗 or changing 可不可以 to 可以
     works. A miss gets a brief explanation. Each revision belongs to one
     session and records its own grade alongside the original answer's aptness.
     Word priority and graduation continue to use their existing evidence.
   - **Choice practises a specific contrast.** A repeated miss, or a slip in the
     learner’s own Chinese followed by a bounded exercise, can lead to a choice
     between the target and the form they confused with it. A correct choice
     shows **Correct** and the expected form. Two correct choices on separate
     learner-local days retire that comparison. The expression
     stays in typed recall under its usual priority and graduation rules. A later
     miss or slip using the confused form reopens the comparison and starts its
     recognition count again. Each distractor has its own count. Only recall
     or independent use can earn a clean day.
   - **A read check practises recognizing a word on sight.** Daily mix can
     revisit a sense the learner looked up in different readings or practice
     cards, or a word they recently learned in a lesson. The learner sees the
     hanzi in its original sentence when available, recalls the meaning and
     reading, then reveals the answer. **Knew it** and **Didn't know** record
     recognition only. Admission, recall strength, clean days, graduation and
     Past mistakes depend on their own evidence.
   - **A reminder ends with recognition.** A light reminder competes with
     all other practice. It can bring back an expression, a pattern or a
     distinction such as 感觉 and 觉得. It needs recorded teaching of that
     precise point. Without it, teach the point first. **Good reminder**
     brings it back sooner and **I've got this** spaces it further out.
     Neither response earns recall credit or opens further work.
   - **Asking for a reveal is a recorded attempt.** On typed recall or choice,
     **Show me** reveals the expected answer immediately. The tutor offers one
     short memory hook for the expression. The record distinguishes a reveal
     from a wrong answer. Both raise priority, reset a taught word’s schedule,
     and qualify the exercise for missed-exercise practice. Daily mix returns
     to the target after two other cards when material allows. A
     single word stays open for two correct answers after its latest lapse.
     Fresh clozes ask for the same sense in different situations. The original
     exercise stays available throughout, including when the tutor is offline.
     A correct choice contributes to session completion as recognition.
     Expressions and constructions need one success on the retry the learner receives.
     A correction on the same target can serve as its retry. **Skip for today**
     keeps the original attempt and sets the target aside until the next learner day.
   - **The learner decides when an expression is worth studying.** On a word
     card, **Not worth studying** skips the current card and withdraws the
     chosen spelling from all practice, including comparisons and correction
     lessons built around it. Other words that share its characters stay
     eligible. The learner can choose **Undo** until they move past the next
     card. Both choices are events in the ledger. Neither adds a grade or a miss.
   - **Pronunciation help follows the answer.** Once practice shows the expected
     expression, the learner can hover or tap to check its pinyin when the
     reading is known. Reminders offer the same help. On a refresh,
     **Refresh my memory** includes the pronunciation with the lexical note.
     Opening pinyin adds no practice evidence.
   - **Open writing gives the learner something to communicate.** The tutor
     picks the format that suits the source material. It asks a focused
     question about a detail, gives a thought to express in conversational
     Chinese, or offers a Chinese line to revise for a particular effect.
     For example, a friend might appreciate a gentler way to suggest putting
     their phone away. For a reading, one accessible line can carry the whole
     prompt. The learner might restate it for a friend or use its pattern to
     describe something in their own life. When the material has already been
     used or another passage would invite the same conversation, the tutor
     can ask an everyday question. A habit or small decision should come to
     mind readily, leaving the learner free to find their own Mandarin.
     The card and its answer record identify an everyday question.

     After answering, **Less of this topic** asks the tutor to describe what
     the selected card invited the learner to talk about. Earlier open prompts
     can clarify that description only when they clearly share its subject.
     The attempt records the request. Practice carries the latest three descriptions
     across sessions and tells the tutor their ages so older preferences carry
     less weight. The tutor judges overlap when generating a later open card.
     Individual passages keep their place in the ordinary source rotation.

     Feedback considers how well the answer fits the
     situation (贴切). A reply that lands gets a brief acknowledgment and at
     most one teaching point. When the tutor raises a point, it explains why
     the wording needs a change and shows the learner’s sentence with the
     smallest edit that fixes it (original → fixed). The journal records the
     format and whether the answer landed. The learner sees feedback without
     a grade. Using a target in an open answer can inform priority.
     Graduation depends on typed recall.

   What matters is a good exercise in front of the learner, generated or
   reserved. Exercises start per-learner and disposable; quality improves
   mainly through generation, and an exercise flagged as bad never counts for
   or against the learner. *Rules out:* open production as the test of whether
   a target has landed, and a choice as evidence of unaided recall.
8. **The encounter starts teaching; it doesn't limit it.** Teaching keeps the
   hosted design: beats the learner steps through, depth chosen per word. It
   opens with a scene, not a definition, and is narrow to the learner's need by
   default. The tutor may judge that a word needs a second example of the same
   sense, another useful sense, or proper background ("vegetables"), but it
   does not cover every default sense. When the learner's own saved context
   carries a situation, that situation is the scene: the visible link between
   open-ended gathering and structured training. A saved example without a
   situation is not shown verbatim just because it exists. When a Chinese
   sentence has pinyin, the learner can hover over or activate its pinyin
   control to reveal the reading, including when revisiting a lesson. Exercises are
   generated from where the word is in its lifecycle.
9. **The tutor sets the pace for new words.** Weigh a new lesson and its
   follow-up against the value of other work, including words that are weak
   or settling. There is no backlog threshold that blocks new learning, no
   daily allowance and no fixed number of cards between new words.
   A new word returns in typed recall after two other cards. Practice completes
   that recall before opening another new-word lesson. If the learner leaves
   before a newly taught word's first recall, it is first in line when they
   return. The word then settles on a bounded recall schedule and graduates,
   as the hosted app's Solidify did. Graduation is an experiment: each newly
   taught word is randomly assigned one policy, recorded with its version, and
   all policies are also scored in shadow. Only bounded evidence counts: no
   choice, no open-production use.

   | Policy | Recalls after teaching | Graduates after |
   | --- | --- | --- |
   | A | 1 day, then at least 1 day | 2 clean |
   | B | 1 day, then 3 days | 2 clean |
   | C | 1, 3 and 7 days | 3 clean |

   A miss resets the schedule. Fourteen days after graduation, one typed recall
   checks every policy the same way. It is measurement, not maintenance, and a
   miss reopens the word like any miss. Due recalls compete for practice time
   once eligible. A backlog never takes over a session.
   Each policy reports its check-up pass rate and the recalls spent to
   graduate. Lifecycle state is derived from the record (principle 1).
10. **Old structure is scaffolding.** It stays only while new policies are
    missing; what earns its keep is promoted, the rest retires and is archived.
11. **Intake explains; admission is a separate judgment.** A reply to something
    the learner brought in explains it first, in the context they supplied, and
    mentions practice only afterwards, and only if the item was admitted. A
    deliberate save expresses interest. The question, its clarifications and
    the explanation kept in the scrapbook represent one encounter. A
    rerunnable judgment weighs whether producing the expression will help this
    intermediate-to-advanced learner in situations they are likely to meet or
    want to discuss. One encounter can establish a reusable pattern. Meeting
    the expression elsewhere or reaching for it in conversation strengthens
    its case. A curiosity can stay in the scrapbook. An explanation the
    learner saw can later support a reminder.

    A lookup shows that the learner needed help understanding a particular
    passage in Read, a line on a practice card, a message in Talk, or a tutor reply. Looking up text on a card
    leaves the exercise open and records no practice attempt. Even one lookup
    can inform the judgment on a save or an ask. Two
    independent lookups of the same form and sense make it eligible for a
    judgment of its own. Meeting it in distinct readings, cards, or messages strengthens
    the case for practice. The judge considers whether the learner is likely to produce
    it. An expression judged recognition-only from its first encounter can
    return in a read check, or in a reminder after teaching. The evidence
    stays in the reader ledger.

    When an expression loses its last admission, the journal retires that
    exact form from all practice. It drops queued cards and owed follow-ups
    for the form without recording a miss. The ledger keeps the lessons,
    answers and judgments. For a rejudged word, a
    later admission restores eligibility with that history. A learner removal
    also applies to words that never needed admission, such as a read check
    from a lookup. Automatic judgments respect the removal. Undo or another
    explicit save of that spelling lets the journal use its evidence again.

## What the hosted app contributes

The hosted app's production was single-word recall: typing one word into a
blank, 2–3 characters on average across about 44,000 answers. It is SRS
evidence, not produced language. Mistakes say more than correct recalls.

| From the hosted app | Becomes |
| --- | --- |
| Words, chosen senses and recall history (counts, last miss, latest wrong answers) | Targets with earlier learning evidence for the tutor to weigh |
| Unstudied words in the stash | Words waiting to be taught, like journal saves |
| Dismissals and production suppression | Learner preferences |
| Sense policy: inventory of uses, default useful senses, how senses are introduced | Teaching policy |
| Teaching beats and production-cue guidance | Adapted prompts for teaching and typed recall |
| Detecting poor exercises; reversing unfair lapses | Judgments that discount evidence and inform generation |
| Pure cues accepting several words | Crediting whatever target the learner actually used |

Stash membership stops mattering once a word has been studied; its main use was
sourcing new words to teach. Unstudied bulk-repertoire words are not imported.
**Dropped:** post-session feedback lessons, modes as a learner-facing concept,
the curated exercise bank and introductions (reuse only if they fit), frozen
sessions and closure fencing, proxy coverage rules, and the operator repair and
publication pipeline.

## Open questions

- **Authority.** When the judgment disagrees with the tutor, which wins? For
  now it flags disagreement and follows the tutor.
- **Tutor interpretations as judgments.** Reflection takeaways and feedback
  observations could feed the judgment as evidence; how, and in what order.
- **Avoidance.** Whether working around a target matters beyond situations that
  needed it; communicative success and target use are recorded separately. An
  open answer that does without an expression is not a weakness.
- **Teaching breadth**: how often the tutor's judgment should reach beyond the
  learner's need.
- **Target deduplication**: when the agent merges or splits, and how messy is
  acceptable. Saved passages are events but not yet targets.
- **Pieces gaining weight.** Not admitted now is not never: the same thing asked
  about in four situations shows an emerging theme worth teaching properly.
  New intakes, changes in qualifying lookup evidence and operator reruns can
  prompt another judgment. When other encounters should trigger one is open.
- **Dictionary and targets.** How a target's uses relate to dictionary senses,
  and whether one should seed the other.
- **Blessed exercises**: whether a reviewed shared set eventually beats
  generation on risk.
- **A view of what the app knows**: whether imported or other targets ever
  appear on the board as a summarized piece.
