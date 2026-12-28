# Can a fast model recognize a valid typed-recall alternative?

The journal’s `recall-shadow-v3` sends **meaning-binary** to `gpt-6-luna` on OpenAI Decisions (`OPENAI_API_KEY`) and **meaning-graded** to `liquid/d1-ultra` on OpenRouter (`OPENROUTER_API_KEY`). For new clozes, the live comparison uses the sentence and hint directly. It includes the full translation when the learner saw it. Archived trial inputs keep their original cue. A winning option reaches the confidence cutoff at probability ≥ 0.85. Model activity compares binary P(yes) with tutor endorsement and shows the four-way winning labels. The feedback tutor supplies the learner’s grade on submitted rule nonmatches. [Journal runbook](../../RUNBOOK.md#inspect-model-activity)

## 2026-12-10 · Direct Decisions on the 50-card panel

**Direct Luna at 0.85 is a reasonable development choice for the binary shadow check. Keep d1 for the four-way diagnosis.** At 0.85, Luna’s binary question recognized 11/14 valid unlisted answers and d1 recognized 9/14. Both accepted the listed control and neither accepted any of the 35 gold negatives. On the four-way scale, Luna matched the exact label on 30/50 cards and nominated zero fits at either cutoff. The same numeric probability has very different coverage across these two scales.

### One fresh pass per model and question

The two live shadow questions use the meaning framing with the same marked completion, English cue and accepted forms on both providers. The binary question asks for fit as written. The four-way question distinguishes fit, typo, cue mismatch and another miss. The panel has 49 deterministic rule misses and one listed-answer control. Both native providers received one request per question and card with the live 1,200 ms deadline. OpenRouter reported `liquid/d1-ultra-20261015`. OpenAI reported `gpt-6-luna` from its direct Decisions endpoint. [Question builder](../../src/practice/recall-decision-question.ts) · [Frozen cards and rationales](../recall-cases.tsv) · [December 10 replay](2026-12-10.jsonl)

Raw correct counts exact agreement on each scale over all 50. Correct/decided is accuracy among winners at or above the cutoff. Decided/all includes confident negative diagnoses. False accepts/accepts counts wrong **fit** nominations among all fit nominations. A 0/0 entry means the arm nominated nothing. Low counts below-cutoff winners separately from errors. Median and nearest-rank p90 use all 50 attempts. Every attempt returned usage. Costs are OpenRouter-reported and OpenAI-estimated at the Decisions input price. [API and pricing](https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability)

| Model | Question | Cutoff | Raw correct | Correct/decided | Decided/all | False accepts/accepts | Low | Errors | p50/p90 ms | USD/call |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| d1 | binary | 0.85 | 50/50 | 41/41 | 41/50 | 0/10 | 9 | 0 | 182 / 247 | 0.00000716 |
| d1 | binary | 0.90 | 50/50 | 39/39 | 39/50 | 0/9 | 11 | 0 | 182 / 247 | 0.00000716 |
| d1 | four-way | 0.85 | 46/50 | 10/10 | 10/50 | 0/3 | 40 | 0 | 176.5 / 272 | 0.00000879 |
| d1 | four-way | 0.90 | 46/50 | 4/4 | 4/50 | 0/1 | 46 | 0 | 176.5 / 272 | 0.00000879 |
| Luna | binary | 0.85 | 49/50 | 44/44 | 44/50 | 0/12 | 6 | 0 | 160.5 / 214 | 0.00002811 |
| Luna | binary | 0.90 | 49/50 | 39/39 | 39/50 | 0/11 | 11 | 0 | 160.5 / 214 | 0.00002811 |
| Luna | four-way | 0.85 | 30/50 | 2/2 | 2/50 | 0/0 | 48 | 0 | 157.5 / 201 | 0.00002751 |
| Luna | four-way | 0.90 | 30/50 | 1/1 | 1/50 | 0/0 | 49 | 0 | 157.5 / 201 | 0.00002751 |

Luna’s only binary disagreement was a low-confidence Yes (0.62) for 优先级不断变动 when the cue required unpredictability. Its 0.85 band added one valid but provisional answer on the *keep shifting* cue. For the 49 rule misses the d1 four-way arm nominated 2/14 alternatives at 0.85 and 0/14 at 0.90. The control accounts for its remaining fit. Luna’s four-way arm deferred even on that control. Across both models and scales there were zero thresholded false accepts among the same 35 negative fixtures. This small negative panel leaves rare false accepts and automatic grading untested.

### Recorded backtest and every newly accepted fit

In the December 4 d1 replay, reducing the binary cutoff raised coverage from 39/50 to 43/50. Correct fit nominations went from 10 to 12, including the control. Four-way coverage rose from 5/50 to 12/50, with correct nominations rising from two to five. Both cutoffs had 0/35 false accepts for each scale. The reports card illustrates run-to-run variation. The recorded binary Yes for 毫无关系 was 0.8727. The fresh binary calls also said Yes, at 0.7476 (d1) and 0.80 (Luna). Only the recorded trial would gain a fit at 0.85. [December 4 replay](2026-12-04.jsonl)

Each probability is a fit newly accepted in [0.85, 0.90). A dash means the model and date contributed no such accept. The December 4 blank and speaker questions are included for completeness. Blank-graded had no new fit. Gold and provisional flags come from the original panel.

| Question | Case and answer | Gold | Dec 4 d1 | Dec 10 d1 | Dec 10 Luna | Verdict |
| --- | --- | --- | ---: | ---: | ---: | --- |
| meaning-binary | ceremony · 推迟了 | fits | — | 0.8781 | — | correct |
| meaning-binary | last-bus-time · 来不及了 | fits | 0.8883 | — | — | correct |
| meaning-binary | priorities · 优先级不断变动 | fits (provisional) | — | — | 0.8700 | correct |
| meaning-binary | reports · 毫无关系 | fits | 0.8727 | — | — | correct |
| meaning-graded | backup-power · 确保 | fits | 0.8564 | 0.8666 | — | correct |
| meaning-graded | book-back · 放回原来的地方 | fits | 0.8812 | — | — | correct |
| meaning-graded | priorities · 优先级不断变动 | fits (provisional) | 0.8741 | 0.8504 | — | correct |
| blank-binary | ceremony · 推迟了 | fits | 0.8781 | — | — | correct |
| blank-binary | school-cafe · 正对面 | fits | 0.8727 | — | — | correct |
| speaker-binary | survey-optional · 用不着 | fits | 0.8671 | — | — | correct |
| speaker-binary | unanimous · 都同意了 | fits | 0.8613 | — | — | correct |
| speaker-graded | secret · 保密 | fits | 0.8514 | — | — | correct |

### Reproduce from the journal directory

The offline report prints both cutoffs, errors, latency, cost, and every newly accepted case. The recall scorer also supports a single cutoff and prints the 49 rule misses separately from the control.

```sh
node lookup-experiment/cutoff-report.ts recall lookup-experiment/typed-recall/2026-12-10.jsonl
node lookup-experiment/cutoff-report.ts recall lookup-experiment/typed-recall/2026-12-04.jsonl
node lookup-experiment/recall-metrics.ts --threshold 0.85 lookup-experiment/typed-recall/2026-12-10.jsonl
```

To repeat the paid comparison, set the two provider keys and use a fresh output path per model and question.

```sh
for model in d1-ultra luna-decisions; do
  for arm in meaning-binary meaning-graded; do
    node lookup-experiment/recall-run.ts --model "$model" --arm "$arm" --out ".local/new-recall/$model-$arm.jsonl"
  done
done
node lookup-experiment/cutoff-report.ts recall .local/new-recall/*.jsonl
```

**Recommendation.** Use **Luna at 0.85 for binary recall in development** if using the OpenAI credit is preferable. D1 at 0.85 is also supported for binary shadow nominations. The two extra Luna nominations on one fresh pass are too few to rank the models on quality. For four-way shadow review, prefer **d1 at 0.85**. On the two d1 runs, lowering the cutoff added two and three correct fits respectively. Luna produced no fit nominations among 15 gold fits at either cutoff and gave the right exact diagnosis less often. Keep the feedback tutor responsible for the learner-facing judgment. [Reader results and recommendations](../README.md#2026-12-10--openai-decisions-and-the-085-cutoff)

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

The panel and question bytes were frozen at `a1a7d44e` before the calls. Its 47 invented cases accompany three reported answer pairs. 分工 uses the checked-in English cue with an added Mandarin frame. 毫无关系 uses the reports card’s checked-in sentence and cue. 优先级不断变动 uses a newly written card around the reported pair. These examples and their judgments are inspectable without opening a learner journal. Each TSV row contains the blank, English cue, accepted list (reference first), typed answer, category, gold, provisional flag and rationale. [Cases](../recall-cases.tsv) · [Fixture cards](../../src/practice/practice.ts)

All arms insert the typed answer once, as in `两份报告**毫无关系**。`, and supply the English cue and accepted forms. Each question asks about the same completion through blank fit, fluent-speaker acceptability, or contextual equivalence to an accepted answer. The binary scale asks whether it fits as written. The four choices distinguish a fit, a likely typo, a natural completion that misses the cue, and another miss. Only the first is a positive. For example, 会说日语 is a natural completion but a partial answer when the cue requires both Japanese and Korean. The prompt draws on the reader’s sentence/inline presentation and the feedback tutor’s treatment of natural alternatives at baseline `f2b9b1b2` (`feedback-v3`). [Questions](../../src/practice/recall-decision-question.ts) · [Lookup presentation study](../README.md#2026-12-03--how-much-context-does-the-card-decision-need) · [Feedback prompt](../../src/tutor/situations/feedback.ts)

Raw agreement scores the winning label before the probability cutoff. Fit/nonfit collapses all three negative diagnoses. Exact agreement preserves them on graded arms. A winner below 0.90 or a failed request abstains. A confident negative is a decision and never accepts. Each probability comes from the option distribution. The runner interleaves arms, rotates which one goes first for each card, and times one request at a time with a 1,200 ms deadline. Median and nearest-rank p90 cover attempts in the reported group. The 300 calls all returned valid decisions and usage. Estimated costs use $0.042 per million input tokens and zero output charge. OpenRouter reported $0.00236754 for the full run, matching the estimate on 56,370 input tokens. [Provider and parser](../decision-provider.ts) · [Liquid endpoint pricing](https://openrouter.ai/api/v1/models/liquid/d1-ultra/endpoints)

### Reproduce

From the repository root after `npm ci`, replay the recorded pass locally. The report includes disagreements, probabilities and provisional cases. The scorer checks one trial per case per arm and verifies the hash of the card, gold, prompt, options and policy. [Recorded decisions](2026-12-04.jsonl) · [Scorer](../recall-metrics.ts)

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
