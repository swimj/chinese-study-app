# Why a recall for 从外看 can end up testing 看不出来

**从外看 is a valid target for “looking from the outside.”** In
从外｜看不出来, 看 belongs to 看不出来 (“can’t tell”). The Journal accepts
the first three characters as evidence for 从外看. To locate the mismatch,
compare the recorded target, the curator’s focus and the writer’s answer.

## Reproducing the mismatch

The [offline reproduction](../src/practice/target-use.test.ts) starts with a valid target,
its gloss and the observation “从外看，这座楼像个车站。” A scripted curator
selects them together. A scripted writer supplies one of two six-character
answers. The real Journal validates and serves both under 从外看.

| Completed exercise | What the learner retrieves |
| --- | --- |
| 这家店**从外看很普通**，里面却很漂亮。 | 从外看 introduces how the shop looks from outside. The extra words are useful practice. |
| 这扇门修过，**从外看不出来**。 | 从外 supplies the viewpoint and 看不出来 says the repair is hard to detect. The characters span two units. |

1. The [curator](../src/practice/curation-report.ts) chooses a focus. For direct recall,
   [`supportedIntroduction` and `generateCard`](../src/journal.ts) pass the target,
   available gloss, focus and encounter to [`practiceGen`](../src/tutor/situations/practice.ts).
   The observation can supply that encounter. The writer supplies the answer.
   The Journal copies the selected form separately into `card.targets`.
2. [`checkExercise`](../src/tutor/situations/core.ts) checks the cue.
   [`splitsRecallTarget`](../src/tutor/situations/recall.ts) catches a shorter answer
   leaving part of the target printed outside the blank. Here the full
   spelling is inside the answer.
3. During [preparation](../src/practice/curation-worker.ts), [`planGap`](../src/journal.ts) calls
   [`recallsForm`](../src/practice/noticed-targets.ts). Its helper `citedSpan` accepts
   `answer.includes(form)` immediately. Neither asks which words the characters
   belong to, so the draft passes without a rewrite.

The [edge probes](../src/reading/target-boundaries.test.ts) show why segmentation alone
cannot settle this. The [reader](../src/reading/reader-match.ts) with the v1 lexicon
misses the cut and flags valid components of 北京大学. Adding 看不出来 to
a test lexicon exposes the overlap. Clear edges alone cannot establish meaning.

## Tracing a card

The [diagnostic labels](../src/server/diagnostics.ts) `target`, `noticed` and `observation`
describe [plan members](../src/practice/curation-pool.ts). They cannot tell you whether
the curator shifted the focus or the writer lost it.

In a [private trace](../RUNBOOK.md#trace-practice-curation) with
`--form 从外看 --json`, find the card by ID or `cards[].detail.actual.answer`.
Follow `pass` and `decision` to the matching `passes[].decisions[]`.
Compare `group.focus` and `preparation.plan.members` with
`preparation.card` and the served exercise. If the focus already calls
for “can’t tell,” review the grouping. If it calls for the outside
view and the prepared answer switches units, review the writer.

## How forms first enter the record

[Target history](../src/practice/target-history.ts) reports the current origin, linked events
in log order, matching judgments and lookup reviews. Compare `target.createdAt`
with callback, retry and judgment times. The first linked event can predate
the write. Lookups and imports can lack events. [`upsertTarget`](../src/storage/record.ts)
trims, rejects empty forms and merges exact spellings. Saving overrides origin
but preserves creation time. On the offline fixture, `node src/tools/journal-cli.ts trace --target 分心`
shows a notice at creation followed by a save.

| Path and origin | What chooses the form | Current checks |
| --- | --- | --- |
| [Feedback](../src/tutor/situations/feedback.ts) → [`callbackEvent`, `record`](../src/journal.ts) · noticed | Recall one expression from the reply. Contrast reuses the retry target. | Trimmed, contains Han, ≤40 UTF-16 units, reply substring, short reason, valid fresh cue. Requires a reservation. Revisions excluded. |
| [Phrase retries](../src/practice/phrase-parts.test.ts) · noticed | After a miss, focus on one or two reusable parts of the answer. | Each reserved part passes the feedback checks and must occur in the retry target as a shorter, distinct part. |
| [Retry answer](../src/journal.ts) · noticed | Inherits a shared form or `exerciseForm` (first target, expression, catalogue match or answer). | `retryOf`, Han in first target, exactly one target and a timestamp. No new model choice. |
| [Language notice](../src/tutor/situations/notice.ts) → [`recordNoticedTargets`](../src/practice/noticed-targets.ts) · noticed | Cite dictionary or grammar forms for needs and flawed uses in reflections, questions, annotations or open answers. | Nonblank, contains Han, ≤40. Needs quote learner evidence. The form can be absent. Natural uses alone never create targets. |
| [Quiet chat](../src/tutor/situations/chat-notice.ts) → [noticed targets](../src/practice/noticed-targets.ts) · noticed | Cite the expression to teach for a slip or reach in Talk or quick chat. | Han, ≤40. Quote one learner line in the specified turn. A slip also quotes the faulty words. Teach before recall even for an existing target. |
| [External triage](../src/tutor/situations/external-triage.ts) → [correction](../src/tutor/external-triage.ts) · noticed | Cite a natural replacement for an attributable slip. | Unique, trimmed, single-line Han-containing forms ≤40. Distinct flawed text quoted in one learner line, gloss and explanation required. |
| [Word intake](../src/tutor/situations/word-intake.ts) → [`finishWord`](../src/intake/word-intake.ts) · saved | Direct input, [Home](../src/tutor/situations/capture.ts) or external word routing. Preserve fixed expressions and clarify uncertain boundaries. | Home checks a source substring and Han (≤320). External words must match a supplied form or learner text. Ready titles contain Han and appear in their examples. Changing or splitting the initial title requires clarification. Reuse can skip generation. |
| [Tutor stash](../src/tutor/situations/ask.ts) and existing Word pieces → [`syncTargets`](../src/journal.ts) · saved | Explicit save of the intended expression and sense. Existing titles also sync on upgrade. | [`checkAction`](../src/tutor/situations/core.ts) requires nonblank title and detail. Sync takes every Word title, including intake, independently of practice admission. |
| [Lookup admission](../src/intake/lookup-admission.ts), including [reruns](../src/tools/admission-rerun.ts) · lookup | [Context lookup](../lookup-experiment/models.ts) seeks the smallest natural unit covering a tap but preserves exact selections even across boundaries. [Admission](../src/tutor/situations/admit.ts) judges usefulness. | [Reader](../src/reading/reader-lookup-service.ts) checks occurrence or exact selection. Two gestures per form and sense qualify for review. Only an affirmative decision on the supplied form writes it. |
| [Hosted import](../src/tools/hosted-import.ts) · imported | Copy studied or stashed vocabulary. No model. | Export schema requires nonempty `hanzi`. No linguistic check. |
