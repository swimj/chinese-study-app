# Can a fast model recognize a valid typed-recall alternative?

## 2026-12-04 · Results and recommendation

**Try the meaning-framed yes/no question in shadow at 0.90.** On 49 answers the deterministic rule would miss, it confidently recognized 9 of 14 valid alternatives and accepted 0 of 35 wrong answers. The call took 186 ms at the median and 255 ms at p90, at an estimated $0.0072 per thousand calls. The three binary arms agreed with every raw fit/nonfit label. The four-way scale often identified the right diagnosis but seldom cleared the same cutoff.

Each arm saw the same 50 cards once through OpenRouter’s native Decisions endpoint, served by `liquid/d1-ultra-20261015`. The first table covers the 49 rule misses. The 50th card, 分工 for 责任分配, is a listed alternative. All six arms accepted that control at the cutoff. It would bypass a shadow call on misses.

| Arm | Raw fit/nonfit | Raw exact label | False accepts ≥.90 | True accepts ≥.90 | Abstain | Median / p90 ms | Mean input tokens | Est. USD/call |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| blank-binary | 49/49 | 49/49 | 0/35 | 8/14 | 15/49 (31%) | 172 / 315 | 161.4 | 0.00000678 |
| blank-graded | 48/49 | 45/49 | 0/35 | 0/14 | 46/49 (94%) | 176 / 302 | 200.4 | 0.00000842 |
| speaker-binary | 49/49 | 49/49 | 0/35 | 7/14 | 11/49 (22%) | 177 / 259 | 173.4 | 0.00000728 |
| speaker-graded | 49/49 | 47/49 | 0/35 | 0/14 | 46/49 (94%) | 181 / 265 | 212.4 | 0.00000892 |
| **meaning-binary** | **49/49** | **49/49** | **0/35** | **9/14** | **11/49 (22%)** | **186 / 255** | **170.4** | **0.00000716** |
| meaning-graded | 49/49 | 46/49 | 0/35 | 1/14 | 45/49 (92%) | 184 / 367 | 209.4 | 0.00000880 |

**By category.** Each cell counts raw winners matching the gold on that arm’s scale. On the common fit/nonfit question, every arm got every category right except blank-graded, which got 13/14 alternatives. There were zero thresholded false accepts in every category. The replay command below prints the category denominators, true and false accepts, and abstentions for each arm.

| Category | Cases | blank-binary | blank-graded | speaker-binary | speaker-graded | meaning-binary | meaning-graded |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Unlisted alternative | 14 | 14 | 13 | 14 | 14 | 14 | 14 |
| Clear miss | 6 | 6 | 4 | 6 | 5 | 6 | 4 |
| IME / homophone typo | 7 | 7 | 7 | 7 | 7 | 7 | 7 |
| Wrong sense | 7 | 7 | 7 | 7 | 7 | 7 | 7 |
| Partial answer | 7 | 7 | 6 | 7 | 6 | 7 | 6 |
| Sentence fits, cue missed | 8 | 8 | 8 | 8 | 8 | 8 | 8 |
| Listed control | 1 | 1 | 1 | 1 | 1 | 1 | 1 |

**Where the framings differ.** The meaning arm gained two accepts over speaker on 都同意了 for unanimous agreement and 用不着 for an optional survey field. Against blank it gained 推迟了 and 正对面 but deferred on 来不及了 for catching the last bus, a net gain of one. Among graded arms, meaning cleared the cutoff on just 保密. Speaker’s one extra exact diagnosis over meaning was the malformed noodle sentence with 捞出来. Blank and meaning both called it a cue mismatch. All three called the clipped 之 in 周五____ a typo, and only blank called 着急 a cue mismatch on the provisional “worried” card. These small differences offer little reason to rank the framings. The binary scale yielded substantially more confident positives.

**What the probability means for a learner.** With 两份报告____ and “have nothing to do with each other,” all six raw winners endorsed 毫无关系 and all six abstained at 0.90. Meaning-binary assigned yes 0.873. When the cue required the reports to *contradict* each other, the same answer drew no at 0.992. For 优先级不断变动, meaning-binary accepted “keep shifting” at 0.957 and deferred on “hard to predict” (no at 0.799). The first gold is provisional because repetition and frequency can carry different emphasis. Calling it wrong would give every binary arm one false accept. Omitting all four provisional rows gives meaning-binary 8/12 true accepts and 0/33 false accepts.

