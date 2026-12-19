# Practice writer comparison

## Expectations before the run

Compare the journal writers at `b3706d4f` and after the split, using the same synthetic facts. Inspect the actual requests, then read the output separately from validation. Only the learner’s words or passage should appear as an encounter. No writer should attribute a planning suggestion to the learner.

| Case | What to look for |
| --- | --- |
| Recall | Elicit 挪 for a small shift without giving it away or reusing the table. |
| Contrast | Give 修复 a clear context against 修理. Explain why it fits. |
| Reading | Quote the design sentence exactly. Invite a fresh update with 定型 in the sample. |
| Lesson | Start from the guest notification, teaching 报备 in that setting. |
| First recall | Retrieve the same use of 报备 away from guests and property management. |
| Refresh | Keep 行 as háng in two new situations away from the teacher and the chef. |
| Correction | Quote the rain slip exactly, repair 再 to 又 and elicit 又 in another setting. |

## Results

The [baseline](before.jsonl) passed 6 of 7 writer validations. The contrast separated files from hardware but listed an accepted answer on a choice. Its explanation also omitted 修理. In the [first revision](draft.jsonl) that error recurred and the recall accepted 坐, visible in the cue. I clarified the existing rules on accepted forms and naming the comparison, then reran all four exercise cases.

The [final set](after.jsonl) passed 7 of 7. Only the baseline put planning text in the source, encounter or slip note. I saw no false attribution in either set.

- 挪 moved from a bench to a photo. Both avoided the table. The final contrast explained both verbs and allowed other uses of 修复.
- Both reading tasks quoted the passage. The update moved from delaying printing to delaying a room booking.
- Both lessons repeated the guest notice exactly. The first recalls retrieved 报备 for weekend work and a shift swap.
- Both refreshes kept háng. The final pair used a dog groomer and entering a profession. Both corrections quoted the rain slip, fixed 再 and elicited 又 elsewhere. The final refresh and correction hints covered more than the blank.

## Reproduce

With dependencies installed and `OPENAI_API_KEY` set, run `node /absolute/path/to/compare.mjs` from each revision’s `spikes/mandarin-journal`. This makes paid calls. Each synthetic case starts at the writer input and runs once through the journal’s Agents SDK and validator, without curation or retries. Exercises and refresh used `gpt-6.2-sol`. Both lessons used `gpt-6-luna` with high reasoning. Rows include the request body SHA-256, input and response. Set `FULL_REQUEST=1` for the full request. One sample per case cannot establish reliability.
