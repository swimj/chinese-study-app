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
