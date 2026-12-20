# Which slips should change a typed recall grade?

This synthetic trial checks whether the tutor can credit the skill a learner demonstrated while still pointing out a small slip elsewhere. It also checks whether a language notice turns that fix into a new learning need.

## Results

I reviewed one live `gpt-6.2-sol` response per case per version through the Journal SDK and validators. The baseline at `48905e71` used `feedback-v11` and `notice-v5`. The candidate used [feedback-v12](../../../../spikes/mandarin-journal/situations/feedback.ts) and [notice-v6](../../../../spikes/mandarin-journal/situations/notice.ts). The grading calls agreed with the expected decisions in **8 of 11** cases before and **11 of 11** after.

| Case | Before | After | Review |
| --- | --- | --- | --- |
| coworkers | Miss | Credit | 之所以…是因为… is intact. The reply was “同时 should be 同事 (“coworkers”) here.” |
| extra-le | Miss | Credit | 一…就… is intact. The reply told the learner to drop the final 了 because the frame supplies it. |
| target-word | Miss | Miss | Same meeting answer, this time practising 同事 itself. |
| missing-part | Miss | Miss | The learner omitted 之所以. |
| wrong-part | Miss | Miss | 应为 replaces 因为 inside the pattern. |
| target-extra-le | Miss | Miss | Same duplicated 了, this time practising its placement. |
| target-missing-le | Miss | Miss | 读完 omits the required aspect marker. |
| meaning | Miss | Miss | 能来 reverses the reason given in the cue. |
| avoidance | Miss | Miss | 一概而论 works in context but skips 把…看得太绝对. |
| clean | Credit | Credit | A new object fits 把…看得太绝对. |
| unseen | Miss | Credit | The tutor corrected 路尚 to 路上 outside 宁愿…也不愿…, a pair absent from the prompt examples. |

The three newly credited replies each gave a single local fix. All four positive verdicts echoed the exact submission and returned no retry or callback. The two motivating slips resemble examples in the prompt. This small sample gives limited evidence about other wording or consistency over repeated runs.

The [queue](../../../../spikes/mandarin-journal/record.ts) already excludes recall, so the notice trials call the model directly. Both versions saw the same synthetic answer with 同时 in the known vocabulary.

- With “同时 should be 同事 here.” the baseline marked 同时 flawed, proposed 同事 as a need and linked them as a confusion. The candidate recorded none of those and credited the construction.
- With feedback explicitly identifying a mix-up between the meanings, both versions recorded all three signals.
- Only the candidate credited the meeting answer. The additional `notice-generated` call used its actual reply with the reference, as stored in feedback. It also credited the construction without recording a need, flawed use or confusion.

## Replay

[Cases and script](compare.mjs) · [Before](before.jsonl) · [After](after.jsonl)

Keep the script path fixed and run from each revision’s `spikes/mandarin-journal` directory with dependencies installed. Set `OPENAI_API_KEY` in the environment. Each run makes 13 paid calls, plus one if the meeting answer earns credit. No journal is opened.

```sh
JOURNAL_MODEL=gpt-6.2-sol node "$TRIAL_DIR/compare.mjs" > "$OUTPUT"
```

Set `TRIAL_DIR` to this directory’s absolute path and `OUTPUT` to a fresh JSONL file. Each row includes the input, provider message output and validated result. Calls reuse the most recent settings for their situation when omitted, including the exact instructions and schema. Compare `expectCredit` to the presence of `result.valid_alternative`, check the original text and read each reply. Inspect the notice lists separately.
