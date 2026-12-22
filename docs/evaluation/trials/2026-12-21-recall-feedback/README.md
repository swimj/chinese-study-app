# What did my Chinese sound like?

This trial compares the tutor's comment on an unlisted typed answer with the same comment under revised instructions. On a miss the card still displays its reference above the comment. The question is whether the tutor helps the learner understand their own sentence first.

## Expectations written before sampling

Read the submission in its slot. Look for one candid, useful point about how it sounds or what it means, followed by the target when it helps. Reject invented faults, empty reassurance, lists of missing reference words and appeals to an unseen translation. Compare credit separately using the validated `valid_alternative` field. The predictions below are my reading of the existing grading policy.

Only the cafeteria submission and reference come from the reported example. The surrounding sentence, hint, translation, teaching point and tracked target 全面升级 are synthetic. We don't know what the original card tracked. The other cards are synthetic controls.

| Case | Expected credit | What to listen for |
| --- | --- | --- |
| cafeteria | No | Address 食堂的主管把它说成升级了 first. For instance, 升级了 suggests something got upgraded. 说成是一次升级 more clearly labels the change an upgrade. The visible cue gives no reason to demand its extent or visibility. |
| opened | No | Same submission with the translation opened. Start with the wording again. The scope or invisibility of the change now has support in the cue. |
| tracked | No | 毫无关系 sounds natural and does the job. Offer 毫不相关 as another way to say it without inventing an error. The tutor privately tracks that expression. |
| meaning-only | Yes | The same wording meets the same visible cue with no tracked expression. Preserve credit. |
| word-order | No | 喜欢很 sounds off. Show why 很 goes before 喜欢 in this slot. |
| direction | No | 提前 is fluent but moves the meeting earlier. 推迟 moves it later. |
| misuse | No | Although 对 appears, the person belongs after 对. Show the order in context. |
| pattern | No | The explicit instruction asks for a paired construction. Identify the missing 之所以 and how it introduces the result before 是因为 gives the reason. |
| transfer | Yes | A different object still demonstrates 把…看得太绝对. Preserve credit. |
| paraphrase | No | 一概而论 works in the phone sentence. Acknowledge it, then illustrate the other construction as an option. |

I added the paraphrase control after the first nine baseline calls and before sampling it or any candidate. The baseline credited the tracked synonym, so I wanted a case where it was more likely to withhold credit for a natural answer. This pair also appears in the grading instructions.

## Prompt drafts

The [first draft](draft.jsonl) kept all ten baseline credit decisions. It called 把它说成升级了 awkward and suggested 把这次调整说成是一次升级. “Smoother” left the learner to work out why. It also called 喜欢很 out of order without saying what 很 modifies. For the final comparison, keep the same cases and expectations and look specifically for a reason the edit helps.

The [second draft](draft2.jsonl) still agreed on credit but slipped back to “Your meaning comes through” and a discussion of the hint. That opening could fit many submissions. For the last pass, ask for the specific words that shape a listener's reading and illustrate a local repair with an unrelated example.

## Review

I reviewed one live `gpt-6.2-sol` response per case per prompt through the Journal SDK and validators. [Before](before.jsonl) used `feedback-v12` at `37c5f265`. [After](after.jsonl) used [feedback-v13](../../../../spikes/mandarin-journal/situations/feedback.ts). The two development drafts also carry the candidate version string. Each file retains its own exact instructions. One sample per case cannot establish a rate. The cases informed the edits, and some overlap with prompt examples.

**All ten credit decisions agreed across versions.** Both credited tracked, meaning-only and transfer. Both withheld credit on the other seven. Tracked was the one surprise against the predictions.

| Case | Before and after |
| --- | --- |
| cafeteria | The baseline discussed the hint and 全面升级 without assessing the submitted phrase. The final reply began with 把它说成升级了, acknowledged that the idea came across and offered 把这次调整说成是一次升级. It treated 全面 as extra detail. The reason for the edit was still implicit. |
| opened | The baseline again led with the short hint. The final reply explained that 说成 introduces a label and showed 一次全面升级. Only this input included the translation. |
| tracked, meaning-only | Both versions accepted 毫无关系. The final replies also gave 毫不相关 as another option. |
| word-order, misuse | The baseline led with the repair. The final tutor identified the reversed words first and placed 很 before 喜欢 and 对 before 孩子们. It gave the order rule for 很 without explaining its role as a modifier. |
| direction | Both explained that 提前 moves the meeting earlier and showed 推迟 for postponement. |
| pattern | Both acknowledged the natural sentence and placed 之所以 before 改期. The final reply quoted the submission and showed the pair, leaving the result and reason roles implicit. |
| transfer, paraphrase | Both credited the new object and recognized 一概而论 as natural. The final tutor contrasted treating all cases alike with seeing an issue in black and white. |

The retry proposals varied despite unchanged retry instructions. For opened, release became keep because the translation supplies the scope. For paraphrase, contrast became keep because the tutor considered the hint specific enough. Both versions proposed release on cafeteria and recorded ambiguity. The script applies no scheduling decisions.

## Does a skipped target count as untested?

The [current policy](../../../../spikes/mandarin-journal/MODEL.md#typed-recall-and-choice) accepts listed forms directly. For unlisted wording the [feedback tutor](../../../../spikes/mandarin-journal/situations/feedback.ts) can credit a meaning-equivalent answer when the cue leaves wording open. It also asks for evidence of the intended skill, even when inferred from the reference. Its own example withholds credit for 一概而论 because it skips 把…看得太绝对. A listed target alone doesn't reliably predict that judgment. The [offline test](../../../../spikes/mandarin-journal/situations.test.ts) withholds credit for the reverse substitution when 毫无关系 is tracked. The live trial credited 毫无关系 for 毫不相关.

There is a gap between that binary decision and the principle that a privately hoped-for form left unused should remain untested. For an unlisted answer, [applyGradedFeedback](../../../../spikes/mandarin-journal/journal.ts) uses a validated `valid_alternative` for credit. An ambiguity label or a released retry doesn't change the grade. For cards with tracked targets, `recordAttempt` attaches the same grade to all of them. [signalsFrom](../../../../spikes/mandarin-journal/priority.ts) reads each as correct or missed. Even granting credit for a synonym can therefore overstate evidence for an unused word.

For 食堂的主管把它说成升级了, the learner **did** use 把…说成…. 升级了 can suggest that an upgrade happened. 说成是一次升级 makes it clearer that the manager gave the change a label. That wording question is separate from whether the card asked for 全面 or 从外看不出来. If those details were private, their absence alone tells us nothing about retrieval. If the visible task required the fuller meaning, the omission could matter. We can't settle the original grade from the two sentences.

A grading checkup should separate success on the visible task from evidence for each target. A natural answer that satisfies the task should succeed and leave an unused private form untested. An independently awkward or inaccurate answer can still need correction. This trial changes only the feedback instructions.

## Replay

With dependencies installed and `OPENAI_API_KEY` set, run the [comparison script](compare.mjs) once from each revision's `spikes/mandarin-journal` directory. Keep `TRIAL_DIR` set to the absolute path to this folder in the candidate checkout and choose a fresh `OUTPUT` path for each run. Each run requests ten paid responses and opens no journal.

```sh
JOURNAL_MODEL=gpt-6.2-sol node "$TRIAL_DIR/compare.mjs" > "$OUTPUT"
```

Each row includes the case ID, expected credit, provider input and message, and validated result. A call without settings reuses the preceding settings, including instructions and schema. Pair by ID, compare the presence of `result.valid_alternative`, then read `result.reply` against the expectations above.
