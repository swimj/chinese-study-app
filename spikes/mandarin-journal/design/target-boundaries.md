# How 从外看 could enter practice

**Most likely, curation reused a `noticed` target.** Moderate confidence in
that route, low confidence in the first writer. Check feedback recall first.
Its substring check lets 从外看 through in 从外看不出来, cutting into
看不出来. A background notice is equally plausible if the learner wrote
the phrase.
**Improve instructions at the confirmed source. Skip a blocking check.**
The v1 lexicon misses this cut.

[Diagnostics](../diagnostics.ts) pool [candidate labels](../curation-pool.ts).
`target` means an existing row. `noticed` can come from origin, a correction
or a linked need or flawed use. `observation` is a separate learner line,
likely an open answer if the list is complete (chat adds `material` too).
It needn’t be the originating event.

[Card generation](../journal.ts) copies the selected form into `card.targets`.
[`recallsForm`](../noticed-targets.ts) accepts a substring of a longer answer.
The original form may have made sense elsewhere.

## Confirm on a private copy

From `spikes/mandarin-journal/`, use an existing [copy](../RUNBOOK.md#where-journals-live)
in `.local/live-copy.sqlite`. Keep the output private. Both commands open
SQLite read-only, reject the live file and make no model calls.

```sh
JOURNAL_DB= JOURNAL_PROFILE=copy node journal-cli.ts trace --target 从外看
JOURNAL_DB= JOURNAL_PROFILE=copy node journal-cli.ts trace --form 从外看 --json
```

Compare `target.createdAt` with [recorded evidence](../target-history.ts).
`events[0]` is the earliest linked event in log order. Later entries show
lessons, answers and other uses. Look for a time match with one of these.

- A `callback` and its `originalAnswer.context.tutorSaid` when available,
  or an answer with `context.retryOf`.
- A `notice-v*` judgment’s need or flawed use, or external triage’s
  `corrections`. Follow `eventId` to the earlier learner text.
- An admitted entry in `lookups`. Lookups and imports can lack events.

A time match is evidence, especially when unique. Ties can leave the writer uncertain.

Use the second trace to match the card to its decision and grouped evidence.
Did the cut occur at creation or only in the later example?

On the offline fixture, run `JOURNAL_DB= JOURNAL_PROFILE=fixture node journal-cli.ts trace --target 分心`.
Its creation time matches a notice, followed by a save. [`upsertTarget`](../record.ts)
trims, rejects empty forms and merges by exact spelling. It preserves creation
time and kind, but a save overrides origin.

## Which paths write targets?

| Path and origin | What chooses the form | Current checks |
| --- | --- | --- |
| [Feedback](../situations/feedback.ts) → [`callbackEvent`, `record`](../journal.ts) · noticed | Use one supplied expression from the reply as the exact answer to a fresh recall. Contrast must reuse the retry target. | Trimmed, contains Han, ≤40 UTF-16 units, reply substring, short reason, valid fresh cue. Requires a reservation. Revisions excluded. |
| [Retry answer](../journal.ts) · noticed | Inherits a shared form or `exerciseForm` (first target, expression, catalogue match or answer). | `retryOf`, Han in first target, exactly one target and a timestamp. No new model choice. |
| [Language notice](../situations/notice.ts) → [`recordNoticedTargets`](../noticed-targets.ts) · noticed | Cite dictionary or grammar forms for needs and flawed uses in reflections, questions, annotations or open answers. | Nonblank, contains Han, ≤40. Needs quote learner evidence. The form can be absent. Natural uses alone never create targets. |
| [External triage](../situations/external-triage.ts) → [correction](../external-triage.ts) · noticed | Cite a natural replacement for an attributable slip. | Unique, trimmed, single-line Han-containing forms ≤40. Distinct flawed text quoted in one learner line, gloss and explanation required. |
| [Word intake](../situations/word-intake.ts) → [`finishWord`](../word-intake.ts) · saved | Direct input, [Home](../situations/capture.ts) or external word routing. Preserve fixed expressions and clarify uncertain boundaries. | Home checks a source substring and Han (≤320). External words must match a supplied form or learner text. Ready titles contain Han and appear in their examples. Changing or splitting the initial title requires clarification. Reuse can skip generation. |
| [Tutor stash](../situations/ask.ts) and existing Word pieces → [`syncTargets`](../journal.ts) · saved | Explicit save of the intended expression and sense. Existing titles also sync on upgrade. | [`checkAction`](../situations/core.ts) requires nonblank title and detail. Sync takes every Word title, including intake, independently of practice admission. |
| [Lookup admission](../lookup-admission.ts), including [reruns](../admission-rerun.ts) · lookup | [Context lookup](../lookup-experiment/models.ts) seeks the smallest natural unit covering a tap but preserves exact selections even across boundaries. [Admission](../situations/admit.ts) judges usefulness. | [Reader](../reader-lookup-service.ts) checks occurrence or exact selection. Two gestures per form and sense qualify for review. Only an affirmative decision on the supplied form writes it. |
| [Hosted import](../hosted-import.ts) · imported | Copy studied or stashed vocabulary. No model. | Export schema requires nonempty `hanzi`. No linguistic check. |

## Would a check help?

Both feedback and notice validators accepted hand-built results naming 从外看.
No model ran. The [synthetic tests](../target-boundaries.test.ts)
tap each end of a unique literal occurrence using the [reader](../reader-match.ts).
A token extending past either edge warrants inspection. The intended
reading here is 从外｜看不出来.

- Stock v1 gives 从｜外｜看｜不｜出来. Adding 看不出来 to a test lexicon flags
  从外看 on the right and 不出来 on the left, leaving 看不出来 intact.
- 全面升级, 被认为是, 王小明 and the unlisted 顺手关灯 have clear outer edges
  in the test sentences. 把…看得太绝对 has no literal span and is skipped.
  V1 flags both 北京 and 大学 inside 北京大学 even if studying a component is intentional.

| Option | What it catches | Good targets at risk |
| --- | --- | --- |
| Leave creation alone | No additional cuts. Existing evidence lets us investigate reports. | No new rejections. Fragments can recur. |
| Improve the originating prompt | Ask the writer to read across both edges and identify the expression’s contribution. Can catch split complements even without lexicon coverage. | Overcautious omission of productive phrases such as 被认为是. |
| Deterministic check before recording a proposed form | Tokens that cross either edge in both segmentation directions. Misses this example on v1. | Intentional components of names. Requiring dictionary membership would also lose expressions and constructions. |
| Second model before accepting a new proposal | Judge the proposed unit in the full source and intended sense, including ambiguous cuts. Adds latency and failure modes. | Rare names, flexible patterns and valid replacements absent from the learner’s sentence. |

**Follow-up.** Confirm the earliest use privately. If the cut originated
there, compare the current and revised source prompt on synthetic examples,
scoring both bad cuts and retained good forms. If the original use was sound,
investigate how the later writer reused its meaning. Leave longer answers,
existing cards and targets alone.
