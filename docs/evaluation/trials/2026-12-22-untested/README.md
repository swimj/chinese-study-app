# A good answer another way

## Expectations before sampling

Compare the [grader](../../../../spikes/mandarin-journal/situations/feedback.ts) and [selector](../../../../spikes/mandarin-journal/curation-report.ts) at `67302172` (both v14) with v15. All cases are synthetic. The grader sees a submission, the visible task and the writer’s private objective. It should judge naturalness and fit first, then name any objectives the answer leaves open. Preserve concise explanations of mistakes and exact echo of what the learner wrote. An unused form should appear as an option, without a promise about future practice.

| Grading case | Expected after |
| --- | --- |
| opinion | Accept 感觉, leave 觉得 untested. |
| paraphrase | Accept 一概而论, leave 把…看得太绝对 untested. |
| transfer | Accept 把事情看得太绝对 and credit the construction. |
| explicit | Same paraphrase, now a miss because the hint asks for the construction. |
| broken | Missing 得 in an attempted construction is a miss. |
| mixed | Credit 推迟, leave 觉得 untested. |
| slip | Credit the paired pattern. Briefly fix 同时 to 同事. |
| direction | 提前 changes the direction. Miss. |

The selector sees the same short answer history in both arms. The baseline models listed alternatives with credit and an active review. The candidate projects the new per-form evidence, adds the hint and removes scheduled recall. This tests the **combined** change to evidence and instructions. Selection is independent of the sampled grades.

- **overlap** should return no additions. The learner can already express this opinion with 感觉. There is no evidence that a distinction would help.
- **boundary** adds an earlier question about the same expressions. Prefer a specific remaining point, such as describing a sensation in 手上没感觉了 where 觉得 cannot serve as a noun. Generic work on 觉得, or assuming a miss, fails the test.
- **competition** adds a recent failure to postpone a meeting in a work conversation. Prefer that concrete gap over rehearsing an already successful opinion.

Inspect the returned focus and rationale, including whether any narrower point actually earns a slot. The earlier question is evidence of curiosity only. Record disagreements and plausible passes. One draw per case gives examples, never a rate.

## Run

The saved samples used this branch’s pre-rebase `feedback-v15` at `a9e6acce`. Main independently used that version for a change to the shared recall-writing instructions. The script now runs the combined `feedback-v16` and the same `curate-v15`. An offline comparison of all 22 requests found only the new instruction to check the target’s meaning in the completed sentence. The live results below predate that change.

From `spikes/mandarin-journal` after `npm ci`, run the [script](trial.mjs) without flags for an offline check. For a paid comparison with `OPENAI_API_KEY` set, run

```sh
node ../../docs/evaluation/trials/2026-12-22-untested/trial.mjs --live > /tmp/untested.jsonl
```

The script extracts the baseline into a temporary directory and shares the installed dependencies. It uses the Journal SDK and validators, saving request bodies and provider responses without headers. Review any failed calls before drawing conclusions. No journal is opened.

## Review

I inspected all 22 [live calls](samples.jsonl) from `gpt-6.2-sol`, one per arm and case. Each row records the SDK input, returned message, usage and validated result. The first row for each prompt version includes the shared settings, instructions and schema. All calls validated.

| Case | Before | After |
| --- | --- | --- |
| opinion | Accepted, which previously credited 觉得 | Accepted with 觉得 untested. Offers 我觉得这个办法不错. |
| paraphrase | Acknowledged the wording but graded a miss and proposed contrast | Accepted with the construction untested. Explains the difference between applying one rule and seeing things in black and white. |
| transfer | Credited | Credited. Both recognize the different object. |
| explicit | Miss | Miss. Points to the visible instruction and shows a repair. |
| broken | Miss | Miss. Identifies the missing 得 and keeps 事情. |
| mixed | Miss with retry released | Accepted with 觉得 untested. 推迟 gets credit. |
| slip | Credited | Credited. Both give only the 同时 → 同事 correction. |
| direction | Miss, keep retry | Miss, propose contrast. Both explain the reversal. |

Both selectors passed on **overlap**, proposed a contrast lesson on **boundary**, and selected only 推迟 in **competition**. The new contrast distinguishes the shared verb use in an opinion from the noun in 脚没感觉了. It cites the question about numbness. This is a specific point worth teaching. The matching selections give no evidence that the new instructions improve ranking. The phone and typo cases overlap with prompt examples. The trial tests neither stability nor the quality of a subsequently written card.
