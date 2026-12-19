# How much English does a cloze need?

I ran the same six direct practice requests through the scripted demo tutor and the journal validators at `a0ceac6e` (ask-v3) and on this branch (ask-v4). The [shared writing guidance](../../../../spikes/mandarin-journal/situations/core.ts) also applies to scheduled practice. No model key was configured. These are authored examples and an editorial assessment. They do not measure learner performance or show how reliably a live model writes hints.

The old card showed everything in the second column at once. The new card starts with the next two columns. The learner can open the translation and always sees it after answering.

| Target | Before | Hint | Sentence | Translation | Does the hint alone point to the answer? |
| --- | --- | --- | --- | --- | --- |
| 被认为是 | 这部电影____中国电影史上的一部经典之作。 This film is considered a classic of Chinese cinema. | is considered | 这部电影____中国电影史上的一部经典之作。 | This film is considered a classic of Chinese cinema. | Yes. The noun phrase after the blank helps elicit 是. 被视为 fits too and is listed. |
| 有所 | 这个月的菜价____下降。 Vegetable prices have fallen somewhat this month. | somewhat | 这个月的菜价____下降。 | Vegetable prices have fallen somewhat this month. | Partly. 下降 supplies the change. 略有 and 稍有 also work here and are listed. |
| 把…看得太绝对 | 孩子该不该用手机？我觉得不能____，还得看孩子多大。 | take too absolute a view of this issue | 孩子该不该用手机？我觉得不能____，还得看孩子多大。 | Should children use phones? I don’t think we can take such an absolute view of this issue. It depends on the child’s age. | Yes. “This issue” cues the object in 把这个问题看得太绝对. 把这事看得太绝对 also fits the whole gap. |
| 毫不相关 | 两份报告____。 The two reports have nothing to do with each other. | completely unrelated | 两份报告____。 | The two reports have nothing to do with each other. | Yes for the meaning. The demo tutor also credits 毫无关系 on this untargeted meaning card. |
| 毫无关系 | The kettle broke, but that has nothing to do with the power cut. 水壶坏了，跟停电____。 | has nothing to do with | 水壶坏了，跟停电____。 | The kettle broke, but that has nothing to do with the power cut. | Yes for the relationship. 跟停电 is already in place. The demo also credits 毫不相关 here. |
| 让人觉得 | You step inside an empty station after dark. “The empty station makes you feel a little uneasy.” 这座空荡荡的车站____有点不安。 | makes people feel | 这座空荡荡的车站____有点不安。 | The empty station makes people feel a little uneasy. | Yes for a general impression. “Makes you feel” also invited a personal reaction such as 让我感觉. “People” keeps the distinction. 让人感到 is listed. |

The useful extra words were the internal object and the person experiencing the feeling. Keep those details even when they cost a few more words. The [fixture](../../../../spikes/mandarin-journal/fixture.ts) retains the ambiguous station example in its earlier attempts to exercise feedback on that reading.

## Repeat with the live tutor

Use the same [runner](compare.mjs) against both checkouts. From each checkout’s `spikes/mandarin-journal` directory after `npm ci`, run the following with an absolute path to this branch’s script. Set `OPENAI_API_KEY` in the environment. The live run makes six synthetic requests and can incur charges. Omit `--live` to reproduce the demo without a key.

```sh
node "$TRIAL_DIR/compare.mjs" --live
```

Keep the reported model and prompt version with each result. Count missing and invalid exercises. Read the hint alone first, then try the sentence without the translation. Record plausible alternatives and check whether the cue distinguishes them or the card credits them. Finally check the translation against the completed Mandarin, including tone and any words filled inside the pattern.
