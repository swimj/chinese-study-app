# Why a recall for 从外看 can end up testing 看不出来

**从外看 is a valid target for “looking from the outside.”** In
从外｜看不出来, 看 belongs to 看不出来 (“can’t tell”). The Journal accepts
the first three characters as evidence for 从外看. We reproduced this
failure in exercise preparation. **Improve the recall writer’s instructions
and examples. Leave target creation and answer length alone.**

## Reproducing the mismatch

The [offline reproduction](../target-use.test.ts) starts with a valid target,
its gloss and the observation “从外看，这座楼像个车站。” A scripted curator
selects them together. A scripted writer supplies one of two six-character
answers. The real Journal validates and serves both under 从外看.

| Completed exercise | What the learner retrieves |
| --- | --- |
| 这家店**从外看很普通**，里面却很漂亮。 | 从外看 introduces how the shop looks from outside. The extra words are useful practice. |
| 这扇门修过，**从外看不出来**。 | 从外 supplies the viewpoint and 看不出来 says the repair is hard to detect. The characters span two units. |

1. The [curator](../curation-report.ts) chooses a focus. For direct recall,
   [`supportedIntroduction` and `generateCard`](../journal.ts) pass the target,
   available gloss, focus and encounter to [`practiceGen`](../situations/practice.ts).
   The observation can supply that encounter. The writer supplies the answer.
   The Journal copies the selected form separately into `card.targets`.
2. [`checkExercise`](../situations/core.ts) checks the cue.
   [`splitsRecallTarget`](../situations/recall.ts) catches a shorter answer
   leaving part of the target printed outside the blank. Here the full
   spelling is inside the answer.
3. During [preparation](../curation-worker.ts), `planGap` calls
   [`recallsForm`](../noticed-targets.ts). Its helper `citedSpan` accepts
   `answer.includes(form)` immediately. Neither asks which words the characters
   belong to, so the draft passes without a rewrite.

Confidence in this mechanism is high. Both fixtures reproduce the
[diagnostic labels](../diagnostics.ts) `target`, `noticed` and `observation`.
These combine [plan members](../curation-pool.ts). An existing target can
supply the first two, an open answer the third. The labels cannot tell us
whether the original curator shifted the focus or the writer lost it.
No model ran and no private history was inspected.

## Confirm the exercise on a private copy

