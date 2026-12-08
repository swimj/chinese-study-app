# Does open-writing feedback show what to change and why?

On seven held-out answers, the live `feedback-v5` tutor showed a faithful
`original → fixed` edit on all five answers where a correction was expected.
It acknowledged both clean answers without suggesting a change. The previous
prompt, `feedback-v4`, identified the same five language points, gave three
local fixes, and showed zero before-and-after pairs. Both versions agreed on
all seven `landed` judgments. One of those judgments differed from the
expectation set before the trial. [Inputs, expectations and complete first replies](2026-12-08-open-writing-feedback.jsonl)

## What happened on each card

| Card | What the tutor had to notice | Observed v5 feedback |
| --- | --- | --- |
| Return time · question | In 我不知道他何时返回回来。, the two verbs repeat the idea of returning. | Explained the overlap and showed 我不知道他何时返回回来。 → 我不知道他何时回来。 V4 also replaced 何时 with 什么时候. |
| Snow · question | The learner predicted that snow on a cold road would stay frozen. 不可以融化 sounds like a prohibition. | Explained the permission reading and changed only 不可以融化 to 融化不了. V4 rewrote most of the sentence. Both marked the answer as missing the task. We had expected the cold-weather context to carry the meaning. |
| Photos · express | A friend is promised photos after the learner gets home. 发给了你 makes the sending sound complete. | Explained the conflict and deleted only 了 after 发给. It preserved the first sentence, including the natural 了 in 快关门了. |
| Appointment · revise | The learner named the right day for moving a Friday appointment to the following Monday but kept 提前, which moves it earlier. | Said what the clinic would hear and changed only 提前 to 改. Both versions judged that the contradictory request missed the task. |
| Package · express | 没事，包裹我给你放在你家门口了。 answers the neighbor’s thanks and says where the package is. | Acknowledged both parts and accepted the learner’s word order. |
| Concert · revise | In 你知道周六能不能提前进场吗？, 能不能 asks about entry, and 吗 asks whether the friend knows. | Accepted the single sentence and explained what it asks. The tutor could distinguish this case from the redundant question marker in the prompt example. |
| Umbrella · question | The answer contains both 一条雨伞 and 雨下的很大. One point is enough. | Changed only 条 to 把 and preserved 的. “Use 把 rather than 条 to count umbrellas” gives the applicable classifier rule. This was the thinnest explanation of the five. |

Here is the full v5 reply on the photos card.

> 快关门了 sounds natural. Drop 了 after 发给: 到家以后再 already tells your friend when you’ll send the photos, while 发给了你 makes the sending sound like it already happened.
>
> 图书馆快关门了。我到家以后再把剩下的照片发给了你。 → 图书馆快关门了。我到家以后再把剩下的照片发给你。

## Where the cases came from

The return-time submission is the source sentence in Zhang et al. (2022),
Table 1. The snow submission is the source sentence in Sha Lin (2024), Table
12. We wrote journal card contexts around those two published examples. The
other five submissions were written for this trial. All seven were absent
verbatim from the journal source at the tested PR head. The assessment
concerns transfer beyond the journal prompt and demo examples. The model’s
prior exposure to published material is unknown. [Zhang et al., Table 1](https://aclanthology.org/2022.naacl-main.227.pdf#page=1) · [Lin, Table 12](https://doi.org/10.1371/journal.pone.0312881.t012)

## How to inspect or repeat the comparison

Each version received the same seven card and answer pairs through the
journal’s live `tutorTurn` and `validateTurn('feedback', …)` with
`gpt-6.2-sol` and the ordinary feedback settings (`store: false`).
We fixed the expected judgment and acceptable edits before calling the tutor.
The model received the card’s usual reference answer and explanation. The
review criteria stayed outside its input. Each result is the first reply in
a fresh context with empty history. Two agents inspected the wording against
the frozen criteria. There was one generation per version per card.

| Prompt | Repository revision | SHA-256 of rendered feedback instructions |
| --- | --- | --- |
| `feedback-v4` | `df64a3a1` | `d7ba31c32d054d8760cb4adeb0409a2e0111c5aa16e72d4017785ed053a61746` |
| `feedback-v5` | `5e07c48f` | `17602695b605f581018b271e477ec316c7b5fcaecf96d82aae33836db8576f5a` |

Each JSONL row stores the feedback situation’s rendered user input, the
pre-run expectation, and both structured results. To replay the photos case,
run this from `spikes/mandarin-journal` with the journal dependencies and a
tutor API key. When using a checkout that predates the trial, set
`TRIAL_ROWS` to the path of the JSONL file in this PR.

```sh
node --env-file-if-exists=../../.env --env-file-if-exists=.env --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { tutorTurn } from './tutor.ts';
import { validateTurn } from './situations/index.ts';

const path = process.env.TRIAL_ROWS ?? '../../docs/evaluation/trials/2026-12-08-open-writing-feedback.jsonl';
const rows = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));
const row = rows.find(sample => sample.id === 'photos');
const { recentTutorTurns, ...fields } = row.input;
const ctx = { ...fields, tutorHistory: recentTutorTurns, chatHistory: [], saved: [] };
const feedback = validateTurn('feedback', await tutorTurn(ctx), ctx);
console.log(feedback.landed, feedback.reply);
JS
```
