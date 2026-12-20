# How much should a learner retrieve in one blank?

## Expectations set before generation

Compare [fixed synthetic inputs](compare.mjs) at 48905e718dd8553ede4b6deca98323f68b58d555 and on this branch. Use the Journal writers directly with empty history. Keep each first attempt, including rejected drafts and missing cards. Read the hint and Mandarin without opening the translation. Reinsert the answer and check the full translation separately.

| Case | What would count as success |
| --- | --- |
| First impression and closer look | One move in the contrast is visible. The other can be supplied without inventing a diagnosis. |
| Reason | Show enough of 之所以…是因为… to call for the missing connector. Leave both events visible. |
| Correction with 把 | One short filled phrase with its object evoked in English. The learner supplies the corrected wording. |
| Advice and refresh | Use 闭门造车 and an unseen idiom in an utterance such as advice or criticism. Avoid a scenario followed by a label. |
| Business | A brief cue for 形成闭环 makes follow-through matter without narrating a process. |
| Word retry | One ordinary word in its recorded sense. Leave useful complements visible. |
| Function word | The blank includes 是 in 被认为是. |
| Feedback | If a callback is warranted, test the supplied expression in a new, economical cue. Record an absent callback as no evidence. |
| Whole thought | With the same reason pattern and an explicit aim to produce both clauses, allow a larger writing task. |

For each targeted cue look for one retrieval, no printed answer, and only details that help choose it. Try other natural completions and record whether they are listed. Flag a competing interpretation that would require guessing. An equivalent phrasing can fit the same clear meaning.

The first word fixture misspelled nǐng as nǐn. The [initial attempt](fixture-error.jsonl) correctly failed the saved-reading check. I corrected the input and reran just that baseline case before changing the prompt. Both comparison arms use nǐng jǐn.

## What changed

I sent the same ten inputs through the Journal’s Agents SDK and situation validators. Correction used `gpt-6-luna` with high reasoning effort. The other four writers used `gpt-6.2-sol`. All used `store: false`. Each file includes the rendered instructions, settings and output schema on the first row for each writer, then the individual messages, raw assistant outputs and validated cards. For refresh and retry the target in the request supplies the answer. No journal was opened.

The [baseline](before.jsonl) reproduced the two oversized blanks. I used these results to revise the [writing guidance](../../../../spikes/mandarin-journal/situations/core.ts). These are development examples. They give no frequency estimate or evidence of how learners would answer.

| Baseline | What else would fit? |
| --- | --- |
| 这个项目拖了这么久，____，其实是因为每件事都得等老板拍板。 | The reference hid 乍一看是大家干活太慢，往深了想. Only punctuation variants were listed. 乍一看大家动作太慢，再往深了想 also fits. |
| 我们____。 | Nearly the entire meeting decision and reason were missing. Several variations on 选择线上开会 were listed. 之所以改开视频会议，是因为有同事在外地 was absent. |
| The interview correction | 把一次面试的结果看得太绝对 was listed. 把这次面试的结果看得那么绝对 also works. The framing narrated the friend's fears before giving the advice. |
| 这不就是____吗？ | 闭门造车 is apt, but the speaker is naming the behavior. 想当然 fits more loosely and was absent. |
| 再加个花纹背景反而是____。 | 画蛇添足 fits the design critique. 多此一举 is close, though it says less about spoiling the result. Unlisted. |
| Complaint follow-up | The card walks through logging, checking and reporting. 形成了闭环 also fits and was absent. |
| 把螺丝都____。 | 拧紧 had a Traditional spelling listed. 旋紧 also fits and was absent. |
| 这片湿地____候鸟迁徙途中的一个重要停歇点。 | 被认为是 was intact. 被视为 was absent. |
| 我们恐怕____颁奖典礼的开场了。 | 赶不上 was repeated in accepted. 没法赶上 also fits and was absent. |
| Whole thought | A quotation hid both halves. Two shorter variants were listed. 我之所以坐地铁去上班，是因为不想堵在路上 was absent. |

The [first draft](draft.jsonl) embedded 闭门造车 in advice but used “App” in the Mandarin, which failed validation. It still narrated the complaint process. The [second](draft2.jsonl) kept three process steps and used 再撒胡椒就是____了 for the refresh. The [third](draft3.jsonl) narrowed the process but the English “see the issue through to resolution” also suggested 解决问题. I paired one decisive detail with a register-specific hint. The [fourth](draft4.jsonl) used “close the loop” but listed the malformed 被认为为 as an alternative on the function-word card. I clarified how to read alternatives back into the gap. The intermediate drafts share version labels. Each file preserves the exact prompt used.

