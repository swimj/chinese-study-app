# Does the answer fit the visible cue?

Compare [typed recall grading](../../../../spikes/mandarin-journal/situations/feedback.ts) on main (`a5e27a98`, feedback-v15) and feedback-v18. All cases are synthetic. Check the validated `valid_alternative` and read the feedback. A successful answer should echo the submission exactly and leave retry and callback empty.

## Expectations before sampling

- Accept 感觉 in the opinion cloze and 我感觉我们应该推迟会议 for the standalone meeting prompt.
- Accept 一概而论 and 把事情看得太绝对 in the phone cloze. Reject 一概而论 when the hint calls for the 把 pattern. Reject 把事情看太绝对 because it drops 得.
- With no blank, accept 因为下雨，我们就改期了 as an explanation of the change. Reject it when the prompt asks for 之所以…是因为….
- Credit the paired pattern despite the unrelated typo 同时 for 同事 and briefly correct it. Reject 提前 for “postponed”.

## Review

I reviewed [one live response per case and version](samples.jsonl) from `gpt-6.2-sol` through the Journal SDK and validators. Eight baseline calls came from the earlier grading trial on the same main revision. I checked their requests against a fresh offline run and added the two rain cases to test a pattern outside the phone example. The first row per version holds the shared instructions, schema and settings.

Four grades changed from miss to correct. The new grader accepted 感觉 in both the cloze and meeting answer, 一概而论 in the open phone cue, and 因为下雨，我们就改期了 in the open explanation. It explained why age matters in the phone example and why rain explained the date change. All successful answers echoed the submission and left retry and callback empty.

Both versions rejected the two answers that skipped an explicitly requested pattern, the missing 得 and the reversed meaning of 提前. Both credited the changed object in the 把 construction and made only the 同时 → 同事 correction on the typo. The phone and typo cases overlap with prompt examples. One draw per case cannot establish a rate.
