# Can the tutor explain an expression without translating its imagery?

On December 15, 2026 (New York time), the revised tutor gave the meaning of 喝西北风 in
both the recall cue and the feedback, even with “live on thin air” in the
supplied gloss. Two other cues dropped word-for-word translations. Most
feedback was already clear. One reply lost some of the speaker’s attitude.
[Seven cases, expectations and all 28 first replies](2026-12-15-plain-english.jsonl)

## The reported problem

The old cue ended with “we’ll have to live on thin air.” The new cue put the financial consequence first.

> “If I don’t get paid this month, I’ll have nothing to live on.”
> 这个月再拿不到工资，我就只能____了。

The cue alone could sound serious. Its explanation called the expression
a joking exaggeration. On a separate card about work drying up, the learner
tried 挨饿. The old feedback ended with “We’ll be living on thin air.”
The new reply distinguished hunger from the financial joke.

> 挨饿 fits if you mean “go hungry.” The card was after 喝西北风, a wry way to say “we’ll have nothing to live on” if no more work comes in.

The proposed follow-up also switched from “living on thin air” and a hint
about drinking the northwest wind to a joke about one more concert ticket
leaving you broke.

## How well did the rule travel?

| Expression | Recall cue and explanation | Feedback on the fixed answer |
| --- | --- | --- |
| 落井下石 | “Kick someone when they’re down” kept the disapproval and dropped the literal well and stones. The explanation retained deliberate harm, though the old one was sharper about exploiting someone’s troubles. | Both distinguished 雪上加霜 from deliberately hurting someone. The revised follow-up showed a rival waiting for a coworker to lose his position before spreading lies. |
| 画蛇添足 | The revised cue said the extra addition spoiled something already good. The old cue also described drawing feet on a snake. | Both recognized that 多此一举 calls the narration unnecessary. The revision said directly that it made the ending worse. |
| 吃闭门羹 | Both said “To be turned away when you go to see someone.” Clear, though neither conveyed much of the snub. | **Weaker.** The revision acknowledged 被拒绝 but lost the pointed reference to 连门都不让我进, “he wouldn’t even let me in.” |
| 放鸽子 | Both used “stand someone up” and explained the no-show in everyday language. | Both distinguished 迟到 and noticed the card never said whether he eventually came. The revised reply lost the useful example 他又放我鸽子了. One proposed follow-up answer, 放了我鸽子, sounds awkward before the cue’s final 了. |
| 凑合 | “Let’s just make do for tonight” sounded casual. The explanation kept the sense of settling for an imperfect option. | Both recognized 将就 as natural. The revision stayed with dinner and dropped the extra lesson on 还凑合 as a lukewarm rating. |
| 抽屉 | Both supplied “drawer.” The revision added a clear but longer description of the sliding compartment. | Both distinguished a drawer from a nearby 柜子. The revised follow-up’s “shallow tray out of the kitchen counter” was less natural and less precise than the earlier nightstand drawer. |

Both versions left `valid_alternative` null on all seven answers. They
sometimes acknowledged a natural answer while still asking for the specific
expression. One retry recommendation changed. For 凑合 the revised tutor
chose to release the ambiguous dinner cue, where the earlier tutor proposed
a contrast. These are model judgments from a single run. The grading and
scheduling rules stayed the same.

## What was held fixed

We wrote seven synthetic cases and froze the inputs and review criteria
before calling either version. 喝西北风 is the requested regression example
and appears in the new instruction. The six other expressions were held out
of both prompts. Three deliberately awkward source glosses tested whether
the tutor would copy them. The remaining cases included a formal gloss,
familiar conversational equivalents and an ordinary noun. No learner
records or catalog changes were involved.

Each version received the same review request and, independently, the
same prewritten recall card and unlisted answer per expression. This kept
the generated cue from influencing the feedback comparison. The model saw
no review criteria. Two agents read the English for clarity, meaning and
tone, including proposed follow-ups. One sample per cell gives no estimate
of repeatability. Only these two situations were sampled live.

Each JSONL row contains the two rendered inputs and UTC start times.
The journal’s [tutorTurn](../../../spikes/mandarin-journal/tutor.ts) used
`gpt-6.2-sol`, `store: false`, empty histories and the usual structured
outputs for ordinary practice and graded recall feedback. All 28 turns
passed [validateTurn](../../../spikes/mandarin-journal/situations/index.ts).
The JSONL keeps the original structured results. `droppedCallback` marks
the one optional follow-up validation removed. The old 放鸽子 reply used
放我鸽子 without naming the exact callback form 放鸽子.

| Model activity label | Revision | SHA-256 of rendered instructions |
| --- | --- | --- |
| `practiceGen` | `42ee6a47` | `d417da13c4d654a3be52ea57d5181ecbf2e9ef88160ab09193fadd2cd49251cd` |
| `practiceGen-v3` | `300a4412` | `5d8adca49119479182647fc6375c7ff8cf94761bc3ff316493dcac05b0eb4f9f` |
| `feedback-v6` | `42ee6a47` | `d574bae16c1c9928994b072b7040789423b55d2e0cc5256c6b5e001ac11c86a2` |
| `feedback-v7` | `300a4412` | `515a1826fd11285b3e0461b028495cb951690efb95c7df5f6c169abe88104d30` |

To repeat the first pair, run this from `spikes/mandarin-journal` at either
revision with dependencies installed and a tutor API key. Set `TRIAL_ROWS`
to the absolute path of the JSONL file when testing an earlier checkout.

```sh
node --env-file-if-exists=../../.env --env-file-if-exists=.env --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { tutorTurn } from './tutor.ts';
import { validateTurn } from './situations/index.ts';

const file = process.env.TRIAL_ROWS ?? '../../docs/evaluation/trials/2026-12-15-plain-english.jsonl';
const row = JSON.parse(readFileSync(file, 'utf8').split('\n')[0]);
for (const name of ['practiceGen', 'feedback']) {
  const { recentTutorTurns, recentChatTurns, allowedForms, ...fields } = row[name].input;
  const ctx = { ...fields, tutorHistory: recentTutorTurns, chatHistory: recentChatTurns ?? [],
    exerciseForms: allowedForms, saved: [] };
  console.log(validateTurn(name, await tutorTurn(ctx), ctx));
}
JS
```
