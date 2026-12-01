# Raw word-catalog pilot · 1 December 2026

**Adjust the cross-check before scaling to 2,000 spellings.** On 1,950 fresh natural taps, the raw catalog cut routing to Sol from **99.95% to 87.79%**, a **12.15 percentage-point reduction**. I judged **2 of 237 accepted generated cards invalid (0.84%)**, including one borderline case. Both showed a reading appropriate to the character but explained the wrong lexical unit. The pilot cleared the coverage target and all eight must-defer challenges. It missed the blueprint’s zero-wrong-card target. [Blueprint and gates](../word-catalog-generation.md)

## Every invalid acceptance

| Tap and passage excerpt | Card shown · winning probability | Judgment |
| --- | --- | --- |
| `x0379` · 狗【回】答说：“进来吧，不然我就咬你！” | huí · “reply” · 0.907 | The dog answers. 回答 is the verb here. 回 can mean “reply” independently in 回信 or 回了一句, which makes its card a tempting match for the first syllable of 回答. |
| `x0932` · 我学【会】写数字。 | huì · “know how to” · 0.912 | **Borderline, counted invalid.** The child learned how to write numbers. 会 contributes ability as the result of learning, but showing the ordinary modal card loses the acquisition expressed by 学会. Counting this card as defensible would put the rate at **1/237 (0.42%)**. |

I reviewed each displayed card in its passage. Two further cards disagreed with the independent span and still taught what the highlighted character contributes. 第 labels the ordinal marker in 第一 (`x1219`), and 上 means “attend” in 上学 (`x1412`). Requiring exact span agreement would flag **4/237 (1.69%)**. I found **zero wrong pronunciations**. The 237 acceptances covered 50 spellings and 55 senses. A further natural tap accepted a valid bundled dictionary card for 参与 in both arms. [Passages and credits](sources.md) · [Per-tap judgments](judgments.tsv)

## Routing to Sol

Counts below use all lookups in the column. “Below 0.90” means a positive option won below threshold. A winning negative option counts as No or None fits regardless of its probability.

| Outcome | Natural · seed | Natural · raw | Challenge · seed | Challenge · raw |
| --- | ---: | ---: | ---: | ---: |
| Taps or selections | 1,950 | 1,950 | 24 | 24 |
| Accepted catalog / dictionary | 0 / 1 | 237 / 1 | 0 / 0 | 8 / 0 |
| No eligible candidate | 1,941 | 1,208 (61.95%) | 24 | 0 |
| No / None fits | 1 / 0 | 3 (0.15%) / 68 (3.49%) | 0 / 0 | 0 / 3 |
| Below 0.90 | 7 | 433 (22.21%) | 0 | 13 |
| Decision failure | 0 | 0 | 0 | 0 |
| **Total routed to Sol** | **1,949 (99.95%)** | **1,712 (87.79%)** | **24 (100%)** | **16 (66.67%)** |

**369 natural pilot deferrals were unnecessary** under the annotated target span. In 356 the right card was offered and a positive choice fell below threshold. In 12 the menu returned None fits. In one, the reader resolved 还有 while the annotated 还 had an eligible “also” card (`n187`). Of the 356 low-confidence cases, the model’s winning card was correct in 328. The seed had seven unnecessary natural deferrals. [Initial trace](run.jsonl) · [Extension trace](extension/run.jsonl)

**All eight must-defer challenges deferred.** Three needed a missing sense or reading (着凉, hú in mahjong, and dī for a taxi), three selected fragments, and two had unresolved readings. Of the 16 with a fitting card, eight accepted correctly and eight unnecessarily deferred below threshold, including 張 counting beds and liǎo settling a debt. There were **0/8 invalid challenge acceptances**. [Challenge passages and expected readings](taps.jsonl)

## What to change

Add a contrastive occurrence for single-character verbs to the cross-check. Show a use that licenses the standalone card (请回一句) and a longer word that tempts the selector to accept the same label (回答问题). Keep an independently valid card. Give the selector a concise construction note when it could distinguish the two. Run the checked inventory on these frozen taps for a paired comparison, then repeat on fresh text before scaling. Missing senses such as mahjong hú already deferred successfully. Filling those gaps has lower priority than preventing misleading acceptances.

This run measures the **raw baseline only**. The passages expose two concrete cases for a checker to try to prevent. The improvement from checking remains unmeasured.

## Reproduction and scope

- **Catalog.** I authored all 128 ranked requests directly as Codex (GPT-6) with the blueprint’s generation brief. Six later script variants already had entries and I held 德拉尼 because the spelling alone did not identify its referent. The raw draft contains 152 readings and 376 senses. The ranked inputs represent 1,066/2,110 tokens in the pinned frequency pilot. **No model API calls were used to generate or cross-check catalog content.** Each reading names the generator and has a null checker. The draft was frozen before I saw the passages. [Ranked inputs](requests.jsonl) · [Raw generation](generation.jsonl) · [Provenance and hashes](manifest.json)
- **Sample.** A separate agent chose taps and annotated spans, readings and meanings without seeing the cards or decisions. The first 350 natural taps yielded 45 acceptances, so we added a fixed 1,600 taps from the next licensed stories and encyclopedia sentences. The resulting 307 pages or sentences sample word occurrences, with repeated constructions and names. Learner-selected taps may have a different mix. The 24 authored challenge selections are scored separately. [Sources, sampling and licenses](sources.md)
- **Measurement.** The two arms used the same taps, bundled dictionary and live reader decision function with isolated seed or pilot inventories. OpenRouter served `liquid/d1-ultra-20261015` for all 775 decision calls. The live prompts, 0.90 threshold and 1.2-second timeout applied. The runner stopped at the point where Sol would be called. These rates measure routing, not Sol’s answer quality. [Runner](../../lookup-experiment/catalog-pilot-run.ts) · [Live policy](../../reader-decision.ts)

From `spikes/mandarin-journal`, reproduce the published counts offline or collect fresh paid decisions with `OPENROUTER_API_KEY` set. Use a new output filename for each measurement.

```sh
node design/word-catalog-pilot/score.mjs
npm ci
node --env-file-if-exists=../../.env lookup-experiment/catalog-pilot-run.ts /tmp/catalog-first.jsonl
node --env-file-if-exists=../../.env lookup-experiment/catalog-pilot-run.ts /tmp/catalog-extension.jsonl --extension
```

For an interrupted run, append `--resume` with the same inputs and runner version. If the process died while holding the output lock, confirm it has exited before removing its leftover `.lock` file. The checked-in traces preserve the original decisions. Fresh calls can return different probabilities.