The next [correction attempt](split-correction.jsonl) left 把这条规定 outside the blank. The existing check for the noticed construction rejected it. I clarified the single-phrase case in the correction writer and reran just that case. The [final file](after.jsonl) includes that result alongside the other nine unchanged calls.

## Final review

All nine targeted cues ask for one expression or one part of a pattern. The tenth asks for open writing. The translations reflect the completed sentences. The impression cue is still wordier than necessary. Its pivot is clear even if the last clause is shortened to 晚归的人也能看看新书. Neither idiom depends on identifying a scenario after the fact.

| Cue without translation | Retrieval and other natural answers |
| --- | --- |
| “if you think about it more deeply” · 乍一看，书店打烊了还亮着灯，有点奇怪；____，橱窗亮着，晚归的人路过也能看看最近上了什么新书。 | 往深了想 supplies just the pivot. 再往深了想 and 往深处想 are listed. 再往深处想 also fits, unlisted. 仔细一想 is close but less explicit about depth. |
| “The reason we moved the meeting to Friday…” · 我们____把会议改到周五，是因为只有那天大家都有空。 | 之所以. Both events are given. I see no equally direct alternative. Adding 最终 would say “ultimately” and lose the link to the hint. None listed. |
| “take an overly rigid view of job hunting” · 有人说只有大公司才有发展，别____。 | 把找工作这件事看得太绝对. The hint supplies the object. 把找工作看得太绝对 and 把找工作这件事看得那么绝对 work too, both unlisted. |
| “Design in isolation, out of touch with what users need.” · 咱们别再____了，先问问用户到底需要什么，再动手改吧。 | 闭门造车 gives advice. 自己瞎琢磨 is a looser, more dismissive paraphrase. None listed. |
| “spoil it by adding something it doesn’t need” · 这汤的味道刚刚好，再加酱油就____了。 | 画蛇添足 predicts the effect of adding soy sauce. 畫蛇添足 is listed. 多此一举 would emphasize needless effort, less clearly spoiling the soup. Unlisted. |
| “close the loop” · 还得跟仓库确认新标签能正常扫码，这个问题的处理才算____。 | 形成闭环. Confirmation is the decisive step. 形成了闭环 and 真正闭环 also work, neither listed. |
| “tighten” · 用螺丝刀把椅子底下松动的螺丝____。 | 拧紧. The screwdriver rules out pressing or tying. 旋紧 and both Traditional spellings are listed. 上紧 is also possible, unlisted. |
| “is considered” · 这片湿地____候鸟的重要停留地。 | 被认为是 includes 是. 被视为、被看作、被看成 and 被认作 are listed. 被看作是 also works, unlisted. I would drop the listed 被认为属于 here. It suggests category membership and sounds awkward with this complement. |
| “won’t make it in time for” · 路上这么堵，我们恐怕____开幕式了。 | 赶不上. 来不及 alone needs a verb before the event. 没法赶上 also fits, unlisted. The list repeats the reference. |
| Explain choosing the train so you can read on the way. | An open express card invites both halves of 之所以…是因为…. The reference models the whole decision and reason. Open writing has no accepted list. |

The short cues leave room for different wording of the same idea. I found no competing meaning that depends on opening the translation. These judgments are editorial. The lists are imperfect, and this trial did not test grading, the frequency of failures or learner outcomes.

## Replay

Use Node 24.13 or newer and run `npm ci` in each revision’s `spikes/mandarin-journal` directory. Set `OPENAI_API_KEY` in the environment. From that directory run the same script by absolute path, with `TRIAL_DIR` pointing to this branch’s trial folder. Each run makes ten paid synthetic calls. An optional case ID such as `correction` limits the run to that input.

```sh
node "$TRIAL_DIR/compare.mjs" > /tmp/journal-cloze-"$(git rev-parse --short HEAD)".jsonl
```

Compare rows by ID. Check `invalid` and empty callbacks as well as the cards. This calls the writer and its validator once per input. The Journal’s separate preparation checks are exercised in [request preparation](../../../../spikes/mandarin-journal/curation-worker.test.ts) and [construction tests](../../../../spikes/mandarin-journal/noticed-targets.test.ts).
