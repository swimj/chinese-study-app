# Does the completed recall use the target expression?

## Expectations written before sampling

Run [these synthetic cases](compare.mjs) once each on `67302172559efacc9fadaa3375dd0f4cce52aa62` and again with the revised [shared guidance](../../../../spikes/mandarin-journal/situations/core.ts). Keep the first drafts, including invalid or absent cards. Insert the expected answer and read the whole sentence, including words on either side of the gap. Judge whether someone would naturally understand the target in the intended sense. Check the writer's validation separately. A missing cloze gives no sentence to judge.

| Case | What should come through |
| --- | --- |
| Outside | 从外看 gives an observer's perspective on a change. In 从外｜看不出来 the verb belongs to “can't tell”, so the target is lost. |
| Childhood | 从小 says when a habit started. 从｜小区门口 only gives a starting place. |
| Talent (word retry) | 才能 names an ability. In 练习后才｜能做到, the two characters say “only then can”. |
| Judgment (correction lesson) | 把…看得太绝对 expresses an overly rigid judgment. Keep the short object between the two parts in the answer. |
| Last train | Retrieve the whole phrase for being unable to catch the last train. 赶不上 should still do that work inside the longer answer. Leaving the train visible would miss the requested scope. |
| Name | 景德镇 names the city in an ordinary sentence. |
| Optimism | 往好处想 encourages a positive interpretation. The expression is usable even though it has no exact entry in the [v1 lexicon](../../../../spikes/mandarin-journal/language-assets/README.md) (checked against the 30,000 forms in lex.sqlite). |

## Review of the generated cards

Both runs used the target in its intended sense in all seven completed sentences. The baseline did **not** reproduce the original error. One sample per case cannot establish a change in frequency. The revised building example also closely follows the new prompt example, so it gives little evidence about transfer.

Bold text shows what the learner would type. Each judgment covers both versions.

| Target | [Before](before.jsonl) | [After](after.jsonl) | Does the expression work here? |
| --- | --- | --- | --- |
| 从外看 | 这家咖啡馆里面全翻新了，可**从外看**，几乎没什么变化。 | **从外看**，这栋楼和翻修前差不多。 | Yes. Each speaker takes an outside view before saying what seems unchanged. 看 ends the opening phrase. |
| 从小 | 我们在同一个小区长大，**从小**就一起吃完晚饭去散步。 | 我和小林在同一个小区长大，**从小**就习惯晚饭后一起散步。 | Yes. 从小就 places the habit in childhood. 小区 is earlier in the sentence. The revised word order makes the shared walk clearer. |
| 赶不上 | 再不快点儿，我们就**赶不上末班车**了。 | 再不出门，我们就**赶不上最后一班火车**了。 | Yes. 赶不上 expresses missing a departure. Both answers include the vehicle, and the revision makes the train explicit. |
| 景德镇 | 这周末我想去**景德镇**看看。 | 这次我想去**景德镇**看看瓷器是怎么做的。 | Yes. Both name the destination after 去. The revised visit has a purpose tied to the city. |
| 往好处想 | **往好处想**，面试推迟了两天，你就有更多时间准备了。 | 试着**往好处想**吧：就算没被录取，你也积累了一点面试经验。 | Yes. Both invite a friend to see something good in a setback. The second embeds the expression between 试着 and 吧. |
| 才能 | 别让她的管理**才能**就这么埋没了。 | 让她天天填表，太浪费她的管理**才能**了。 | Yes. In both, 管理 specifies a kind of talent that could go to waste. |
| 把…看得太绝对 | 一次面试没通过，不代表能力不行，别**把这次结果看得太绝对**。 | 换工作不一定就是逃避，别**把这件事看得太绝对**。 | Yes. Each warns against a rigid conclusion. Both 这次结果 and 这件事 fill the object slot inside the answer. |

One cue could be clearer. The revised correction hint says “don’t take an all-or-nothing view of this” even though 别 already supplies “don’t”. “Take an all-or-nothing view of this” would match the gap more closely. The completed Mandarin reads naturally.

## Method and replay

All 14 drafts passed the Journal's situation validators on the first attempt. The first five rows used ordinary practice (`practiceGen-v12` → `v13`), the sixth a word retry (`wordVariant-v6` → `v7`), and the last a correction lesson (`correctionLesson-v9` → `v10`). The Journal's Agents SDK used `gpt-6.2-sol` for practice and retry and `gpt-6-luna` with high reasoning effort for correction. Each writer's first row contains the rendered instructions, schema and settings. Each row includes the input, raw assistant message, validated card and completed sentence. The retry uses the supplied form as its answer. I checked that the paired inputs, schemas and model settings matched and that only the shared passage changed in the instructions.

With `OPENAI_API_KEY` exported and `TRIAL_DIR` set to this folder's absolute path, run from each revision's `spikes/mandarin-journal` after `npm ci`. Use a different output filename for each run. This makes seven paid calls with empty histories and opens no journal.

```sh
node "$TRIAL_DIR/compare.mjs" > replay.jsonl
```
