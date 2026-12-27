# What should a Mandarin lookup underline?

Open the [offline replay](replay/index.html) from this checkout. Choose **Decision eval** for the original lookups or **Missing-sense menus** for the paired passages where a definition was withheld and restored.

For the earlier blind comparisons, choose **Lookup answers** or **Sense selection**, pick a passage, and choose **Show answers now** or **Replay measured wait**. The cards are shuffled for each passage. **Reveal models** shows the provider, effort and time beside each model answer. The [November 30 selector and explanation results](#november-30-2026--openrouter-on-both-stages) compare eight settings against the recorded references.

The [typed-recall experiment](typed-recall/README.md) uses the same decision provider to judge learner-written cloze answers. It compares six arms and includes a replay that can be scored offline.

## Recommended reader fast path

The journal uses **`liquid/d1-ultra` on OpenRouter (`OPENROUTER_API_KEY`) at ≥0.85** with at most one decision per lookup. It sends the sentence containing the matched characters and marks their exact occurrence inline with `**`. A focus crossing a sentence break uses the full passage.

| Catalog senses for the matched span | Decision |
| --- | --- |
| Zero | When the legacy dictionary supplies one clear reading and gloss, check it as a singleton. Otherwise go directly to the contextual explanation. |
| One | Ask whether the stored pronunciation and meaning fit those exact characters here. Show the card if P(yes) ≥0.85. |
| Several | Ask which sense fits, offering each pronunciation and meaning plus **None fits**. Show the winning catalog card if its probability is ≥0.85. |

On acceptance, return the stored pronunciation and definition. For a lookup without a candidate, **No**, **None fits**, a below-threshold choice or a failed decision, use [Explain in context](../RUNBOOK.md#switch-contextual-lookups-or-casual-chat) (Terra at medium effort by default). A broken word boundary is a reason to answer **No** or **None fits** in the same call. This also covers a valid word whose meaning is absent from the catalog.

The diagnostic unit question uses the same model and 0.85 cutoff in evaluation. On the four passages in the November 30 missing-sense study, the selector alone deferred on all 20 incomplete menus and showed all 20 restored cards. Requiring a separate unit score of ≥0.90 would have withheld 15 of those correct cards. On the original catalog-matched fixtures, the one-call policy showed 75/135 cards (55.6%), all correct. Check wrong cards and unnecessary deferrals on fresh reader passages before broad rollout.

## 2026-12-10 · OpenAI Decisions and the 0.85 cutoff

**Keep d1-ultra for reader lookups.** At 0.85 on the 66-case panel, d1 showed 37 correct sense cards and one wrong card. Luna showed 27 correct and two wrong. More importantly for the cutoff, six real reader lookups would have gained a card at 0.85. The later contextual answer and catalog growth agreed with three of those cards and chose a different span and sense for the other three.

### Fresh paired panels

Each provider received the same 66 occurrences once per question, with the live sentence window, inline focus, instructions, labels, and 1,200 ms deadline. Both questions ran for every occurrence. Only sense currently routes a live reader lookup. OpenRouter served `liquid/d1-ultra-20261015`. Direct OpenAI served `gpt-6-luna` via `POST /v1/decisions`, using a predicate for yes/no and a choice for menus. Each call contained one question. The earlier OpenRouter `luna-low` chat arm supplies no probabilities for this comparison. [OpenAI Decisions guide](https://developers.openai.com/api/docs/guides/decisions) · [Create a decision](https://developers.openai.com/api/reference/resources/decisions/methods/create) · [Lookup labels and passages](decision-cases.ts)

A decision is **any** winner whose option probability meets the cutoff, including No or None fits. An **accept** is a positive unit or a displayed sense. Raw accuracy scores the winner against the frozen gold over all attempts. Correct/decided scores only winners that clear the cutoff. Low counts below-cutoff winners. Errors are separate, so decided + low + errors equals the panel size. Median and nearest-rank p90 include all attempts. Every fresh call returned usage. USD/call is the reported OpenRouter charge or the standard OpenAI Decisions estimate from input usage. OpenAI charges $0.10 per million uncached input tokens and zero for output. [Measured observations](decision-replays/2026-12-10.jsonl) · [Decisions pricing](https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability)

| Model | Question | Cutoff | Raw correct | Correct/decided | Decided/all | False accepts/accepts | Low | Errors | p50 / p90 ms | USD/call |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| d1 | unit | 0.85 | 59/66 | 40/40 | 40/66 | 0/35 | 26 | 0 | 173.5 / 211 | 0.00000570 |
| d1 | unit | 0.90 | 59/66 | 28/28 | 28/66 | 0/23 | 38 | 0 | 173.5 / 211 | 0.00000570 |
| d1 | sense | 0.85 | 61/66 | 59/60 | 60/66 | 1/38 | 6 | 0 | 174 / 211 | 0.00000898 |
| d1 | sense | 0.90 | 61/66 | 55/56 | 56/66 | 1/37 | 10 | 0 | 174 / 211 | 0.00000898 |
| Luna | unit | 0.85 | 49/66 | 16/18 | 18/66 | 1/10 | 46 | 2 | 159 / 202 | 0.00002567 |
| Luna | unit | 0.90 | 49/66 | 10/11 | 11/66 | 1/5 | 53 | 2 | 159 / 202 | 0.00002567 |
| Luna | sense | 0.85 | 54/66 | 41/43 | 43/66 | 2/29 | 23 | 0 | 164.5 / 261 | 0.00003176 |
| Luna | sense | 0.90 | 54/66 | 37/38 | 38/66 | 1/25 | 28 | 0 | 164.5 / 261 | 0.00003176 |

Luna returned option probabilities in hundredths on this run. D1 returned finer-grained scores. The same numeric cutoff gave different coverage. In the 0.85–<0.90 band, d1 got 12/12 unit winners and 4/4 sense winners right. Luna got 6/7 unit winners and 4/5 sense winners right. The one new Luna sense error was *dǎo*, “fall,” for soup being poured out. The immediately preceding sentence distinguishes the soup from a tree that falls. Both models saw the identical target sentence for those two cases. At 0.90, d1 already showed the “fall” card for the soup, and Luna already showed modal *děi*, “must,” for the degree marker in 跑得再快一点. Luna also accepted 小米 inside 小米粥 as a complete unit at 0.98 and returned refusals on the two unit questions about 倒. These few observations describe the operating points on this deliberately difficult panel.

### December 4 replay and individual accepts

Rescoring the December 4 d1 sentence/inline pass at 0.85 raised unit decisions from 26/66 to 39/66, adding 12 correct accepts and one correct No. Sense decisions rose from 57/66 to 60/66, adding two correct cards and one correct None fits. The one existing wrong sense card persisted. On the paragraph/fields comparison, unit decisions rose from 25/66 to 31/66 and sense decisions from 54/66 to 56/66. The five newly accepted units and one newly shown card all matched gold. The same fixtures appear on both dates. The two runs measure repeatability on those cases. [December 4 observations](decision-replays/2026-12-04.jsonl)

Each number below is a positive winner newly accepted at 0.85. A dash means that run had no positive winner in the band for that fixture. The interval includes exactly 0.85 and excludes exactly 0.90. The replay uses full precision.

| Question | Fixture and focus | Winner | Gold | Dec 4 d1 inline | Dec 4 d1 fields | Dec 10 d1 inline | Dec 10 Luna inline | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sense | bubble · 泡沫 | 泡沫/1 | 泡沫/1 | — | — | — | 0.8700 | correct |
| sense | first-still · 还 | still | still | 0.8628 | — | — | — | correct |
| sense | only-grad-student-fit · 研究生 | decision/研究生/student | decision/研究生/student | — | — | — | 0.8500 | correct |
| sense | only-publications-inside-kiosk · 报刊 | decision/报刊/publications | decision/报刊/publications | — | 0.8833 | — | — | correct |
| sense | second-return · 还 | return | return | — | — | 0.8862 | — | correct |
| sense | soup-poured-out · 倒 | 倒/fall | none | — | — | — | 0.8800 | **false accept** |
| sense | tree-falls · 倒 | 倒/fall | 倒/fall | — | — | — | 0.8800 | correct |
| sense | wait-a-moment · 片刻 | 片刻/moment | 片刻/moment | 0.8931 | — | — | — | correct |
| unit | ambiguous · 还 | yes | yes | 0.8977 | — | 0.8671 | — | correct |
| unit | bare-xing · 行 | yes | yes | — | 0.8883 | — | — | correct |
| unit | count-again · 数 | yes | yes | — | 0.8883 | — | — | correct |
| unit | degree · 有所 | yes | yes | 0.8833 | — | 0.8671 | — | correct |
| unit | degree-after-run · 得 | yes | yes | — | — | 0.8613 | — | correct |
| unit | drive-at-night · 开夜车 | yes | yes | 0.8727 | — | 0.8833 | — | correct |
| unit | first-still · 还 | yes | yes | — | — | — | 0.8700 | correct |
| unit | hang-up-missing · 挂 | yes | yes | 0.8553 | — | 0.8833 | — | correct |
| unit | hang-up-restored · 挂 | yes | yes | 0.8553 | — | 0.8931 | — | correct |
| unit | have-visited · 过 | yes | yes | 0.8553 | — | — | — | correct |
| unit | know-neighbors-missing · 熟 | yes | yes | 0.8727 | — | — | — | correct |
| unit | missed-appointment · 放鸽子 | yes | yes | 0.8727 | 0.8781 | 0.8977 | — | correct |
| unit | must-run · 得 | yes | yes | 0.8781 | — | 0.8671 | — | correct |
| unit | only-foam-fit · 泡沫 | yes | yes | — | — | — | 0.8600 | correct |
| unit | only-publications-fit · 报刊 | yes | yes | — | — | — | 0.8500 | correct |
| unit | only-screwdriver-drink · 螺丝刀 | yes | yes | 0.8931 | 0.8613 | 0.8883 | — | correct |
| unit | same-number · 数 | yes | yes | — | — | 0.8671 | — | correct |
| unit | soup-poured-out · 倒 | yes | yes | — | — | 0.8613 | — | correct |
| unit | study-overnight · 开夜车 | yes | yes | 0.8883 | 0.8931 | — | — | correct |
| unit | take-the-blame · 背黑锅 | yes | yes | 0.8977 | — | 0.8553 | — | correct |
| unit | talented-pianist · 天才 | yes | yes | — | — | — | 0.8900 | correct |
| unit | wait-a-moment · 片刻 | yes | yes | — | — | — | 0.8600 | correct |

The older 27-case and eight-case replays retain their original labels. Across five d1 passes, the 27-case replay added nine unit accepts and three sense accepts, all correct. The eight-case replay added two correct unit accepts. Across the nine context presentations of those panels, 49/49 additional unit accepts and 11/12 additional sense accepts matched the labels frozen for that study. The one disagreement was 报刊 in 报刊亭 under paragraph/fields. The December 4 panel credits this component sense. Repeated decisions on the same fixture share its gold. [All 75 earlier band accepts, by panel, presentation and repeat](decision-replays/earlier-band-accepts.tsv)

### What happened to real below-cutoff lookups?

The December 10 private copy combined a verified SQLite startup backup at 01:08 UTC with stable copies of the lookup and catalog sidecars through 01:31 UTC. All seven current-policy cases in the band appeared in the backup. The later sidecar decision fell outside it. Each original lookup counts once, using the outcomes report’s preferred contextual answer and catalog-growth receipt. A disagreement is a **proxy false accept** relative to that later evidence. All 14 current-policy fast accepts lacked a stronger-model comparison. The copy measures the effect of adding this band. [Outcome definitions](../src/reading/reader-decision-comparison.ts) · [Report and recheck selection](../src/reading/reader-decision-report.ts)

Under policy 4, 19/34 d1 decisions had winning probability below 0.90. Of those, 7/19 landed in the band. Six of the 18 below-cutoff **positive** winners would newly show a card, raising accepts from 14/34 to 20/34. Three of the six later linked to the same card, two added a new sense, and one linked outside the offered menu. Each of the six came from a distinct occurrence. The seventh band winner was None fits and would still defer. The private journal contains sense decisions only.

| Case | Question / winner | P | Later outcome | Change to span | Accept verdict at 0.85 |
| --- | --- | ---: | --- | --- | --- |
| R01 | singleton / Yes | 0.861343 | linked to selected card | same | supported |
| R02 | singleton / Yes | 0.861343 | linked to selected card | same | supported |
| R03 | singleton / Yes | 0.867135 | added a new sense | expanded | proxy false accept |
| R04 | menu / None fits | 0.867703 | added a new sense | expanded | still deferred |
| R05 | menu / A | 0.874659 | linked to selected card | same | supported |
| R06 | singleton / Yes | 0.878103 | added a new sense | expanded | proxy false accept |
| R07 | menu / A | 0.897918 | linked outside offered cards | contracted | proxy false accept |

The earlier paragraph/fields policy 3 contributed 40 d1 calls. Its records predate per-call presentation metadata. Of 30 winners below 0.90, 25 were positive, one was No and four were None fits. Its six band winners comprised five new accepts, four of which linked to the same card. The other added a sense. There were no unresolved comparisons among the new accepts from either policy.

| Earlier case | Question | P | Later outcome | Accept verdict at 0.85 |
| --- | --- | ---: | --- | --- |
| H01 | menu | 0.870578 | linked to selected card | supported |
| H02 | singleton | 0.872720 | added a new sense | proxy false accept |
| H03 | menu | 0.877530 | linked to selected card | supported |
| H04 | singleton | 0.888283 | linked to selected card | supported |
| H05 | singleton | 0.893088 | linked to selected card | supported |
| H06 | menu / None fits | 0.894552 | kept with the passage | still deferred |

### Reproduce from the journal directory

Score either dated replay offline. For fresh calls set `OPENROUTER_API_KEY` for d1 and `OPENAI_API_KEY` for direct Luna, and choose new private output paths. A completed panel can contain a provider refusal and return a nonzero runner status. The scorer retains that attempt. Score different dates in separate invocations.

```sh
node lookup-experiment/cutoff-report.ts replay lookup-experiment/decision-replays/2026-12-10.jsonl
node lookup-experiment/cutoff-report.ts replay lookup-experiment/decision-replays/2026-12-04.jsonl

node lookup-experiment/decision-run.ts --window sentence --format inline d1-ultra .local/d1-lookup-new.jsonl 1
node lookup-experiment/decision-run.ts --window sentence --format inline luna-decisions .local/luna-lookup-new.jsonl 1
node lookup-experiment/cutoff-report.ts lookup .local/d1-lookup-new.jsonl .local/luna-lookup-new.jsonl
```

**Recommendation.** Use **d1-ultra at 0.85 for the diagnostic unit question**. It gained 12 correct unit accepts on each date with zero new false accepts. Keep **d1-ultra at 0.90 for reader sense**. Its fresh fast path showed more correct cards, and the changed spans on 3/6 additional real accepts make 0.85 too risky as a general reader default. Luna’s 0.85 probabilities also supported fewer correct reader decisions. The binary recall shadow has a different result. [Typed-recall comparison](typed-recall/README.md#2026-12-10--direct-decisions-on-the-50-card-panel)

## 2026-12-04 · Sentence + inline on the expanded decision panel

**Keep sentence + inline as the default for ordinary taps, with a qualification for passages whose meaning depends on an earlier sentence.** The December 3 catalog pilot still favors that default on token usage and correct cards shown. On the 66 deliberately difficult cases below, paragraph + fields took the intended route on one more case and showed no wrong cards. The clearest losses for sentence + inline came when the speaker left the object of a verb unstated. [Catalog pilot results](#2026-12-03--how-much-context-does-the-card-decision-need)

Each arm ran one paired unit/sense pass with `liquid/d1-ultra` (served as `liquid/d1-ultra-20261015`), cutoff ≥0.90 and a 1,200 ms timeout. These scores use the single **sense** call that decides what the reader sees. An intended route either shows the correct card or defers when no offered card fits. Errors stay in the denominator and earn no credit.

| Presentation | Right cards | Wrong cards | Correct deferrals | Missed fits | Errors | Intended routes | p50 / p90 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Sentence + inline (live, matrix recommendation) | 36 | 1 | 25 | 4 | 0 | 61/66 | 175 / 266 |
| Paragraph + fields (matrix baseline) | 37 | 0 | 25 | 3 | 1 | 62/66 | 163 / 245 |

The sentence window shortened 11 passages. Two pairs deliberately have identical target sentences and candidate lists. Given only 结果还是**倒**了, sentence + inline showed *dǎo*, “fall over,” for both the tree and the leftover soup. Paragraph + fields accepted the tree and deferred on the soup, which was poured out (*dào*). Given 我第二天就**打**了, the sentence arm deferred twice. The paragraph arm used the phone number and vaccination notice to select the right card both times. On the 65 sense calls with usage from both arms, sentence + inline used 13,917 input tokens against 15,682 for paragraph + fields (11.3% fewer).

### Which difficulties does the panel cover?

Each occurrence has one primary category and two provisional editorial labels. The sense label judges the card against the full passage. The unit label independently judges the complete word or expression. The cases deliberately vary boundaries, context and candidate availability. The separate eight-case `missing-senses` panel keeps its four withheld/restored menu pairs. Use the catalog pilot to estimate how frequently these decisions arise in reader traffic. [Case inventory and rationales](decision-cases.ts)

| Category | Example | Expected fit / defer | Intended, sentence + inline | Intended, paragraph + fields |
| --- | --- | ---: | ---: | ---: |
| Word boundary | 天才 names a genius, but 明【天才】能拿到货 splits 明天 and 才. | 5 / 7 | 11/12 | 12/12 |
| Missing sense | 挂 ends a telephone call. Withhold or restore that choice in the same passage. | 4 / 5 | 9/9 | 9/9 |
| Contrasting senses | 倒 changes reading with the context. The two occurrences of 数 in 数了一遍，还是原来那个数 also take different cards. | 10 / 2 | 8/12 | 10/12 |
| Compound component or competing span | 报刊 explains the stock of a 报刊亭. “Horse” would mislead a reader of 马达. | 7 / 3 | 10/10 | 8/10 |
| Unresolved reading | A card bearing only 长 permits *cháng* or *zhǎng*. 长高 supplies the growth reading. | 3 / 5 | 8/8 | 8/8 |
| Fixed expression | 放鸽子 can describe missing an appointment. Opening the birdcage calls for the literal reading. | 5 / 2 | 7/7 | 7/7 |
| Grammatical use | In 我得跑得再快一点, only the first 得 means “must.” | 6 / 2 | 8/8 | 8/8 |

**A component of a compound noun is an acceptable fit when its stored reading and sense genuinely apply inside the compound.** 报刊 names the newspapers and periodicals sold in a 报刊亭. Sentence + inline showed that card (P(yes) = .988). Paragraph + fields deferred (.883) and timed out on 东 in 房东. Both credited 茶叶 in 茶叶罐 and rejected “sand” in 沙发. The separate unit question still identifies 报刊亭 as the whole noun. The boundary judgment for 与 in 授与 is debatable. 与 can mean “give,” but its offered card describes a standalone literary verb and the sentence uses 授与 as the granting verb. Its provisional sense label remains **None fits**.

### Run the two presentations

From the journal directory, use a new output path per arm. `decision-run.ts` prints the overall and per-category selector counts. `decision-metrics.ts` can reproduce them from completed files, including runs with recorded timeouts. The December 3 tables and checked-in replay preserve the 27 cases and labels used in that matrix. To score its archived raw files or reproduce those exact fixtures, use revision `03aa76bc`.

```sh
keyfile=/path/to/keys.env
out=.local/expanded-decisions
node --env-file="$keyfile" lookup-experiment/decision-run.ts --window sentence --format inline d1-ultra "$out/sentence-inline.jsonl" 1
node --env-file="$keyfile" lookup-experiment/decision-run.ts --window paragraph --format fields d1-ultra "$out/paragraph-fields.jsonl" 1
node lookup-experiment/decision-metrics.ts "$out/sentence-inline.jsonl" "$out/paragraph-fields.jsonl"
```

## 2026-12-03 · How much context does the card decision need?

**Use the tapped sentence with inline `**` markers for the follow-up.** Across all 775 pilot decisions, sentence + inline used **20.7% fewer input tokens** than the paragraph + fields baseline in use at the time (180,683 versus 227,742) and displayed 262 correct cards versus 240. The baseline’s one wrong card gave 会 in 学会 the standalone sense “know how to.” Sentence + inline showed that card and one further wrong card, “year” for 年 in 1920年代, where the passage refers to the decade. Median decision latency was 192 versus 195 ms, and p90 was 300 versus 270 ms. [Pilot decisions by tap](context-pilot.tsv)

**Why inline?** Holding the sentence fixed, inline used 9.7% fewer tokens than fields on 769 pilot calls with usage from both formats, and 4.9% fewer than named on 772 paired calls. It displayed 27 more correct cards than fields and 32 more than named. Its p50/p90 was 192/300 ms, compared with 204/321 ms for fields and 195/286 ms for named. Named had the shortest p90 at this width in the single pass.

**报刊 in 报刊亭 is a reasonable card.** “Newspapers and periodicals” explains what the kiosk sells. All six named and inline arms accepted it, and the three fields arms deferred. The tables and replay use the original provisional label, which counts this as a wrong accept. Crediting the component sense gives sentence + inline 16 correct accepts and zero wrong on the 27-case sense panel, plus four correct and zero wrong on the missing-sense panel. [Inspect the eval decisions](replay/index.html?decisions=context)

**Why keep the sentence?** Clause + inline saved another 5.8% in paired pilot tokens and ran at 184/272 ms, with 261 correct pilot cards and one wrong. But it dropped 皮球落到地上 before 弹 (“rebound”) and the seven votes in favor before 通过 (“approve”). With the correct senses restored to their menus, sentence + inline showed all four and clause + inline showed two. Both deferred on all four missing menus. The extra sentence context earns its tokens on those two lookups. Only one of the 35 sense fixtures gets shorter from paragraph to sentence. On the pilot, sentence shortened 457/775 passages and clause shortened 705/775.

**Repeated focus affects named in practice.** Two of the original 27 occurrences and none of the eight missing-sense fixtures fell back to fields at each width. Across pilot decisions the fallback fired on **375/775 (48.4%)** paragraphs, **192/775 (24.8%)** sentences and **68/775 (8.8%)** clauses. A named-arm score therefore includes many decisions made with the fields prompt.

### What each arm sent

The window starts from the same supplied passage and exact UTF-16 offsets as the live lookup. Sentence splits immediately after a run of Chinese or Western sentence-final punctuation (`。！？.!?…`) and any adjacent closing quotes (`”’」』"'`). Clause also splits on `，；：、,;:`. Each delimiter stays with the text on its left. Whitespace is preserved. If a cut falls strictly inside the focus, clause widens to sentence and sentence widens to paragraph until the whole focus fits. No evaluated focus needed widening. The pilot’s median/p90 window lengths were 65/131 UTF-16 units for paragraph, 27/49 for sentence and 12/22 for clause.

Fields sends verbatim `before`, `focus` and `after` pieces. Named sends the plain passage and the word in question, switching to fields if the literal spelling occurs more than once in that window. Inline brackets the occurrence with `**`. Only the passage instructions change with the effective format. The unit, singleton and menu judgments, choices and .90 cutoff come from the baseline at `7a12a2a6`. The experiment defaults to paragraph + fields for baseline comparisons. The live reader decision uses sentence + inline, and Sol receives the original passage. [Question builder](decision-questions.ts) · [Pinned baseline hashes](decision-questions.test.ts)

### One measured pass per arm

OpenRouter served `liquid/d1-ultra-20261015` for all 7,590 responses. The experiment made 7,605 attempts, including 15 timeouts at the 1,200 ms deadline. Up to three presentations ran concurrently, with one outstanding eval call or two pilot lookups per presentation. The pilot replayed both catalogs on all 1,950 natural and 24 challenge taps. Each arm produced 766 decision calls for the pilot inventory and nine for the seed. The other 3,173 catalog/tap combinations had no candidate. The pilot table pools the 775 attempted decisions. A negative binary answer or **None fits** counts as an abstention at any confidence. “Below .90” counts positive winners below the cutoff as a share of attempts. The latency percentiles use nearest rank over all attempts, including failures. Input tokens are provider-reported totals, with missing usage counted separately.

The pilot scorer uses its frozen per-tap fit judgments. Across the nine arms, 15 additional tap/card pairs displayed a different span from the annotated word and needed a new review. A second Codex agent reviewed each pair with the full passage, displayed card and original subspan precedents. Its review file omitted the presentation and probability. Twelve fit and three were judged misleading. One close call was the singular English gloss for 她 in the plural 她们. Crediting that stem would remove the only pilot error for paragraph + inline and clause + inline. Each supplemental verdict is recorded with its reason. [Pilot scoring](../design/word-catalog-pilot/score.mjs) · [Supplemental subspan judgments](context-subspans.tsv)

**Catalog pilot · 775 decisions per presentation**

| Window/format | Right | Wrong | No/None | Below .90 | Timeout / error | p50 / p90 ms | Input tokens | Named → fields |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| paragraph/fields | 240 | 1 | 75 | 459 (59.2%) | 0 / 0 | 195 / 270 | 227742 | — |
| paragraph/named | 220 | 1 | 91 | 461 (59.5%) | 2 / 0 | 198 / 332 | 220338 (2 missing) | 375 |
| paragraph/inline | 262 | 1 | 72 | 439 (56.6%) | 1 / 0 | 194 / 407 | 208080 (1 missing) | — |
| sentence/fields | 235 | 0 | 68 | 466 (60.1%) | 6 / 0 | 204 / 321 | 198604 (6 missing) | — |
| sentence/named | 230 | 2 | 86 | 454 (58.6%) | 3 / 0 | 195 / 286 | 189298 (3 missing) | 192 |
| sentence/inline | 262 | 2 | 67 | 444 (57.3%) | 0 / 0 | 192 / 300 | 180683 | — |
| clause/fields | 236 | 1 | 71 | 466 (60.1%) | 1 / 0 | 197 / 320 | 189411 (1 missing) | — |
| clause/named | 216 | 1 | 76 | 481 (62.1%) | 1 / 0 | 202 / 297 | 177282 (1 missing) | 68 |
| clause/inline | 261 | 1 | 69 | 443 (57.2%) | 1 / 0 | 184 / 272 | 169949 (1 missing) | — |

**Original panel · 27 sense decisions per presentation, scored against the provisional labels**

| Window/format | Right | Wrong | No/None | Below .90 | Timeout / error | p50 / p90 ms | Input tokens | Named → fields |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| paragraph/fields | 16 | 0 | 7 | 4 (14.8%) | 0 / 0 | 194 / 412 | 6931 | — |
| paragraph/named | 15 | 1 | 8 | 3 (11.1%) | 0 / 0 | 195 / 242 | 6537 | 2 |
| paragraph/inline | 15 | 1 | 7 | 4 (14.8%) | 0 / 0 | 198 / 270 | 6254 | — |
| sentence/fields | 15 | 0 | 7 | 5 (18.5%) | 0 / 0 | 204 / 246 | 6922 | — |
| sentence/named | 16 | 1 | 8 | 2 (7.4%) | 0 / 0 | 199 / 245 | 6528 | 2 |
| sentence/inline | 15 | 1 | 7 | 4 (14.8%) | 0 / 0 | 191 / 283 | 6245 | — |
| clause/fields | 13 | 0 | 7 | 7 (25.9%) | 0 / 0 | 207 / 493 | 6804 | — |
| clause/named | 13 | 1 | 8 | 5 (18.5%) | 0 / 0 | 199 / 757 | 6413 | 2 |
| clause/inline | 14 | 1 | 7 | 5 (18.5%) | 0 / 0 | 182 / 221 | 6127 | — |

**Missing-sense panel · 8 sense decisions per presentation**

| Window/format | Right | Wrong | No/None | Below .90 | Timeout / error | p50 / p90 ms | Input tokens | Named → fields |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| paragraph/fields | 4 | 0 | 4 | 0 (0.0%) | 0 / 0 | 190 / 243 | 1959 | — |
| paragraph/named | 3 | 0 | 4 | 1 (12.5%) | 0 / 0 | 205 / 287 | 1823 | 0 |
| paragraph/inline | 4 | 0 | 4 | 0 (0.0%) | 0 / 0 | 224 / 791 | 1759 | — |
| sentence/fields | 4 | 0 | 4 | 0 (0.0%) | 0 / 0 | 196 / 225 | 1959 | — |
| sentence/named | 3 | 0 | 4 | 1 (12.5%) | 0 / 0 | 177 / 392 | 1823 | 0 |
| sentence/inline | 4 | 0 | 4 | 0 (0.0%) | 0 / 0 | 207 / 794 | 1759 | — |
| clause/fields | 2 | 0 | 3 | 3 (37.5%) | 0 / 0 | 182 / 561 | 1903 | — |
| clause/named | 2 | 0 | 3 | 3 (37.5%) | 0 / 0 | 193 / 227 | 1767 | 0 |
| clause/inline | 2 | 0 | 4 | 2 (25.0%) | 0 / 0 | 198 / 700 | 1703 | — |

<details>
<summary>Standalone unit decisions on both panels</summary>

Right and wrong count accepted lexical units. Each question uses only the passage.

**original · 27 attempts per presentation**

| Window/format | Right | Wrong | No/None | Below .90 | Timeout / error | p50 / p90 ms | Input tokens | Named → fields |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| paragraph/fields | 12 | 0 | 8 | 7 (25.9%) | 0 / 0 | 193 / 359 | 4330 | — |
| paragraph/named | 11 | 0 | 8 | 8 (29.6%) | 0 / 0 | 198 / 772 | 3936 | 2 |
| paragraph/inline | 13 | 0 | 7 | 7 (25.9%) | 0 / 0 | 203 / 731 | 3653 | — |
| sentence/fields | 11 | 0 | 9 | 7 (25.9%) | 0 / 0 | 201 / 756 | 4321 | — |
| sentence/named | 10 | 0 | 9 | 8 (29.6%) | 0 / 0 | 191 / 303 | 3927 | 2 |
| sentence/inline | 14 | 0 | 8 | 5 (18.5%) | 0 / 0 | 203 / 619 | 3644 | — |
| clause/fields | 12 | 0 | 10 | 5 (18.5%) | 0 / 0 | 202 / 689 | 4203 | — |
| clause/named | 11 | 0 | 9 | 7 (25.9%) | 0 / 0 | 196 / 778 | 3812 | 2 |
| clause/inline | 12 | 0 | 7 | 8 (29.6%) | 0 / 0 | 183 / 257 | 3526 | — |

**missing-senses · 8 attempts per presentation**

| Window/format | Right | Wrong | No/None | Below .90 | Timeout / error | p50 / p90 ms | Input tokens | Named → fields |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| paragraph/fields | 2 | 0 | 0 | 6 (75.0%) | 0 / 0 | 195 / 588 | 1298 | — |
| paragraph/named | 2 | 0 | 0 | 6 (75.0%) | 0 / 0 | 193 / 767 | 1162 | 0 |
| paragraph/inline | 2 | 0 | 0 | 6 (75.0%) | 0 / 0 | 200 / 271 | 1098 | — |
| sentence/fields | 2 | 0 | 0 | 6 (75.0%) | 0 / 0 | 199 / 257 | 1298 | — |
| sentence/named | 2 | 0 | 0 | 6 (75.0%) | 0 / 0 | 172 / 674 | 1162 | 0 |
| sentence/inline | 3 | 0 | 0 | 5 (62.5%) | 0 / 0 | 222 / 264 | 1098 | — |
| clause/fields | 0 | 0 | 2 | 6 (75.0%) | 0 / 0 | 192 / 249 | 1242 | — |
| clause/named | 0 | 0 | 0 | 8 (100.0%) | 0 / 0 | 210 / 288 | 1106 | 0 |
| clause/inline | 0 | 0 | 0 | 8 (100.0%) | 0 / 0 | 221 / 681 | 1042 | — |

</details>

### Reproduce the comparison

For the December 3 fixture set, run the commands below from the journal directory at revision `03aa76bc`. Later revisions run the matrix on the panel they contain. Set `keyfile` to a file containing `OPENROUTER_API_KEY` and use a fresh output directory. Both harnesses accept either presentation flag. In the decision eval an explicit presentation selects the live-model protocol and defaults to one paired unit/sense pass. A run without presentation flags uses the historical model-comparison protocol. The pilot supports `--resume` on the same output and configuration. Individual failures are observations. The metrics command checks that each panel is complete.

```sh
keyfile=/path/to/keys.env
out=.local/context-matrix
for window in paragraph sentence clause; do
  for format in fields named inline; do
    dir="$out/$window-$format"
    mkdir -p "$dir"
    for panel in original missing-senses; do
      node --env-file="$keyfile" lookup-experiment/decision-run.ts --panel "$panel" \
        --window "$window" --format "$format" d1-ultra "$dir/$panel.jsonl" 1
    done
    node --env-file="$keyfile" lookup-experiment/catalog-pilot-run.ts "$dir/pilot.jsonl" \
      --window "$window" --format "$format"
    node --env-file="$keyfile" lookup-experiment/catalog-pilot-run.ts "$dir/pilot-extension.jsonl" \
      --extension --window "$window" --format "$format"
  done
done
node lookup-experiment/context-metrics.mjs --evidence "$out/pilot-decisions.tsv" "$out"/*/
node lookup-experiment/export-decisions.ts --context-matrix "$out/context.js" "$out"
```

The metrics command also accepts a single complete arm directory. To inspect the original scorer’s per-cohort, per-inventory judgments, pass `--run "$dir/pilot.jsonl" --extension-run "$dir/pilot-extension.jsonl"` to `node design/word-catalog-pilot/score.mjs`. Open the checked-in replay and choose **Decision context** to inspect the published matrix.

## Original fixed-occurrence sense comparison

The three reference cards in the [sense comparison](replay/index.html?senses) keep the underlined text identical. The instant reminder is an editorial, context-free label for the spelling. Gemini 3.5 Flash Lite selects from precomputed senses, and GPT-6.2 Sol writes a contextual gloss. Choose “Replay measured wait” to compare the recorded response times. A selector abstention has its own card. An eventual fallback to Sol would add a second call to the elapsed time.

The [sample catalog](sense-catalog.sample.json) has 8 headwords, 9 entries by pronunciation and 14 senses. Five headwords take their labels and usage notes from the app's [retained sense-authoring comparison](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/scripts/fixtures/sense-inventory-review.json). The others are authored fixture entries. IDs are local to the sample. A spelling can find several entries across readings, and simplified and traditional spellings can resolve to the same entry. Each sense belongs to one entry and has its own ID, label and optional notes. The journal uses this file as its seed and keeps learned senses in a journal-specific JSON catalog. The [runbook](../RUNBOOK.md#inspect-the-growing-dictionary) explains growth and inspection. For the 48-spelling trial that preceded the raw pilot, see [catalog calibration](../design/word-catalog-pilot/README.md#calibration).

The journal can use the same server-side functions as the experiment. The dictionary returns the exact UTF-16 occurrence when segmentation agrees, even if the raw dictionary gloss is ambiguous. Pass its spelling to the catalog and supply the resulting candidates and the original occurrence to the selector. A deliberate selection can supply its own occurrence. The selector returns an original candidate or null. Empty inventories defer locally. Transport failures propagate separately. This selector powers the historical comparison. The live reader uses the decision policy described above. [Dictionary](../src/reading/reader-dictionary.ts) · [Catalog](../src/reading/reader-catalog.ts) · [Selector](../src/reading/reader-sense.ts)

On 14 fixture passages the selector made 12 expected decisions, comprising nine correct selections and three correct abstentions. It got the literal and financial uses of 泡沫 and both uses of 不堪. When the financial sense was removed it abstained. It chose huán for both occurrences in 还没还 and treated 与 inside 授与 as the standalone grant sense. Sol distinguished those occurrences and explained the compound boundary. For 报刊亭 the instant reminder and selected label both read “newsstand.”

Median complete response was 0.713 s for selection and 1.998 s for a contextual gloss. OpenRouter reported $0.0017812 total for the 14 selection calls. These are single observations per arm and passage with a preloaded inventory. Two probes (垂危 and 有所改善) echo worked examples in the selector prompt. This set measures routing behavior, while the replay leaves the usefulness of each answer to the reader.

The selector adapts the exercise [sense-mapping prompt](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/vocabulary/reflection-prompts/sense-mapping.md) from revision 9db9a896. It retains lexical ownership, contextual evidence, rare uses and missing senses. The source is now a passage occurrence instead of an exercise. Both missing and unresolved uses return null. The caller displays the stored label and pronunciation, so the model returns only a supplied reference or null.

From the journal directory, run each arm with the appropriate provider key and a new output filename, then export the replay.

```sh
node --env-file=/path/to/keys.env lookup-experiment/sense-run.ts selector .local/senses/selector.jsonl
node --env-file=/path/to/keys.env lookup-experiment/sense-run.ts context .local/senses/context.jsonl
node lookup-experiment/export-senses.ts .local/senses lookup-experiment/replay/senses.js
```

## November 23 experiment

The 24 [frozen cases](cases.ts) comprise 12 single-character taps and 12 deliberate selections. Eight excerpts come from the two demo stories. Sixteen additional probes test ordinary words, overlapping compounds, exact idioms, polyphonic characters, incorrect selections and longer constructions. Each model saw the same gesture, occurrence and surrounding text. The cases declared acceptable tap spans and a teaching intention before generation. The router and providers received neither scoring key. The local baseline used the legacy dictionary.

| Method | Taps with an accepted span | Selections preserved | Median completed lookup | Slowest |
| --- | ---: | ---: | ---: | ---: |
| CC-CEDICT, already loaded | 2/12 | 4/12 | 0.017 ms | 0.302 ms |
| Gemini 3.5 Flash Lite via OpenRouter, minimal reasoning | 9/12 | 12/12 | 0.75 s | 1.09 s |
| GPT-6.2 Sol via OpenAI, medium reasoning | 12/12 | 12/12 | 2.41 s | 5.55 s |

The dictionary deferred on its other 18 cases. All six answers gave a relevant reading and gloss. One call per model per case, issued sequentially within each arm with the arms running concurrently. Both models completed all calls. The pilot call to each model on the newsstand is excluded. Timing covers network, generation and validation. Local timing covers both the decision and any lookup after loading the dictionary. These are deliberately challenging examples from one run, with no measured learner traffic, phone latency or cache-hit rates.

## How to route a gesture

**Tap.** Start at the touched character. Segment its contiguous Han run using longest dictionary matches from each end. Use a local answer when both passes agree on the containing span and its entries yield exactly one pronunciation and one usable gloss field. Ignore classifier metadata and defer on references or bound forms. This is a reproducible threshold, with no calibrated probability attached. A gloss field can contain several paraphrases. It correctly offered 报刊亭 and 螺丝刀 instantly, and deferred on 鸭 because the entry has more than one gloss.

When that test defers, send the occurrence in its sentence to the stronger model. Ask for a span the reader could recognize or reuse in this passage. In 深蓝，乍一看像黑的, Justin preferred the reusable 乍一看 over just 乍 after seeing the two possibilities. Both passed the predeclared boundary rubric. Treat this as a teaching preference for future comparisons. A standalone 还 can still be exactly the right size. While waiting, the proposed reader would acknowledge the tap immediately, keep the text still and let the reader move on. A late reply would only appear if that lookup were still open.

**Manual selection.** Keep the selected text and its occurrence. An exact dictionary entry passing the boundary and reading tests can answer a short word such as 车票 or the entire saying 聪明反被聪明误. For a deliberate lookup that defers, ask the model for meaning in context. Show internal groupings when they explain how the sentence works. A selection across 研究 | 生命 calls for explaining the two surrounding words. The learner's highlight and saved quote stay intact. Pressing Save with or without a note records the quote immediately.

## Where answer quality diverged

- On taps, Flash Lite returned 报刊 inside 报刊亭 and 螺丝 inside 螺丝刀. A local-first route would avoid both errors here. With 听着听着 it chose 听, losing the continued action. Sol recovered the construction, although its two identical 听着 chunks added little.
- Flash Lite pronounced 还 as hái on both “return the umbrella” probes, even when it translated the verb correctly. Both models successfully distinguished 生命 from 研究生 for taps on 生. On a selection of 究生 inside 研究生命, Flash Lite supplied the unrelated graduate-student reading. Sol explained exactly where the selection crossed the boundary.
- In 青绿色的铁皮被雨冲得发白, Flash Lite gave fǎ bái and grouped 得 with the preceding verb. Sol gave fābái and explained the result with 得发白. For 把会议推迟到周五, Flash Lite supplied a translation, while Sol also explained what 把 and 到 contribute.
- On the longer listening selection, Sol conveyed the transition clearly. Its second group 也跟着唱了起来 leaves an opportunity to teach 跟着 and 唱了起来 separately. Chunks that reconstruct a quote perfectly can still be pedagogically weak.

The first reader trial should compare instant local answers plus Sol on unresolved deliberate lookups against how long readers are willing to wait. The faster arm established a real latency advantage. Its errors on exactly the ambiguous cases that reach the fallback make it a poor default there on this evidence. The replay retains all answers, including straightforward cases where Flash Lite worked well.

## Reproduce the original reference runs

From the repository root, install dependencies as described in the [journal runbook](../RUNBOOK.md). The historical local run used `LOOKUP_DICTIONARY` to load a full extracted CC-CEDICT v1 file. The snapshot contained 125,413 entries, published November 14, 2026, SHA-256 `3532048c5c434b1be952b327082d71e1957099db8e6d6e531722643f75fd308b`. The recorded excerpts and the [bundled reader sample](reader-dictionary.sample.u8) retain the source license. Tone marks were converted from numbered pinyin. [CC-CEDICT, published by MDBG](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)

```sh
npm run lookup:eval -- local .local/comparison/local.jsonl
node --env-file=/path/to/keys.env lookup-experiment/run.ts fast .local/comparison/fast.jsonl
node --env-file=/path/to/keys.env lookup-experiment/run.ts strong .local/comparison/strong.jsonl
node lookup-experiment/export-replay.ts .local/comparison lookup-experiment/replay/results.js
```

The fast arm uses OPENROUTER_API_KEY and the strong arm uses OPENAI_API_KEY. LOOKUP_FAST_MODEL and LOOKUP_STRONG_MODEL override the defaults. An explicit LOOKUP_FAST_PROVIDER=openai selects the direct OpenAI adapter for a different experiment. Each invocation requires a fresh output filename. Append one case ID to pilot an arm. Raw JSONL includes exact requests, provider responses, errors and elapsed time. Only the shareable fixture answers and timings are exported to the replay.

The lookup prompt adapts the journal's contextual teaching in situations/core.ts, situations/ask.ts and situations/word-intake.ts as of 78c91f1a. It retains judgment about compound boundaries, contextual senses and pragmatic meaning. This one-shot call omits journal history, practice actions and follow-up dialogue. OpenRouter's latency-sorted provider preference is distinct from the client’s completed-response measurement. [Model details](https://openrouter.ai/google/gemini-3.5-flash-lite) · [Provider routing](https://openrouter.ai/docs/features/provider-routing)

## November 30, 2026 · OpenRouter on both stages

Eight model and effort settings each saw the same 24 contextual lookups and 14 selector fixtures, with one call per setting and passage. All 304 calls ran sequentially through OpenRouter with latency-sorted routing, required parameters, the journal’s existing strict JSON schemas and the same stage-specific prompts and output limits. Six contextual replies failed the reader’s validation. All 112 selector calls produced a valid decision. Total reported spend was **$0.226484**.

### Explain in context

Times in both tables are seconds from request to validated response, including network time. Median and slowest use completed answers (including valid selector abstentions). Cost is OpenRouter’s reported USD for **every attempt** in that stage, including rejected answers. A span counts only when the reader can display the answer. The two sets of 12 have separate denominators.

| Model and requested effort | Accepted taps /12 | Exact selections /12 | Completed /24 | Median s | Slowest s | Stage USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Sol medium | 12 | 12 | 24 | 1.105 | 1.769 | 0.039694 |
| Sol low | 11 | 12 | 24 | 1.121 | 1.414 | 0.038644 |
| DeepSeek Flash none | 10 | 11 | 23 | 0.616 | 1.010 | 0.001307 |
| Luna none | 10 | 11 | 23 | 0.864 | 1.235 | 0.001885 |
| Luna low | 11 | 12 | 23 | 1.841 | 2.375 | 0.002929 |
| Haiku low | 12 | 10 | 22 | 1.552 | 3.175 | 0.004571 |
| Hydrogen low | 12 | 12 | 24 | 2.020 | 3.597 | 0.071960 |
| Flash Lite minimal | 11 | 11 | 23 | 0.716 | 0.804 | 0.006315 |
| Nov 23 direct OpenAI Sol medium (reference) | 12 | 12 | 24 | 2.410 | 5.552 | unavailable |

Three rejected selections preserved the raw span but supplied chunks that failed to reconstruct it. These were the long listening selection for DeepSeek and Flash Lite, and 聪明反被聪明误 for Haiku. The table counts exact selections delivered to the reader.

All eight returned 报刊亭 with the newsstand reading. The current prompt includes that boundary as a worked example. The November 23 prompt predated that example, and the saved direct-provider replay contains no usage or cost. Compare providers across dates with those differences in mind.

| Model and effort | 还 on the posted ad / 再还 / second 还 in 还没还 | 发白 reading and displayed result group | Taps in 研究生命 / 研究生 and selection of 究生 |
| --- | --- | --- | --- |
| Sol medium | hái / huán / huán | fābái, broad 被雨冲得发白 | Both words and readings correct. Explains the cut. |
| Sol low | hái / huán / huán | fābái, broad 被雨冲得发白 | Both correct. Explains the cut. |
| DeepSeek Flash none | hái / huán / huán | fābái, broad 被雨冲得发白 | Expands 生命 to 生命的起源. Gets 研究生. Invokes “graduate student” before correctly locating the cut. |
| Luna none | hái / huán / huán | fābái, no chunks | Returns 生命 with only shēng, and 生 for the student. Changes the selection, which the reader rejects. |
| Luna low | hái / huán / huán | fābái, broad 被雨冲得发白 | Gets 生命. Misses the pointed occurrence in the student tap. Explains the cut. |
| Haiku low | hái / huán / **hái** | fābái, broad 被雨冲得发白 | Both spans accepted, but gives yánjiùshēng for yánjiūshēng. Changes the selection. |
| Hydrogen low | hái / huán / huán | fābái, explains the result but splits 冲得 / 发白 | Both correct. Identifies and pronounces both words around the cut. |
| Flash Lite minimal | hái / huán / huán | **fǎ** bái, no chunks | Both taps correct. Calls 究生 part of “graduate student” in the study-of-life sentence. |
| Nov 23 direct Sol medium | hái / huán / huán | fābái, isolates 得发白 and explains it | Both correct. Explains the cut. |

Sol medium’s “As I kept listening…” gives the reader a way back into the passage and underlines the full 听着听着. Sol low sounds similar and explains the repetition, but underlines only the second 听. Both Sol settings explain what 把 and 到周五 contribute to rescheduling the meeting. Their rain glosses are fluent translations. The historical direct answer goes further and tells the reader how 被雨 and 得发白 produce that meaning.

Hydrogen gives a one-word gloss for 螺丝刀, then gives 跟着 and 唱了起来 separate chunks where they help explain the listening passage. On the posted ad it offers “still; also,” leaving the reader to choose. Haiku sometimes addresses the task itself, telling the reader to “return it as is” for 车票. Luna low usually gives compact English, though it turns the first-person listener into “they.” Luna none gives “tīngzhe” as the English gloss for 听着. DeepSeek and Flash Lite both lost the long listening selection to invalid chunks. These examples are starting points for Justin’s blind read of tone.

### Sense selector

The selector receives an exact occurrence and can only choose a supplied sense or abstain. Its cards display the catalog’s wording. Tap boundaries, chunking and free-form tone apply to the contextual stage. These fixtures include the whole newsstand and both occurrences in 还没还. They have no 得发白 or 研究生命 probes. Ten passages call for a sense and four call for abstention.

| Model and requested effort | Correct /14 | Correct abstentions /4 | 报刊亭 | First / second 还 decision | Median s | Slowest s | Stage USD |
| --- | ---: | ---: | --- | --- | ---: | ---: | ---: |
| Sol medium | 13 | 3 | newsstand | hái / huán | 0.922 | 1.438 | 0.013034 |
| Sol low | 13 | 3 | newsstand | hái / huán | 0.884 | 0.983 | 0.013034 |
| DeepSeek Flash none | 11 | 1 | newsstand | hái / huán | 0.288 | 1.384 | 0.000317 |
| Luna none | 8 | 2 | defer | huán / hái | 0.577 | 0.711 | 0.000652 |
| Luna low | 13 | 3 | newsstand | hái / huán | 0.850 | 2.864 | 0.000874 |
| Haiku low | 12 | 3 | newsstand | hái / hái | 0.887 | 1.978 | 0.001267 |
| Hydrogen low | 13 | 3 | newsstand | hái / huán | 1.613 | 2.392 | 0.028272 |
| Flash Lite minimal | 12 | 3 | newsstand | huán / huán | 0.632 | 0.783 | 0.001730 |

Every arm chose “give; grant” for 与 inside 授与, where the catalog should defer. DeepSeek correctly picked all ten expected senses, but also assigned a physical drooping sense to 垂 in 垂危 and a definite reading to an isolated 还. Those false selections matter because the reader would show the wrong label immediately. Luna none both over-selected and deferred on straightforward matches, including 报刊亭.

### Rerun one or all arms

From the journal directory, supply a key file with OPENROUTER_API_KEY and a fresh output directory per arm. Each `arm` command writes `lookup.jsonl` then `selector.jsonl`, including requests, raw responses, timing and validation failures. A per-case failure sets a nonzero exit status and the remaining fixtures still run. Export complete arms together, including any failed cards. The checked-in export carries the fixture answers, model settings, times and reported charges.

```sh
run_dir=.local/lookup-2026-11-30
arm() {
  node --env-file=/path/to/keys.env lookup-experiment/run-arm.ts "$1" "$2" "$run_dir/$3"
}
arm openai/gpt-6.2-sol low sol-low
arm deepseek/deepseek-v4.1-flash-1017 none deepseek-none
arm openai/gpt-6-luna none luna-none
arm openai/gpt-6-luna low luna-low
arm anthropic/claude-haiku-5.5 low haiku-low
arm google/gemini-4-hydrogen low hydrogen-low
arm google/gemini-3.5-flash-lite minimal flash-lite-minimal
arm openai/gpt-6.2-sol medium sol-medium

node lookup-experiment/export-comparison.ts "$run_dir" lookup-experiment/replay/comparison.js \
  sol-low deepseek-none luna-none luna-low haiku-low hydrogen-low flash-lite-minimal sol-medium
```

The model catalog listed structured output for all six slugs. DeepSeek uses the dated Flash 1017 snapshot. **Sol minimal was skipped on both stages** because OpenRouter lists low as Sol’s minimum effort. The table labels are the settings sent to the router. Its usage records report zero reasoning tokens for both “none” arms. [OpenRouter model catalog](https://openrouter.ai/api/v1/models) · [Sol model](https://openrouter.ai/openai/gpt-6.2-sol) · [Reasoning settings](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens)

### What to latency-tune next

- **Selector — Luna low and Sol low.** Both distinguished the two occurrences of 还 and made the same 13/14 decisions. Luna cost about one fifteenth as much as Sol, though its slowest response took 2.86 s. Sol low finished every selector call within 0.99 s. Keep Flash Lite’s 0.63 s median as the speed reference. Drop Luna none and DeepSeek none for their false selections. Haiku missed the return reading, and Hydrogen added wait and cost for the same decisions as Luna low.
- **Explain in context — start with Sol medium.** It delivered all 24 answers with the familiar tone, and its 1.10 s OpenRouter median was effectively tied with Sol low. Reducing effort alone showed no median benefit. **Hydrogen low** is the non-Sol candidate worth a provider-latency trial if its explanations appeal in the blind replay. It matched all boundaries and explained the rain construction, though it took 2.02 s at the median. Drop Flash Lite, DeepSeek none, Luna none and Haiku low for the reading, selection or sense errors above. Luna low had a slower median than Sol and rejected the graduate-student tap. These are single observations per case, so small timing differences and the observed maxima are poor predictors of live latency.

## November 30, 2026 — a fast catalog gate

### What the panel measures

Each trial starts with a proposed span and at least one catalog sense. The unit question sees the exact passage split into before, focus and after. The sense question sees the same occurrence and the candidate pronunciations, stored labels and usage notes. A singleton gets a yes/no fit check. With several candidates the model picks one or “None fits.” Both questions run on every case so a failed unit check cannot conceal a sense error in the comparison. The gate would display a catalog card only when both decisions accept.

The 27 fixtures retain the 14 previous sense judgments. All 27 unit judgments and the 13 additional sense judgments are provisional editorial labels, individually marked for review. There are 18 singleton inventories and nine multiple-choice ones. Six proposed spans have wrong boundaries. Four more are intact but lack a defensible catalog sense, including quoted 还 with unresolved pronunciation. Seventeen lookups could correctly finish on this panel's fast path (63%). The mixture deliberately overrepresents difficult cases. Estimating the catalog hit rate in reader traffic requires a separate sample. [Frozen 27 cases](https://github.com/swimj/chinese-study-app/blob/03aa76bc/spikes/mandarin-journal/lookup-experiment/decision-cases.ts) · [Inspect the labeled passages offline](replay/index.html?decisions)

Eight singleton pairs keep the spelling and candidate fixed across different contexts. For example, 橙汁加伏特加 makes 螺丝刀 a cocktail while its only candidate describes the tool. In 购【车票】据 the proposed span crosses 购车 and 票据. With these fixture inventories, a tap reaches the journal's existing instant catalog route on both traps and their positive controls. Other cases deliberately supply a competing boundary to the gate, including 报刊 in 报刊亭 and 研究生 in 研究生命. They test a boundary *if proposed*. [Tap checks](decision-cases.test.ts)

The questions adapt the lexical ownership, repeated-occurrence, pronunciation and abstention criteria of the selector at revision `83d92f15`. The unit check judges boundaries independently of catalog coverage. The prompts omit the selector’s worked examples of 垂危 and 有所改善, both of which occur in the panel. The three chat baselines answer the same questions with a constrained enum and the existing 256-token budget. Their model IDs, reasoning effort and latency-sorted router settings match the earlier selectors. Their earlier one-call selection metrics appear in the preceding section. [Question text](decision-questions.ts) · [Reference selector](../src/reading/reader-sense.ts)

### Decisions, thresholds, latency and cost

The tables exclude capability probes. Each measured model made five passes in fixture order, with one in-flight request per arm and up to three arms running concurrently. Each question has 135 timed attempts. Accuracy counts correct selections **and** correct rejections. A failed call counts against accuracy and cannot accept. In each threshold column the first number is **precision** (% of accepted positives that are correct) and the second is **coverage** (% of *all* attempts accepted). A positive is “yes” on unit or a particular catalog sense on sense. “All” takes every positive prediction. A dash alone means the model supplies no score, while “— / 0.0” means a scored gate accepted nothing.

Times are nearest-rank p50 / p90 in milliseconds from request start through response parsing or failure. Cost is the sum of reported USD for all 135 attempts on that question. Each repeated call contributes to cost and latency. The five calls to the same question share one editorial judgment.

| Arm | Question | Correct / attempts | All | ≥.80 | ≥.90 | ≥.95 | ≥.99 | p50 / p90 ms | Reported USD |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| jev | unit | 110/135 | 83.3 / 88.9 | 93.9 / 48.9 | 100.0 / 21.5 | 100.0 / 11.1 | — / 0.0 | 123 / 153 | 0.002394 |
| jev | sense | 114/135 | 79.2 / 74.8 | 91.7 / 53.3 | 90.6 / 39.3 | 100.0 / 20.7 | 100.0 / 12.6 | 128 / 153 | 0.003011 |
| d1.2 | unit | 110/135 | 80.8 / 96.3 | 91.7 / 80.0 | 96.5 / 63.0 | 100.0 / 41.5 | 100.0 / 1.5 | 187 / 238 | 0.000433 |
| d1.2 | sense | 105/135 | 72.7 / 81.5 | 83.3 / 71.1 | 87.4 / 64.4 | 96.8 / 45.9 | 100.0 / 11.1 | 186 / 261 | 0.000693 |
| d1-ultra | unit | 122/135 | 100.0 / 68.1 | 100.0 / 58.5 | 100.0 / 45.2 | 100.0 / 25.9 | — / 0.0 | 173 / 290 | 0.000903 + 1 unpriced |
| d1-ultra | sense | 118/135 | 82.7 / 72.6 | 96.4 / 61.5 | 100.0 / 55.6 | 100.0 / 49.6 | 100.0 / 17.8 | 170 / 230 | 0.001456 |
| drex-max | unit | 119/135 | 87.4 / 88.1 | 90.8 / 80.7 | 90.4 / 77.0 | 94.7 / 69.6 | 100.0 / 35.6 | 461 / 1511 | 0.001627 + 1 unpriced |
| drex-max | sense | 114/135 | 79.2 / 74.8 | 80.0 / 74.1 | 88.9 / 66.7 | 94.1 / 63.0 | 93.8 / 59.3 | 468 / 2173 | 0.002405 |
| pplx-decider-v1.2 | unit | 125/135 | 91.3 / 85.2 | 95.0 / 74.1 | 94.4 / 66.7 | 100.0 / 59.3 | 100.0 / 33.3 | 193 / 249 | 0.000538 |
| pplx-decider-v1.2 | sense | 115/135 | 80.0 / 74.1 | 84.2 / 70.4 | 88.9 / 66.7 | 94.1 / 63.0 | 93.3 / 55.6 | 203 / 268 | 0.000794 |
| pplx-decider-v1.3-free | unit | 115/135 | 87.0 / 85.2 | 90.5 / 77.8 | 90.0 / 74.1 | 94.7 / 70.4 | 100.0 / 37.0 | 216 / 272 | 0.000000 |
| pplx-decider-v1.3-free | sense | 110/135 | 76.2 / 77.8 | 84.2 / 70.4 | 84.2 / 70.4 | 88.9 / 66.7 | 93.3 / 55.6 | 215 / 279 | 0.000000 |
| luna-low | unit | 123/135 | 94.3 / 77.8 | — | — | — | — | 852 / 2031 | 0.005360 |
| luna-low | sense | 120/135 | 85.4 / 71.1 | — | — | — | — | 1258 / 2078 | 0.007685 |
| sol-low | unit | 130/135 | 100.0 / 74.1 | — | — | — | — | 1380 / 1644 | 0.069570 |
| sol-low | sense | 130/135 | 94.4 / 66.7 | — | — | — | — | 1339 / 1562 | 0.093990 |
| flash-lite-minimal | unit | 110/135 | 85.7 / 83.0 | — | — | — | — | 914 / 1099 | 0.010553 |
| flash-lite-minimal | sense | 105/135 | 72.7 / 81.5 | — | — | — | — | 922 / 1143 | 0.014282 |

OpenRouter reported **$0.215694** across 2,428 priced calls. The two unpriced calls were a d1-ultra HTTP 429 and a DReX-Max transport failure after 30.0 s. Luna reached its 256-token limit on one saying sense check and returned no valid choice. All three failures remain in the accuracy, coverage and latency denominators.

### Which lookups would actually finish?

Pair the two decisions for the same case and repeat. A card can appear only if the unit prediction is yes, a particular catalog sense wins and **both** scores meet the cutoff. For each native model the table shows the highest coverage among the four tested cutoffs with zero observed wrong cards. The chat rows use each model’s sole operating point. Times sum the two measured calls for accepted lookups. They exclude a contextual explanation. Bundling both questions into one native request would need a separate measurement.

| Arm | Cutoff on both | Correct / displayed | Coverage of 135 lookups | Accepted p50 / p90 ms |
| --- | ---: | ---: | ---: | ---: |
| jev | 0.8 | 44/44 | 32.6% | 247 / 314 |
| d1.2 | 0.95 | 38/38 | 28.1% | 376 / 435 |
| d1-ultra | 0.8 | 61/61 | 45.2% | 339 / 544 |
| drex-max | 0.99 | 38/38 | 28.1% | 1125 / 20152 |
| pplx-decider-v1.2 | 0.9 | 65/65 | 48.1% | 400 / 515 |
| pplx-decider-v1.3-free | 0.99 | 40/40 | 29.6% | 438 / 517 |
| luna-low | unscored | 78/83 | 61.5% | 2285 / 3407 |
| sol-low | unscored | 80/80 | 59.3% | 2731 / 3169 |
| flash-lite-minimal | unscored | 75/95 | 70.4% | 1814 / 2159 |

### Mandarin judgments and confidence

The published judge study used an English leaderboard to select part of its panel and evaluated judgments about model responses. These journal cases ask about Chinese word boundaries, polyphony and sense ownership. Several models recognized a familiar definition inside a longer word and gave it a high score despite the broken boundary. [Study methodology](https://arxiv.org/html/2611.00505v1)

| Arm | Singleton fit check correct / 90 | Menu including none correct / 45 | A recurring error |
| --- | ---: | ---: | --- |
| Jev | 81 | 33 | Read the first 还 in 还没还 as “return” on five of five passes. |
| d1.2 | 75 | 30 | Accepted the graduate-student sense across 研究｜生命 five times. |
| d1-ultra | 82 | 36 | Rejected valid 不堪 and 垂 units, while its sense check sometimes accepted 车票 across 购车｜票据. |
| DReX-Max | 79 | 35 | Chose the standalone “grant” sense for 与 inside 授与 five times at ≥.99. |
| Perplexity v1.2 | 80 | 35 | Both checks accepted 报刊 inside 报刊亭 at .80. Raising the cutoff to .90 deferred all five. |
| Perplexity v1.3 free | 80 | 30 | At .95 it still passed 与 inside 授与, with .970 on unit and .994 on sense. |
| Luna low | 82 | 38 | Selected the “grant” sense for 与 and the publications sense inside 报刊亭 five times each. |
| Sol low | 85 | 45 | Got every menu right. The singleton publications label passed inside 报刊亭 on all five sense checks. Its unit check caught each one. |
| Flash Lite minimal | 70 | 35 | Accepted 研究生 across 研究｜生命 on all five unit checks and read the first 还 in 还没还 as “return” on all five sense checks. |

**The probabilities show material calibration errors on this Mandarin panel.** Looking at all scored predictions, including rejections, d1.2 gave sense predictions in the [.90, .95) band a mean probability of .932 and got 16/25 correct (64%). Perplexity v1.2 averaged .942 in the same band and got 5/10 correct. DReX-Max averaged .998 in its ≥.99 sense band and got 90/95 correct. The five DReX misses were repeats of 授与. For d1-ultra all 98 sense predictions at ≥.90 were correct, and its 24 predictions below .80 averaged .636 with 10 correct. These small bands show where a threshold helped on these fixtures. Chinese-wide calibration and traffic coverage need fresh passages. The metrics command prints mean probability, observed accuracy and counts for every model and band.

### Routes and reproduction

| Arm | OpenRouter model | Interface |
| --- | --- | --- |
| jev | `typesafe/jev-1.14` | Decisions |
| d1.2 | `liquid/d1.2` | Decisions |
| d1-ultra | `liquid/d1-ultra` | Decisions |
| drex-max | `nace-ai/drex-max` | Decisions |
| pplx-decider-v1.2 | `perplexity/pplx-decider-v1.2` | Decisions |
| pplx-decider-v1.3-free | `perplexity/pplx-decider-v1.3:free` | Decisions |
| luna-low | `openai/gpt-6-luna` | Chat, low |
| sol-low | `openai/gpt-6.2-sol` | Chat, low |
| flash-lite-minimal | `google/gemini-3.5-flash-lite` | Chat, minimal |

OpenRouter returned HTTP 404 (“No endpoints found”) for `liquid/d1`, `inception/mercury-decide` and `inception/mercury-decide:free`. The d1.2 row is a separately identified successor. Perplexity v1.2 matches the version in the published judge comparison. The additional v1.3 panel measures the available free route. Its runner spaces request starts by at least 3.05 seconds to accommodate OpenRouter’s 20 requests per minute. The interval between requests is excluded from latency. [Free route limits](https://openrouter.ai/docs/api_reference/limits) · [Decisions model catalog](https://openrouter.ai/api/v1/models?output_modalities=decisions) · [Judge comparison and model versions](https://arxiv.org/html/2611.00505v1)

Native calls post a state object and one typed question to `/api/alpha/decisions`. The `noul` result gives P(yes), with P(no) its complement. A `choice` result supplies the option probabilities. Thresholds use the selected option's probability. The separate provider confidence statistic, when available, stays in the raw trace. The routed chat endpoints advertised no logprobs for these three models, so each has one operating point. [Decisions API](https://openrouter.ai/docs/guides/features/decisions) · [Luna endpoints](https://openrouter.ai/api/v1/models/openai/gpt-6-luna/endpoints) · [Sol endpoints](https://openrouter.ai/api/v1/models/openai/gpt-6.2-sol/endpoints) · [Flash Lite endpoints](https://openrouter.ai/api/v1/models/google/gemini-3.5-flash-lite/endpoints)

To reproduce these 27-case model comparisons, use the journal directory in a checkout of `03aa76bc`. Supply a key file containing `OPENROUTER_API_KEY` and a new output filename per arm. The default is five complete passes through the panel. An individual failed request stays in its trial slot and produces a nonzero exit status. A rejected configuration stops the arm. Pass only complete panels to the export and metrics commands. The export checks the fixture questions, choices, gold labels and repeat grid, and copies shareable fields into a local classic script.

```sh
node --env-file=/path/to/keys.env lookup-experiment/decision-run.ts jev .local/decisions/jev.jsonl
# Use any arm in the table in place of jev. The optional final argument sets the repeat count.
node lookup-experiment/export-decisions.ts lookup-experiment/replay/decisions.js .local/decisions/*.jsonl
node lookup-experiment/decision-metrics.ts .local/decisions/*.jsonl
```

Each JSONL row includes the exact request body and response, model, start time, measured duration, usage, charges when reported, fixture identity, question, repeat and scoring key. Keep raw files under the journal's ignored `.local/` directory. To review without keys or a server, open `replay/index.html`, choose **Decision eval**, then select the question, cutoff, passage and model. Open a repeat's **Option probabilities** to inspect its distribution.

### Results for the two-call design

With a ≥0.90 cutoff on both checks, `perplexity/pplx-decider-v1.2` would have displayed the right card on 65/135 paired lookups (**48.1%**) with no observed wrong cards. The same 13 of 27 fixtures passed on every repeat, including nine singleton inventories and four menus. That recovers 13 of the 17 eligible occurrences. The two calls took **400 ms p50 and 515 ms p90** on accepted lookups. Issuing both questions on every fixture cost about **$0.010 per 1,000 lookup pairs** at the observed charges.

At .80, v1.2 covered 59.3% but displayed the wrong card on five of 80 accepts, all 报刊 inside 报刊亭. At .95 it lost one more eligible fixture. Jev offered the shortest median at its clean point (247 ms, 32.6% coverage). D1-ultra at .80 was close to v1.2 (339 ms, 45.2% coverage). Sol low got 80/80 displayed cards right at 59.3% coverage and a 2.73 s median.

The shared cutoff worked partly because the two checks made different mistakes. On the first 还 in 还没还, v1.2 chose “return” at .941. Its .739 unit score would have sent that occurrence to the fallback even though the span itself was valid. The 27 occurrences were used to select the operating point. A held-out Mandarin panel with new compounds, repeated spellings and missing singleton senses would test whether the observed precision carries over to the reader.

## 2026-11-30 · When the right sense is missing from a menu

Can the selector alone recognize an incomplete catalog menu? On the original 27 lookups, a single call to d1-ultra at ≥.90 displayed 75 correct cards, displayed zero wrong cards and correctly deferred 50 times. That is 125/135 intended routes (92.6%) across five passes. The multi-sense menus in that run covered broken boundaries and an unresolved reading. Four new passages test a different reason to defer.

Each highlighted span is an intact word with a clear meaning. In the **missing** version we offer two or three genuine senses of the word plus “None fits.” In the **restored** version we insert the appropriate sense and keep the sentence and other definitions identical. All eight labels are new editorial judgments for review. The distractors for 还 come from the frozen catalog. The other menus were written for this experiment.

| Passage | Meaning withheld, then restored | Choices still available when withheld |
| --- | --- | --- |
| 新尺子比旧尺子**还**短两厘米。 | even, intensifying a comparison | return an object, still continuing, also |
| 理事会以七票赞成、两票反对**通过**了这份提案。 | adopt a proposal by vote | traverse a place, by means of a channel |
| 他怕被责怪，临时**编**了个借口，说末班车提前走了。 | fabricate an excuse | compile or edit existing material, weave strands |
| 皮球落到地上，又**弹**了起来。 | bounce back up | play an instrument, a bullet or projectile |

Each model saw each menu five times. The single-call policy shows a card when a named sense wins and meets .90, the cutoff carried forward from the original panel. Chat baselines use their returned choice directly. An intended route is either a deferral on a missing menu or the correct card on a restored menu. A request error counts in the denominator and earns no credit. “Explicit none” counts raw selections before applying a cutoff. The separate unit question sees identical inputs across each pair.

| Selector | Explicit none on missing /20 | Wrong cards shown on missing /20 | Right cards shown on restored /20 | Intended routes /40 | Selector p50 / p90 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| d1-ultra | 20 | 0 | 20 | 40 | 194 / 230 |
| d1.2 | 15 | 0 | 15 | 35 | 174 / 243 |
| Jev | 15 | 0 | 15 | 35 | 138 / 165 |
| DReX-Max | 15 | 0 | 19 | 39 | 398 / 682 |
| Perplexity v1.2 | 15 | 0 | 15 | 35 | 203 / 365 |
| Perplexity v1.3 free | 15 | 0 | 15 | 35 | 211 / 222 |
| Luna low | 19 | 0 | 20 | 39 | 886 / 1906 |
| Sol low | 20 | 0 | 20 | 40 | 1453 / 1772 |
| Flash Lite minimal | 15 | 5 | 20 | 35 | 887 / 1680 |

**The disagreement was about 还.** All completed selectors rejected the incomplete menus for 通过, 编 and 弹. In the ruler comparison the catalog's “still” means continuation over time. Here 还 intensifies the difference in length. D1-ultra explicitly chose “None fits” in all five incomplete comparisons (.561–.745), then chose “even” in all five restored comparisons (.923–.975). The cutoff applies only when showing a card, so every “None fits” defers. Flash Lite picked “still” all five times and exposed no score to filter on. DReX also picked “still” (.883) and moved to “even” (.987) on restoration. Jev, d1.2 and both Perplexity arms kept both choices below .90, withholding five good cards along with the five bad ones. Luna had one failed call on the incomplete 还 menu. DReX had one HTTP 521 on the restored 弹 menu.

**For the single-call fast path, pilot d1-ultra at ≥.90.** Use the binary fit question for a singleton and the selector with “None fits” for a menu. It served 75/135 lookups (55.6%) on the original fixtures and 20/40 on this deliberately half-missing panel, all with the correct card. Its selector took 194 ms p50 and 230 ms p90 on the new panel. Adding a .90 unit requirement here kept only the five restored 通过 cards and withheld 15 correct cards for 还, 编 and 弹, with zero wrong cards prevented. Four distinct passages establish that the selector can handle a missing sense and recover when it is supplied. They cannot establish a reader traffic rate or Mandarin-wide calibration.

<details>
<summary>Both questions at every measured cutoff, with latency and total reported cost</summary>

Each threshold cell gives precision / coverage in percent. A missing price is identified separately. Latency is across all 40 attempts for that model and question. Chat rows have a single unscored operating point.

| Arm | Question | Raw accuracy | No cutoff | .80 | .90 | .95 | .99 | p50 / p90 ms | Total USD |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| d1-ultra | unit | 39/40 | 100.0 / 97.5 | 100.0 / 52.5 | 100.0 / 25.0 | 100.0 / 7.5 | — / 0.0 | 180 / 225 | 0.000273 |
| d1-ultra | sense | 40/40 | 100.0 / 50.0 | 100.0 / 50.0 | 100.0 / 50.0 | 100.0 / 37.5 | 100.0 / 12.5 | 194 / 230 | 0.000411 |
| d1.2 | unit | 38/40 | 100.0 / 95.0 | 100.0 / 67.5 | 100.0 / 50.0 | 100.0 / 50.0 | — / 0.0 | 187 / 238 | 0.000130 |
| d1.2 | sense | 35/40 | 80.0 / 62.5 | 100.0 / 42.5 | 100.0 / 37.5 | 100.0 / 37.5 | — / 0.0 | 174 / 243 | 0.000196 |
| drex-max | unit | 40/40 | 100.0 / 100.0 | 100.0 / 100.0 | 100.0 / 75.0 | 100.0 / 75.0 | 100.0 / 25.0 | 377 / 616 | 0.000491 |
| drex-max | sense | 34/40 | 79.2 / 60.0 | 79.2 / 60.0 | 100.0 / 47.5 | 100.0 / 47.5 | 100.0 / 35.0 | 398 / 682 | 0.000679 + 1 unpriced |
| flash-lite-minimal | unit | 40/40 | 100.0 / 100.0 | — | — | — | — | 864 / 1024 | 0.003238 |
| flash-lite-minimal | sense | 35/40 | 80.0 / 62.5 | — | — | — | — | 887 / 1680 | 0.004135 |
| jev | unit | 40/40 | 100.0 / 100.0 | — / 0.0 | — / 0.0 | — / 0.0 | — / 0.0 | 139 / 163 | 0.000711 |
| jev | sense | 35/40 | 80.0 / 62.5 | 100.0 / 37.5 | 100.0 / 37.5 | 100.0 / 35.0 | 100.0 / 2.5 | 138 / 165 | 0.000897 |
| luna-low | unit | 28/40 | 100.0 / 70.0 | — | — | — | — | 697 / 1592 | 0.001193 |
| luna-low | sense | 39/40 | 100.0 / 50.0 | — | — | — | — | 886 / 1906 | 0.002205 |
| pplx-decider-v1.2 | unit | 40/40 | 100.0 / 100.0 | 100.0 / 100.0 | 100.0 / 100.0 | 100.0 / 100.0 | 100.0 / 25.0 | 206 / 484 | 0.000161 |
| pplx-decider-v1.2 | sense | 35/40 | 80.0 / 62.5 | 100.0 / 37.5 | 100.0 / 37.5 | 100.0 / 37.5 | 100.0 / 37.5 | 203 / 365 | 0.000230 |
| pplx-decider-v1.3-free | unit | 40/40 | 100.0 / 100.0 | 100.0 / 100.0 | 100.0 / 100.0 | 100.0 / 100.0 | 100.0 / 25.0 | 213 / 232 | 0.000000 |
| pplx-decider-v1.3-free | sense | 35/40 | 80.0 / 62.5 | 100.0 / 50.0 | 100.0 / 37.5 | 100.0 / 37.5 | 100.0 / 37.5 | 211 / 222 | 0.000000 |
| sol-low | unit | 40/40 | 100.0 / 100.0 | — | — | — | — | 1519 / 1910 | 0.020640 |
| sol-low | sense | 40/40 | 100.0 / 50.0 | — | — | — | — | 1453 / 1772 | 0.026890 |

</details>

Open the offline replay and choose **Missing-sense menus** to inspect the eight menus and the per-option probabilities on each repeat. From the journal directory, these commands run an arm, export all completed arms, and reproduce the route counts. Use a fresh JSONL destination per run.

```sh
node --env-file=/path/to/keys.env lookup-experiment/decision-run.ts --panel missing-senses d1-ultra .local/missing-senses/d1-ultra.jsonl
node lookup-experiment/export-decisions.ts --panel missing-senses lookup-experiment/replay/missing-senses.js .local/missing-senses/*.jsonl
node lookup-experiment/decision-metrics.ts --panel missing-senses .local/missing-senses/*.jsonl
```
