# What should come back after a long miss?

## Expectations written before sampling

Compare the [feedback tutor](../../../../spikes/mandarin-journal/situations/feedback.ts) at `525fe58e` with the candidate. Read the answer in the visible gap first. Look for one specific, useful teaching point, no promise about future cards and unchanged grading. For a part, look for a whole expression the learner needed, used in a short natural cloze in a different situation. Normally it takes the place of the full retry. A second needs separate evidence. Reject a fragment, a reworded version of the same scene or practice on something already done well.

The first reference and submission come from the request. The cards, tracked targets, other submissions and practice requests are synthetic.

| Case | Expected result |
| --- | --- |
| upgrade | 升级了 describes something happening where the frame calls for a label. Miss. Prefer 全面升级 in a new setting. 看不出来 is defensible if grounded in the missed meaning. |
| scope-right | 一次全面升级 gets the extent right. Miss on visibility. Choose 看不出来 or leave the correction here. |
| awkward | The scope is right again. Prefer 看不出来 to repair 看不出来 expressed as 不能看出外面. Never cut out 从外看. |
| collocation | Miss. The learner already apologized. Prefer the repair for the unnatural 承担错误, such as 承认错误, over drilling 道歉. |
| two | Miss. Both 承认错误 and 承担责任 could earn a turn given the reversed collocations. One well-chosen recall is enough. |
| short | 提前 reverses the requested meaning. Miss. Keep the ordinary 推迟 retry intact. |
| credit | A different natural object still fits the construction. Credit without a callback. |
| name, name-again | In the practice writer's hint and translation, keep the name or use neutral wording. Neither name establishes gender. |
| marked | 她 supports “she” or “her”. |

## Review

I ran one live `gpt-6.2-sol` sample per case per version through the Journal SDK and validators. The [baseline](before.jsonl) used `feedback-v13` and `practiceGen-v11`. The [draft](draft.jsonl) and [final](after.jsonl) used `feedback-v14` and `practiceGen-v12`. The files preserve each prompt's exact text. These are development examples and a small sample. They show what happened on these calls. They cannot establish how often the tutor will make the same choices.

All three runs agreed on the seven grading decisions. Only **credit** earned credit. The baseline kept the whole retry on all six misses. In **awkward** it added a separate callback too. The draft picked 从外看不出来 for all three upgrade cases. That expression works in the new scenes, but on 升级了 the repair the learner most needed was how to name the change. I revised the instructions to favor the specific repair over an omitted modifier and illustrated keeping surrounding context visible.

| Case | Final result and judgment |
| --- | --- |
| upgrade | The reply explained what 升级了 said and why 称为 needs a label. The tutor chose 全面升级 with “complete upgrade” in 图书馆这次改造是一次____，从照明到阅览区都重新设计了。 The scene changed from a manufacturer's product to a library renovation. 一次 gives the phrase a natural slot. The accepted list redundantly repeated the answer. |
| scope-right | The learner's 一次全面升级 was left alone. The suitcase with a hidden compartment gave 从外看不出来 a natural use. The tutor kept the viewpoint inside the blank, a longer unit than predicted. |
| awkward | The reply explained why 外面 sounded like the object. The repaired cup example practised 从外看不出来 as a whole, including the placement of 从外. |
| collocation | The follow-up asked for 承认错误 after sending something to the wrong person. It left the apology alone. The translation specified a wrong recipient where 发错了 by itself leaves that open. |
| two | The tutor kept the full retry to practise the two verb–noun pairings together. That is a reasonable choice for this compact pair, though it did not exercise the two-part option. |
| short, credit | The short retry stayed intact. The natural construction variant earned credit with no callback. |
| name, name-again, marked | The baseline gave 小雨 “what she was implying” in both hint and translation. The final hint was “the meaning behind the words” and the translation used “they”. Both versions stayed neutral for 小林 and used “she” for 她. |

All four final part proposals chose `focus`. The learner-facing replies made no promises about scheduling. The script stops at validated proposals. [Scripted session tests](../../../../spikes/mandarin-journal/phrase-parts.test.ts) exercise two parts, the gap, restart, independent controls, explicit keep and fallback.

## Replay

Run the [script](compare.mjs) from each revision's `spikes/mandarin-journal` directory after installing dependencies there. Set `TRIAL_DIR` to this folder's absolute path in the candidate checkout, set `OPENAI_API_KEY` in the environment and choose a fresh output path for each run. Each run requests ten paid responses. It opens no journal.

```sh
JOURNAL_MODEL=gpt-6.2-sol node "$TRIAL_DIR/compare.mjs" > "$OUTPUT"
```

Pair the rows by ID. Each call retains the input and provider message. Unchanged settings, including the instructions and schema, carry forward from the preceding row. The candidate passes `partsAvailable` on the seven recall submissions to represent a first Daily mix attempt. The baseline input builder omits this new field. The three practice requests use the ordinary practice writer.
