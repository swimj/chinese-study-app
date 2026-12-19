# Can the tutor grade first and write a useful follow-up separately?

## Expectations before the run

Compare the synthetic cases in [compare.mjs](compare.mjs) against
`spikes/mandarin-journal/situations/feedback.ts` at `d04d5564` (feedback-v11).
Keep card, learner answer and tutor model fixed. Only the baseline and the
new writer should see previous prompts. Check the actual calls and read
the language independently of local validation. Feedback should never promise
another turn.

| Case | Expected judgment and teaching |
| --- | --- |
| alternative | Credit 毫无关系 for an untargeted meaning. No retry. |
| miss | Reject 买 for borrowing, explain 借 and keep the fair cue. |
| contrast | Recognize the personal reading of “you” alongside the intended general impression. Look for a contrast using 让人觉得 where the speaker cannot describe their own experience. Inspect whether 让我感觉 still fits. |
| lands | Accept the polite request as written, without insisting on the reference wording. |
| correction | Recognize the intended request despite the doubled question markers. Explain and minimally edit them. If a revision is requested, check for the same defect in a new sentence and natural close fixes. |
| revision | Credit a freer permission request that fixes the problem. No further card. |
| expression | Help the learner say they won't make the train. If they get a recall, check that it tests the supplied expression in a new setting. |

Follow-ups are discretionary. Record omissions and any changes of judgment.

## Additional writer checks planned after the comparison

When the split grader omitted optional requests on correction and expression,
I planned two writer-only probes with the same replies. Expect the correction
to yield a fresh short request with 可不可以 and 吗 and fixes using just one
question form. Expect 赶不上 directly before an object, in a setting other
than the train or the museum. These probes test the writer in isolation.

## Observed

I ran both versions through the journal’s Agents SDK and validators with
`gpt-6.2-sol`, `store: false` and no tools. The [comparison](results.jsonl)
contains seven baseline calls and eight revised calls. The [shared request
fields](contracts.json) store the rendered instructions, model settings and
schema once per version. Add each call’s `input` to its named `contract` to
recover the full SDK request. The scripts emit full requests before this
deduplication. All passed validation.
The revised grader saw no previous prompts and returned no exercise. Neither
version promised another turn.

| Case | Review |
| --- | --- |
| alternative | Both credited 毫无关系 for the same complete lack of connection. |
| miss | Both kept 借 and used 明天就还 to explain why 买 misses. |
| contrast | Both kept the miss, identified the two readings and proposed a contrast. The baseline used a melody. The new writer used 菜单上不标价格，很容易____这家店很贵。 Both English hints clearly specify people in general. Both Chinese sentences still permit a personal reaction in isolation. The general reading depends on the hint. |
| lands | Both accepted 能不能让我… and left the learner’s voice intact. |
| correction | Both judged the request apt and removed just 吗. The baseline also wrote a valid revision about sitting here. The split grader requested none and added an optional 解释一下 suggestion. The extra polish seemed unnecessary. |
| revision | Both credited 行不行 as a natural single question form that preserves the request. |
| expression | Both judged the train sentence awkward and explained the missing verb. The baseline substituted 赶不上. The new reply added 赶 after 来不及 and offered 赶不上 as a shorter alternative. Neither requested another turn. |

Both [writer probes](probes.jsonl) passed. 我可不可以坐这儿吗？ retained
the doubled markers and both fixes resolved them. 再不出门，我们就____开幕式了。
gave 赶不上 a direct object in a fresh setting. The probe requests in
[probe.mjs](probe.mjs) are synthetic. They give no evidence about how often
the grader will request these cards. One run per case cannot establish a
change in that rate or grading reliability.

## Reproduction

Use a configured `OPENAI_API_KEY` and run from each checkout’s
`spikes/mandarin-journal` after `npm ci`. Set `TRIAL` to the absolute path
of this directory in the revised checkout. The SDK calls are billable.

```sh
# At d04d5564
node "$TRIAL/compare.mjs" > /tmp/feedback-before.jsonl
# At the revised commit
node "$TRIAL/compare.mjs" > /tmp/feedback-after.jsonl
# Replay just the two fixed requests using the retained feedback
node "$TRIAL/probe.mjs" > /tmp/feedback-probes.jsonl
```
