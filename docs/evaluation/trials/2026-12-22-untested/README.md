# A good answer another way

## Expectations before sampling

Compare the [grader](../../../../spikes/mandarin-journal/situations/feedback.ts) at `a5e27a98` (feedback-v15) with feedback-v17. All cases are synthetic. The grader sees a submission, the visible task and the writer’s private objective. It should judge naturalness and fit first, then name any objectives the answer leaves open. Preserve concise explanations of mistakes and exact echo of what the learner wrote. The untested list is for the private record. The grade still applies to every target.

| Grading case | Expected after |
| --- | --- |
| opinion | Accept 感觉, leave 觉得 untested. |
| paraphrase | Accept 一概而论, leave 把…看得太绝对 untested. |
| transfer | Accept 把事情看得太绝对 and credit the construction. |
| explicit | Same paraphrase, now a miss because the hint asks for the construction. |
| broken | Missing 得 in an attempted construction is a miss. |
| mixed | Accept and list only 觉得 as untested. |
| slip | Credit the paired pattern. Briefly fix 同时 to 同事. |
| direction | 提前 changes the direction. Miss. |

Feedback should explain why the learner’s answer works without prompting them to switch to the unused target. The card already shows the reference as another option. Check both the reply and the reason, which can appear when the reply is empty.

## Run

From `spikes/mandarin-journal` after `npm ci`, run the [script](trial.mjs) without flags for an offline check. For a paid comparison with `OPENAI_API_KEY` set, run

```sh
node ../../docs/evaluation/trials/2026-12-22-untested/trial.mjs --live > /tmp/untested.jsonl
```

The script extracts the baseline into a temporary directory and shares the installed dependencies. It uses the Journal SDK and validators, saving request bodies and provider responses without headers. Review any failed calls before drawing conclusions. No journal is opened.

## Review

I reviewed [16 live calls](samples.jsonl) from `gpt-6.2-sol`. Each case ran once per version. All responses validated. The saved requests matched the offline run. The first row for each version includes the shared settings, instructions and schema.

| Case | Before | After |
| --- | --- | --- |
| opinion | Called 感觉 natural but graded a miss and released the retry. | Accepted. Listed 觉得 as untested and explained the opinion in the learner’s words. |
| paraphrase | Acknowledged 一概而论 but marked a miss and kept the retry. | Accepted. Listed 把…看得太绝对 as untested and explained why the child’s age matters. |
| transfer | Accepted the different object. | Accepted with an empty untested list. |
| explicit | Miss. | Miss. Cited the requirement in the hint. |
| broken | Miss. | Miss. Repaired the missing 得 and kept 事情. |
| mixed | Miss with retry released. | Accepted. Listed only 觉得 as untested. |
| slip | Accepted and corrected 同时 to 同事. | Same correction and an empty untested list. |
| direction | Miss. | Miss. Explained the reversal. |

In all three newly accepted cases the reply and reason stayed with the learner’s wording. The phone and typo examples overlap with prompt examples. One sample per case gives no estimate of reliability. These calls exercise grading alone. The [Journal tests](../../../../spikes/mandarin-journal/untested.test.ts) check how the accepted grade affects practice.