From the repository root, use an existing [copy](../RUNBOOK.md#where-journals-live)
in `.local/live-copy.sqlite`. Both commands run read-only and reject the live
file. Keep the output private.

```sh
JOURNAL_DB= JOURNAL_PROFILE=copy node journal-cli.ts trace --form 从外看 --json
JOURNAL_DB= JOURNAL_PROFILE=copy node journal-cli.ts trace --target 从外看
```

In the first trace, find the card by ID or `cards[].detail.actual.answer`.
Follow `pass` and `decision` to the matching `passes[].decisions[]`.
Compare `group.focus` and `preparation.plan.members` with
`preparation.card` and the served exercise. If the focus already calls
for “can’t tell,” review the grouping. If it still calls for the outside
view and the prepared answer switches units, review the writer. Older
records may lack these details. The second trace gives the target history.

## Would a check help?

The [edge probes](../target-boundaries.test.ts) tap both ends of a literal
occurrence with the [reader](../reader-match.ts). Stock v1 gives
从｜外｜看｜不｜出来. Adding 看不出来 to a test lexicon flags 从外看 on the
right and 不出来 on the left while preserving 看不出来. A crossing warrants
inspection. Clear edges alone cannot establish meaning.

| Option | What it catches | Potential false rejections |
| --- | --- | --- |
| Leave preparation alone | The current test catches missing spellings but misses this overlap. | No new rejections. |
| Improve `practiceGen` | Have the writer read the filled sentence and check what the target contributes in its intended sense. This can catch split complements. | An overcautious writer may avoid valid longer phrases such as 从外看很普通. |
| Check segmentation during preparation | Flag a token crossing either target edge when both directions agree. V1 misses this case. | 北京 or 大学 inside 北京大学. Requiring a dictionary entry would also lose names and unlisted expressions. |
| Second model before accepting the draft | Compare the filled sentence with the focus, target and gloss. Can catch changes of sense even at clean boundaries. Adds a call. | Ambiguous readings, idioms and flexible constructions. |

**Follow-up.** Compare the current and revised exercise writer on paired
synthetic cases. Count wrong uses and retained good answers, including
全面升级, 把…看得太绝对, 被认为是, 王小明 and 顺手关灯. Consider a separate
review only if errors persist. A creation check would see a valid
target before the problematic sentence even exists.

## How forms first enter the record

[Target history](../target-history.ts) reports the current origin, linked events
in log order, matching judgments and lookup reviews. Compare `target.createdAt`
with callback, retry and judgment times. The first linked event can predate
the write. Lookups and imports can lack events. [`upsertTarget`](../record.ts)
trims, rejects empty forms and merges exact spellings. Saving overrides origin
but preserves creation time. On the offline fixture, `node journal-cli.ts trace --target 分心`
shows a notice at creation followed by a save.

| Path and origin | What chooses the form | Current checks |
| --- | --- | --- |
| [Feedback](../situations/feedback.ts) → [`callbackEvent`, `record`](../journal.ts) · noticed | Recall one expression from the reply. Contrast reuses the retry target. | Trimmed, contains Han, ≤40 UTF-16 units, reply substring, short reason, valid fresh cue. Requires a reservation. Revisions excluded. |
| [Phrase retries](https://github.com/swimj/chinese-study-app/pull/866) · noticed | After a miss, focus on one or two reusable parts of the answer. | Each reserved part passes the feedback checks and must occur in the retry target as a shorter, distinct part. |
| [Retry answer](../journal.ts) · noticed | Inherits a shared form or `exerciseForm` (first target, expression, catalogue match or answer). | `retryOf`, Han in first target, exactly one target and a timestamp. No new model choice. |
| [Language notice](../situations/notice.ts) → [`recordNoticedTargets`](../noticed-targets.ts) · noticed | Cite dictionary or grammar forms for needs and flawed uses in reflections, questions, annotations or open answers. | Nonblank, contains Han, ≤40. Needs quote learner evidence. The form can be absent. Natural uses alone never create targets. |
| [Quiet chat](../situations/chat-notice.ts) → [noticed targets](../noticed-targets.ts) · noticed | Cite the expression to teach for a slip or reach in Talk or quick chat. | Han, ≤40. Quote one learner line in the specified turn. A slip also quotes the faulty words. Teach before recall even for an existing target. |
| [External triage](../situations/external-triage.ts) → [correction](../external-triage.ts) · noticed | Cite a natural replacement for an attributable slip. | Unique, trimmed, single-line Han-containing forms ≤40. Distinct flawed text quoted in one learner line, gloss and explanation required. |
| [Word intake](../situations/word-intake.ts) → [`finishWord`](../word-intake.ts) · saved | Direct input, [Home](../situations/capture.ts) or external word routing. Preserve fixed expressions and clarify uncertain boundaries. | Home checks a source substring and Han (≤320). External words must match a supplied form or learner text. Ready titles contain Han and appear in their examples. Changing or splitting the initial title requires clarification. Reuse can skip generation. |
| [Tutor stash](../situations/ask.ts) and existing Word pieces → [`syncTargets`](../journal.ts) · saved | Explicit save of the intended expression and sense. Existing titles also sync on upgrade. | [`checkAction`](../situations/core.ts) requires nonblank title and detail. Sync takes every Word title, including intake, independently of practice admission. |
| [Lookup admission](../lookup-admission.ts), including [reruns](../admission-rerun.ts) · lookup | [Context lookup](../lookup-experiment/models.ts) seeks the smallest natural unit covering a tap but preserves exact selections even across boundaries. [Admission](../situations/admit.ts) judges usefulness. | [Reader](../reader-lookup-service.ts) checks occurrence or exact selection. Two gestures per form and sense qualify for review. Only an affirmative decision on the supplied form writes it. |
| [Hosted import](../hosted-import.ts) · imported | Copy studied or stashed vocabulary. No model. | Export schema requires nonempty `hanzi`. No linguistic check. |
