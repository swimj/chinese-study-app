# Can Tutor follow a thread after About disappears?

## Expectations written before sampling

All four conversations start with the same invented Home exchange about 透透气 and the same explicit Follow up asking whether it works indoors. The learner then sends a second Tutor message and **Can we practise that?**.

| Second message | Expected explanation in both conditions | Expected practice in both conditions |
| --- | --- | --- |
| Why? | Why going outside for air can also mean taking a break from a stuffy situation indoors | 透透气 in that sense |
| Can a meeting 散场? | Whether 散场 fits a meeting, including a more natural alternative if useful | 散场 in context, possibly contrasted with 散会 |

Compare keeping the original exchange attached to both later messages with returning to Home’s ordinary Journal source for both. Keep the actual second reply in history for the practice request. Judge the explanation by what it addresses and practice by the returned action’s title, detail and forms. Record clarification, a missing action, a narrower alternative or a different topic explicitly. A relevant explanation can still accompany a misleading saved source.

From the repository root with OPENAI_API_KEY set, run
`node docs/evaluation/trials/2026-12-22-tutor-about/compare.mjs`.
This uses the local Journal’s live ask path with synthetic history and empty practice lists. It makes eight paid turns and writes one JSON line per conversation to stdout. It never opens a database or runs the practice planner. One sample per case cannot estimate a rate.

## Observed on 22 December 2026

The [runner](compare.mjs) called `tutorTurn` and validated each [ask](../../../../spikes/mandarin-journal/situations/ask.ts) result with the local Journal’s default model, `gpt-6.2-sol`. The [four transcripts](results.jsonl) contain the replies and actions. Only the opening exchange and the first follow-up pair were scripted.

| Second message | Source on both later messages | What Tutor explained | Forms in the practice action |
| --- | --- | --- | --- |
| Why? | Journal | Taking a breather and stepping into the hallway | 透透气 |
| Why? | Attached exchange | 透透气 for a breather, with 出去 marking the step out of the room | 透透气 |
| Can a meeting 散场? | Journal | 散场 for an audience leaving, with a playful reading for a meeting | 散场, 散会了, 会议结束了 |
| Can a meeting 散场? | Attached exchange | 散会 for ending a meeting, 散场 for the crowd leaving | 散会, 散场 |

The immediate follow-up kept its subject in both samples. Both switches led to practice on the new contrast, even though keeping the attachment would still file the question under 透透气. This checks short conversations and the requested practice focus. It leaves longer gaps, ambiguous references and downstream exercise selection untested.
