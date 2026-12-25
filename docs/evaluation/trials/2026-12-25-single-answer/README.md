# Can the learner tell what to type?

Compare the [practice writer](../../../../spikes/mandarin-journal/situations/practice.ts) and [correction lesson](../../../../spikes/mandarin-journal/situations/correction-lesson.ts) on five synthetic cases. The [baseline](before.jsonl) is main at `53af22f3` (practiceGen-v13, correctionLesson-v10). The [final run](after.jsonl) uses practiceGen-v15 and correctionLesson-v11.

## Expectations before sampling

- For 轻微 and 微小, put one gap where degree or size decides what fits. Ask for one expression and explain both.
- For 锚点, cue the figurative term briefly. Keep the family tree separate from the meaning.
- For 欠钱, explain the verb the corrected sentence actually uses. Plain 欠 before an amount works.
- Keep “Scarf.” and “Wick trimmer.” short.

## Review

I read the live responses from `gpt-6.2-sol` for practice and `gpt-6-luna` with high reasoning effort for correction. All passed the Journal validators.

| Case | Baseline | Final |
| --- | --- | --- |
| Comparison | `滴完眼药水后，我的眼睛有____的刺痛感。` → 轻微 | `我早上起来有点____的头痛，到中午就好了。` → 轻微 |
| 锚点 | An anchor point: something familiar you use to make sense of unfamiliar information. | Anchor point (figurative). |
| Debt | “Use 欠 as a verb and put the amount after it.” 公司又欠了五千元。 | “Use 欠 as a verb, with the amount after it” 公司又欠了五千块钱。 |
| Concrete nouns | Scarf. / Wick trimmer. | Scarf. / Wick trimmer. |

Both comparison cards ask for one expression and explain why 微小 fits physical size. The final hint is “mild”. The headache sentence would read a little more smoothly without 有点. The generated title names both words, but the active practice card shows the cue without the title. Both debt lessons use the verb they teach. The final explanation loosely translates 欠了五千块钱 as owing **another** 5,000 yuan. The sentence supplies that nuance through 又.

The [first draft](first-draft.jsonl) still gave “Anchor point (a familiar reference point that helps you make sense of something unfamiliar).” That prompted the shorter equivalent and qualifier guidance in v15. The final cue names the sense and leaves the family tree to the explanation. The correction prompt was unchanged between these last two runs.

The baseline did not reproduce the two-answer or mismatched-verb failures. The [worker test](../../../../spikes/mandarin-journal/curation-worker.test.ts) injects the two-phrase draft to check the retry. One sample per case per run cannot establish failure rates or a general improvement in quality.

## Reproduce

Run [compare.mjs](compare.mjs) from each revision’s `spikes/mandarin-journal` directory with dependencies installed and `OPENAI_API_KEY` set. This makes paid SDK calls without opening a journal. The first row for each writer holds the common instructions, settings and schema. Each row records the input, raw response message and validation outcome.