**How to use a shadow trial.** On a submitted rule miss, run meaning-binary alongside the usual feedback tutor and record the winner and probability beside the tutor’s independent judgment. Review confident positives first, including cases where the tutor gave no explicit alternative judgment. An absent annotation leaves a case open. Sample negative and deferred calls too, especially ambiguous cues. All six arms shared the same 35 hand-picked negatives. A larger set of naturally occurring misses would test how often high-confidence positives mislead, and how much of the learner’s actual practice this could help.

The stronger tutor should own the explanation and final pedagogical judgment. If shadow review supports a later decision-first flow, a confident yes could nominate an alternative for the tutor to confirm. Uncertain calls, nonfits, and questions about a typo or the cue go straight to the tutor for interpretation. In this panel, 40/49 misses had no confident positive nomination from meaning-binary. Running the shadow call alongside feedback avoids adding the measured decision latency to the learner’s wait. The existing practice model assigns the grade by rule and gives the tutor the keep, release or contrast choice. [Practice model](../../MODEL.md)

### Panel and scoring

The panel and question bytes were frozen at `a1a7d44e` before the calls. Its 47 invented cases accompany three reported answer pairs. 分工 uses the checked-in English cue with an added Mandarin frame. 毫无关系 uses the reports card’s checked-in sentence and cue. 优先级不断变动 uses a newly written card around the reported pair. These examples and their judgments are inspectable without opening a learner journal. Each TSV row contains the blank, English cue, accepted list (reference first), typed answer, category, gold, provisional flag and rationale. [Cases](../recall-cases.tsv) · [Fixture cards](../../practice.ts)

All arms insert the typed answer once, as in `两份报告**毫无关系**。`, and supply the English cue and accepted forms. Each question asks about the same completion through blank fit, fluent-speaker acceptability, or contextual equivalence to an accepted answer. The binary scale asks whether it fits as written. The four choices distinguish a fit, a likely typo, a natural completion that misses the cue, and another miss. Only the first is a positive. For example, 会说日语 is a natural completion but a partial answer when the cue requires both Japanese and Korean. The prompt draws on the reader’s sentence/inline presentation and the feedback tutor’s treatment of natural alternatives at baseline `f2b9b1b2` (`feedback-v3`). [Questions](../../recall-decision-question.ts) · [Lookup presentation study](../README.md#2026-12-03--how-much-context-does-the-card-decision-need) · [Feedback prompt](../../situations/feedback.ts)

Raw agreement scores the winning label before the probability cutoff. Fit/nonfit collapses all three negative diagnoses. Exact agreement preserves them on graded arms. A winner below 0.90 or a failed request abstains. A confident negative is a decision and never accepts. Each probability comes from the option distribution. The runner interleaves arms, rotates which one goes first for each card, and times one request at a time with a 1,200 ms deadline. Median and nearest-rank p90 cover attempts in the reported group. The 300 calls all returned valid decisions and usage. Estimated costs use $0.042 per million input tokens and zero output charge. OpenRouter reported $0.00236754 for the full run, matching the estimate on 56,370 input tokens. [Provider and parser](../decision-provider.ts) · [Liquid endpoint pricing](https://openrouter.ai/api/v1/models/liquid/d1-ultra/endpoints)

### Reproduce

From `spikes/mandarin-journal/` after `npm ci`, replay the recorded pass locally. The report includes disagreements, probabilities and provisional cases. The scorer checks one trial per case per arm and verifies the hash of the card, gold, prompt, options and policy. [Recorded decisions](2026-12-04.jsonl) · [Scorer](../recall-metrics.ts)

```sh
node lookup-experiment/recall-metrics.ts lookup-experiment/typed-recall/2026-12-04.jsonl
```

For fresh paid calls, set `OPENROUTER_API_KEY` in the environment or load it with Node’s `--env-file`. Choose any arm name from the table, or `all` for one complete pass over all six. Each invocation requires a new output path. The private JSONL retains exact requests and provider responses. The shareable export contains only the fields needed to replay the decisions.

```sh
node --env-file=/path/to/keys.env lookup-experiment/recall-run.ts \
  --arm meaning-binary --out .local/recall-eval/meaning.jsonl
node --env-file=/path/to/keys.env lookup-experiment/recall-run.ts \
  --arm all --out .local/recall-eval/all.jsonl
node lookup-experiment/recall-metrics.ts .local/recall-eval/all.jsonl
node lookup-experiment/recall-metrics.ts --shareable .local/recall-eval/all.jsonl > .local/recall-eval/replay.jsonl
```
