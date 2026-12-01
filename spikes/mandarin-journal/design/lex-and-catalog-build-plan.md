# Build the Mandarin Journal lex set and word catalog

**For owner review.** Recommend a ceiling of **30,000 distinct spellings** and **ten concurrent local workers** plus one coordinator. Compare 20k, 30k and 40k lex sets before generating the catalog. At 30k, budget **1–2 hours for headword banding** and **5–8 hours for parallel catalog authoring**, including shard spot checks. With tooling, cut comparison, compilation and passage evaluation, the provisional first-build budget is **20–33 elapsed hours**. Even a spelling with no catalog entry can give contextual lookup the right span. [Budget](#wall-clock-and-effort-budget) · [Owner decisions](#questions-for-the-product-owner)

The raw 128-spelling pilot found two invalid cards in 237 natural catalog acceptances (0.84%, including one borderline) and zero wrong readings. 回 in 狗【回】答说 and 会 in 我学【会】写数字 each had a defensible standalone card. Missing compounds caused both errors. Sol routing fell from 99.95% to 87.79%, with 1,208 of 1,712 fallbacks due to no candidate. Use headword banding for the lex set and raw generation with spot checks for the catalog. The million-character annotation plan and full catalog cross-check are superseded. [128-spelling pilot](word-catalog-pilot/README.md) · [48-spelling calibration](word-catalog-generation.md) · [Boundary pilot](segmentation-lexicon.md#what-the-pilot-produced)

## Run order and ownership

1. **Lex set.** Classify the fixed headwords, compare the three cuts and freeze one lex release.
2. **Catalog.** One coordinator run dispatches all selected shards in band order and delivers the reconciled catalog and identity decisions.
3. **Indexed base.** Compile the accepted sources and ID map into a versioned release.
4. **Offline experiment.** Measure that release on the pilot and new passages. Deliver the decision report.

Each phase is one local agent run. The coordinator keeps a queue. As soon as a worker finishes, it takes another shard or a peer sample. Workers can finish in any order. The lex cut must be fixed before catalog generation, and the indexed base must exist before measurement. Workers author and judge the linguistic content directly. Scripts parse, validate, score and compile. The existing model endpoint is used only to measure decisions in phase 4.

### Shared shard protocol

- Freeze input, policy and prompt bytes. Sort unique exact forms by SHA-256 of UTF-8 `phase/band/form` (band `all` for lex), then by binary UTF-8 form. Slice into consecutive groups of 256 for lex or 32 for catalog. Check in each shard’s ordered keys and input digest. A regeneration can address one frozen shard.
- Each worker writes UTF-8/LF JSONL, one row per key including holds, in a private attempt directory. Its sidecar records phase/band/shard/attempt, input and output SHA-256, schema, guideline and prompt versions/hashes, agent, model and snapshot when known, UTC date and reviewer dispositions. Each row inherits its shard’s provenance. Keep accepted attempts and rejected attempt digests/reasons.
- A shard is **done** when its keys, schema, sample and digest pass and the coordinator atomically records its accepted attempt. Resume by verifying completed entries and redispatching only missing, invalidated or rejected shards. A failed shard gets a fresh attempt and sample, including the original failure. A recurring material error stops the band for a rubric decision. Guideline changes invalidate affected shards.
- Merge the sole accepted attempt for each manifest key. Fail on missing, extra or duplicate owners. Record adjudicated conflicts by key, evidence and disposition. Hold unresolved new claims. Use fixed field order, binary form then permanent ID for canonical text, and separate audit sidecars. Reversing worker arrival order must reproduce identical outputs.

## 1. Build and test the lex set

**Input.** Use the [pinned November 14 CC-CEDICT snapshot](../lookup-experiment/README.md#reproduce-the-original-reference-runs). Project only its two headword fields. Deduplicate exact spellings across both columns and preserve form pairs and source row references. 回答 counts once, 学会 and 學會 count twice. The 125,413 entries yield **196,725 eligible distinct spellings, or 769 shards of up to 256**, after the filter below. Record URL, UTC date, credits, license and file SHA-256. If the snapshot changes, recount before dispatch.

**Worker brief.** Use a low-reasoning local worker (timed here with `gpt-6.2-sol` on low). Give it numbered headwords only. For each existing spelling, judge its rough usefulness as a single reader lookup in conversation, instructions, narrative and general reporting. Return the input ID, band, high/normal/low priority within an eligible band, and a short reason code. Workers may group IDs with the same verdict. A script validates coverage and expands these decisions to canonical `{form, band, priority, reasonCode}` rows. A pre-existing word list already supplies the candidates. Passage segmentation is a downstream test.

| Band | Inclusion test |
| --- | --- |
| A · everyday | Basic function words, independent characters, common objects, verbs and conventional resultatives. A reader should find 回答, 学会/學會, 看见/看見 and 找到 in ordinary sentences. |
| B · general reading | Familiar words across topics, such as 报刊亭/報刊亭, routine institutional terms and conventional expressions a learner will meet in prose. |
| C · wider reading | Established words common in a particular genre or subject, regional everyday vocabulary, recognizable idioms and recurring proper names. |
| D · specialist | Confidently lexical, lower-use technical, literary or historical terms and established names with narrower audiences. Take these only as far as the approved cut reaches. |
| X · possibly irrelevant | Doubtful boundaries, opaque or one-off names, obscure variants of uncertain use, fragments borrowing a host's meaning, and productive strings that happen to occur together. Keep the reason and exclude X from every cut. |

Apply the pilot’s 1–8 Han code-point limit and numeral filter, including the 万一/萬一 exception. Retain singletons and log mechanical exclusions. Test doubtful compounds by substituting an object or inserting a particle. A replaceable object (买 / 菜), an attached particle (换 / 好 / 了) or a whole headline can create a misleading longest match. Never invent a spelling or expand a productive pattern to fill a band. [Boundary guidelines](segmentation-lexicon.md#boundary-guidelines--journal-seg-v1) · [Exact filter](segmentation-pilot/recount.mjs)

**Additions and cuts.** Submit a missing form separately with two independent attested uses, source/rights/offsets and a reason both edges hold. A second local reader vets the evidence, filter and band. Deduplicate accepted proposals, retain all sources and resolve disputed eligibility before merging. Future usage can supply new proposals. Keep both pilots’ test passages out of intake. Rank A→D, high→low, then by SHA-256 of the exact spelling and binary spelling. Take nested 20k, 30k and 40k prefixes. Record counts by band/script, partial-band cutoffs and any shortfall. Never promote X to reach a quota.

**Sample gate.** A different worker checks six hash-sampled forms and two risk cases per shard (long forms, compounds or X). Inspect 24 more per merged band, including X, both scripts and each cutoff. Fix the sample seed in the manifest before review. An invented/overlong inclusion or everyday compound in X rejects its shard. For an ordinary B/C disagreement, keep the assigned worker’s grade. Accept uneven band sizes. Reread a shard if its sample shows systematic exclusion of common words or overlong matches. Retain the complete classification and sample dispositions so another cut needs no new authoring.

**Boundary test.** Freeze the lists before scoring. Reconstruct the 76 raw records from the gold units and reproduce the original recount (six batches, 3,121 Han characters). Tap every Han code point through the reader’s bidirectional longest match using UTF-16 offsets. Compare bundled sample + seed against each cut in isolation (cut membership and maximum code-point length, empty dictionary card map). Compare both span edges to gold. Tabulate exact, wrong, competing and unknown, by source and script. Separate overlong joins, fragments and shifted spans. Report exact/all and wrong/resolved. Keep excluded gold forms in the test. [Raw text](segmentation-pilot/raw.tsv) · [Gold](segmentation-pilot/segmented.txt) · [Credits](segmentation-pilot/batches.json) · [Matcher](../reader-dictionary.ts)

Require both characters to return 回答 and 学会 in the failure sentences, plus 看见 in 我看见一只鸟, 找到 in 她终于找到钥匙 and 聽懂 in 我聽懂了. Test against overlong joins in 买 / 菜, 看 / 不 / 清 and 换 / 好 / 了. Inspect every newly wrong span. A passing cut improves exact/all over baseline, passes the controls, and gets ≥97% of newly or differently resolved taps exactly right (denominator excludes unchanged spans and abstentions). Start with the smallest passing cut under the approved ceiling. Move to a larger passing cut only for ≥1 additional percentage point exact/all without increasing wrong/resolved. Skip failed intermediate cuts. If none passes, return the failures before generating a catalog. Phase 4 provides the fresh generalization check.

## 2. Generate the catalog in band order

**Input.** Queue shards of 32 exact spellings within each selected band (two groups of 16). Dispatch A before B, then C and D as needed. Once the last A shard is assigned, a free worker can start B while others finish A. Apply the [calibrated brief](word-catalog-calibration/generate-v1.md) in the input’s actual script. Freeze drafts generated from bare forms before showing workers earlier cards for identity matching. [Calibration examples](word-catalog-calibration/generation.jsonl) · [Raw pilot and abstentions](word-catalog-pilot/generation.jsonl)

**Output.** Emit `{key, form, entries[], held[]}`. Each reading has a temporary reference, eligible forms and lowercase NFC citation pinyin. Each sense has a temporary reference, short English label, optional contrast note/form subset and an original example bracketing the target in 【】. Split when one label would teach the wrong meaning in a contrasting passage. Preserve lexical neutral tones and underlying citation tones. Hold uncertain material with a reason. A held spelling stays in the lex set.

**Acceptance.** Validate every key, reference, pinyin normalization, form subset and marked span. Publish cards only on spellings in the cut. Use both overlapping aliases and source form pairs to find matches across all selected shards and bands, even when two workers emit 学会 and 學會 separately. After drafts arrive, the coordinator groups linked claims across the cut and assigns one worker per group. Unrelated groups reconcile in parallel. The coordinator allocates permanent IDs in a single deterministic merge. Match by reading and meaning with sense-specific spelling restrictions (e.g. 后/後). Confirmed equivalents share one registry owner. Preserve distinct homographs and hold ambiguous overlaps. A peer checks two spellings per shard (one random, one risk) and 16 more per band across scripts and holds. A wrong reading, meaning, lexical owner or alias rejects its shard. Deliver accepted entries, holds, sample decisions and registry transitions. Missing peripheral uses can enter through growth.

### Identity when a batch is regenerated

- Seed the registry with the archived nine reading IDs and 14 sense IDs for eight headwords. Keep literal IDs such as `return` for equivalent huán cards. For new readings and senses use opaque IDs, e.g. `jw-000152`, `js-000376`. After alias resolution the coordinator allocates once from persistent high-water marks in binary primary-form, reading and approved local-reference order. Commit allocations with the accepted batch. Never recycle IDs. [Seed](../lookup-experiment/sense-catalog.sample.json)
- Match frozen drafts to old cards by parent reading, eligible forms, meaning and contrastive examples. Reordering or rewording the same sense keeps its ID. Increment its revision for changed content. A different reading or meaning gets a fresh ID. The coordinator adjudicates ambiguous matches and non-equivalences. Retain an unresolved previous version pending review unless it is known wrong, in which case retire it. Each omitted old sense needs an explicit retain/retire decision. Carry unaffected batches forward by digest.
- Represent each transition for a word or sense with `{fromRelease,toRelease,entity,op,old:[{id,rev}],new:[{id,rev}],reason,evidenceRef}`. **Keep** is 1→1 with the same ID. **Replace**, **split** and **merge** are respectively 1→1, 1→many and many→1 with fresh successor IDs. **Retire** is 1→0 and **add** is 0→1. For a split, record e.g. `js-000376@2 → [js-010201@1, js-010202@1]` as one group. Unchanged-batch references expand into keeps. Account exactly once for every old and new ID/version on its respective side.
- An overlay can resolve a receipt or past option→sense selection against its base digest, IDs, revisions and frozen menu. A keep identifies the same sense across wording changes. On a split, merge, replacement or retirement, evidence stays with its original target. No successor inherits a receipt automatically. Preserve old parent readings for local extensions and archive consecutive maps and bundles so journals can traverse skipped releases.

## 3. Compile the indexed base

**Brief.** Compile the cut, accepted bands and registry against the previous release. The coordinator builds both SQLite files in a temporary directory using pinned SQLite version, schema, page size and insertion order. Three subagents verify membership, exact form→ordered cards and identity transitions respectively. The coordinator alone assembles the bundle.

**Accept** after two clean builds with reversed shard arrival order have identical digests. Require read-only reopen, integrity and foreign-key checks, row counts and indexed queries matching every source form/menu. Exercise a wording edit with reordered senses, seed IDs, restricted aliases, an empty menu, split, merge, retirement and an unaffected batch. Resolve fixture receipts and option lists against the old digest and verify retired IDs leave active menus. Deliver binaries, maps, source digests, measured sizes and verification results.

## 4. Re-measure on passages offline

**Inputs.** Reproduce the frozen pilot with its [offline scorer](word-catalog-pilot/score.mjs). Retain the 1,950 natural taps and 24 challenge selections. Add 600 natural taps from new credited passages (384 narrative, 216 informational, at least 200 traditional-script taps). Follow the pilot’s hash-based occurrence sampling, exclude overlapping passages, and record source revisions, licenses and offsets. Local annotators freeze new gold spans, acceptable readings/meanings and intrinsic must-defer cases before seeing menus or decisions. Report the three cohorts separately. [Sampling](word-catalog-pilot/sources.md) · [Extension gold](word-catalog-pilot/extension/gold.jsonl)

**Arms.** Adapt the [experiment harness](../lookup-experiment/catalog-pilot-run.ts) to compare **raw 128 + bundled sample** against **selected lex + compiled catalog** on identical taps. Candidate membership comes only from the lex index. An exact span can have zero cards. Keep the reader’s explicit-selection behavior, menu order, decision prompt, 0.90 threshold and 1.2-second timeout. The seed trace is the historical baseline. Sol, journal data and growth stay offline. Log input/release/policy digests, span and local reason, ordered IDs/revisions, options, probabilities, route, errors and served model per tap and arm. [Reader route](../reader-lookup-service.ts) · [Decision policy](../reader-decision.ts)

**Capture and replay.** The scorer runs offline. The harness may call the real selector for measurement only. Reuse a recorded decision only for an identical full request (passage and span, prompt, ordered option text/notes, model and policy) with verified option→card mapping. Capture changed and new requests, then score frozen traces without network access. The upper bound is **5,148 selector calls** (two arms × 2,574 inputs). Pair fresh controls on the same served model if it has changed. Mark unavailable decisions unmeasured. Replaying a different menu’s probabilities would invalidate the comparison.

**Score.** Sort tap IDs within cohort and shard by 100. With decision outcomes hidden, local adjudicators mark all fitting cards on the offered and gold spans by tap, span and sense version. Review defensible alternate spans explicitly. The coordinator joins judgments and traces by tap and arm. Report paired counts, denominators, rates and natural-sample 95% intervals clustered by passage.

| Measure | Denominator and interpretation |
| --- | --- |
| Invalid accepted cards | Wrong / all accepted catalog cards, with counts for boundary, reading, sense/gloss and wrong selection of an otherwise valid card. List each invalid tap and borderline verdict. Count the control's dictionary cards separately. |
| Would route to Sol | All natural taps. Partition into no candidate, singleton No, menu None fits, positive winner below 0.90, and decision failure/timeout. Split no candidate by missing/competing span versus resolved form with no eligible sense. On a complete run these counts plus acceptances equal all taps. |
| Right sense deferred at 0.90 | Deferred with a fitting card **offered** / all taps with a fitting card offered. Also give total taps with candidates, below-threshold winners, and the fraction of those winners that were right. Report a fitting card present for the gold span but lost to segmentation separately. |
| Must defer | All intrinsically broken selections or unresolved readings, plus missing fits for that arm. Report challenge results separately from natural coverage. |

The pilot had 742 natural taps with candidates, 433 below-threshold positive winners and 369 avoidable deferrals under its gold-span definition. Of those, **368** had a fitting card offered and one lost it to the span. The pilot also accepted one dictionary card. Reproduce those distinctions before interpreting differences. [Frozen counts and case notes](word-catalog-pilot/README.md#routing-to-sol)

**Accept** when every tap is accounted for, both original compound spans are correct, and the report gives fresh-cohort counts for each metric. Recommend a later threshold study if correct below-threshold winners dominate avoidable deferrals. Recommend prompt work if negatives or wrong winners dominate despite a fitting offer. Reconsider a catalog cross-check if wrong stored readings or meanings recur on correctly segmented fresh taps. For no-candidate cases, the span identifies whether lex coverage or catalog growth would help. Report uncertainty where the sample is inconclusive. Leave the prompt and threshold unchanged.

## Wall-clock and effort budget

**Lex timing.** One local `gpt-6.2-sol` worker on low reasoning classified the first hash-ordered shard from the pinned list in **27 seconds** from dispatch to output. All 256 IDs appeared exactly once. The coordinator then inspected six hash-sampled forms, the longest form and one X entry. The main judgment call in that sample was C versus D for a specialist name. Passage-level boundary accuracy still needs the cut comparison. This is one shard, with no ten-worker load test. At its raw pace the 769 shards would take about 35 minutes at ten-way concurrency. Budget **45–90 seconds per finished shard**, or **1–2 elapsed hours** for banding including dispatch, peer sampling and ordinary retries. The separate 4–6 hour allowance in the table is for first-build tooling and the three-cut boundary comparison. [Pinned source and license](../lookup-experiment/README.md#reproduce-the-original-reference-runs)

**Catalog timing.** In the original 128-spelling pilot worktree, the requests file was written at 16:47:41 UTC and the raw output was frozen at 16:54:13 UTC on December 1. One agent produced 152 readings and 376 senses in that **6 min 32 s request-to-freeze interval**, or **98 seconds per 32 spellings**. The start comes from original file metadata and the finish from the manifest. The blueprint’s 3–6 minutes per 16 was a planning allowance. [Pilot method and counts](word-catalog-pilot/README.md#reproduction-and-scope) · [Pilot manifest](word-catalog-pilot/manifest.json) · [Blueprint estimate](word-catalog-generation.md#pilot-and-scale-decision)

At 30k, assume 4k forms in A, 16k in B and 10k in C. That gives 125 + 500 + 313 = **938 catalog shards**. At ten occupied slots the pilot pace implies **2 h 34 min for raw drafts**. Allow **3–5 worker-minutes per finished shard** for drafting, dispatch, samples, routine aliases and retries. That gives **4.7–7.8 elapsed hours**, plus **1–2 hours** for the coordinator.

| Phase at 30k | Work inside one run | Worker time per shard | Serial coordinator hours | Total agent-hours | Elapsed hours |
| --- | --- | ---: | ---: | ---: | ---: |
| Lex set and cut comparison | 769 shards × ≤256 forms | 45–90 sec | 4–6 | 14–25 | 5.0–7.9 |
| Catalog across A–C | 938 shards × ≤32 forms | 3–5 min | 1–2 | 48–80 | 5.7–9.8 |
| Compile and verify base | 3 independent checks | 45–90 min | 2–4 | 4–9 | 2.8–5.5 |
| Paired experiment and judgments | 20 pilot + 6 new + 1 challenge shard | 50–80 min | 4–6 | 27–42 | 6.5–10.0 |

Shard counts use the actual band populations once known. The 20k scenario includes A and B. At 40k another 10k in D adds 313 shards. The compiler has three parallel checks. The experiment uses up to ten adjudicators and retains its two-request limit on the selector. Serial allowances cover one-time tooling, audits and merge. Totals below use unrounded inputs and exclude owner review, idle time and widespread rework.

| Cut | Catalog shards | First-release agent-hours | Elapsed with ten workers |
| --- | ---: | ---: | ---: |
| 20k | 625 | 77–130 | 18–31 h |
| 30k | 938 | 92–156 | 20–33 h |
| 40k | 1,251 | 108–182 | 22–36 h |

**Replace the forecast during the approved run.** Start ten real shards immediately. After the first 20 accepted shards of each authoring phase, divide completed forms by elapsed wall time across the pool, including sampling, retries and time waiting for dispatch. Estimate remaining elapsed hours by dividing remaining forms by the pool’s observed forms/hour. Add outstanding serial work. Refresh as each catalog band fills in. An extra minute per shard adds about 1.3 elapsed hours for lex or 1.6 for catalog at ten workers. The first 20 shards count toward the release.

On regeneration allow the same authoring time for affected shards plus an untimed **4–8 worker-minutes per 32 forms** for identity matching. Reuse the lex release and unaffected bands and rebuild once. Measure ambiguous split/merge review before commissioning a full regeneration.

## Questions for the product owner

1. **Which lex ceiling should the cut comparison authorize?** Recommend **30k distinct spellings** with the smaller-cut rule above. Choose 20k to cap generation cost, or authorize 40k if the extra 10k earns its boundary gain.
2. **Worker count?** Budget **ten workers plus the coordinator**, requiring eleven available agent slots during banding and generation. Use the measured pool rate if fewer workers are available.
3. **Which licensing path?** Recommend crediting CC-CEDICT contributors and MDBG, documenting the projection and ranking, and distributing the derived list and databases reproducing its selection under **CC BY-SA 4.0**. Record independent authorship of readings, glosses and examples. If separate catalog terms matter, obtain a rights determination before distribution or commission an independently sourced list. Headwords alone still raise the question of database rights. [Publisher](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) · [License §§3–4](https://creativecommons.org/licenses/by-sa/4.0/legalcode.en)

## Artifact contract for integration

Proposed paths are relative to `spikes/mandarin-journal/language-assets/`. Git holds the diffable source and release manifests. Each immutable release bundle supplies the two prebuilt read-only SQLite files. Consumers can reproduce both from that release's source revision.

| Deliverable | Format and lookup contract |
| --- | --- |
| `sources/`, `shards/`, `lex/` | Forms-only source projection and exclusions, credits/license notices, proposals with evidence, versioned briefs, accepted JSONL rows, shard manifests and audit/dispute records. `lex/forms.tsv` stores one exact form per row in byte order, with band, within-band priority and provenance key. Cut manifests pin ordered membership digests, counts and maximum length. |
| `catalog/<band>/`, `registry/` | Raw generation/holds and stable-ID reading/sense JSONL, including exact forms, per-sense restrictions, pinyin, label, notes, example, editorial order, content revision and provenance. Append-only registry allocations and release-to-release transition JSONL retain old payload references and retired IDs. |
| `lex.sqlite` | `forms(form TEXT PRIMARY KEY COLLATE BINARY, band, priority, rank UNIQUE, sourceKey)` contains exactly the approved cut. Indexed exact membership, a source key linking to the checked-in provenance and maximum length in Unicode code points in metadata. Frequency estimates never participate in the boundary decision. |
| `catalog.sqlite` | `words(wordId PK, rev, pinyin)`, `senses(senseId PK, wordId FK, rev, label, notesJson)` and `form_senses(form, menuOrder, senseId FK)`. Index by word ID on senses, unique (form, senseId), unique (form, menuOrder), binary form collation. Keep surviving cards in prior relative order, then append new readings/senses in accepted editorial order with ID as tie-break. Query exact form in ascending menu order. Fully held spellings with no accepted alias return zero rows. Partial holds omit only the affected cards. Examples and audit material live in source. Both databases carry schema version, release ID and canonical source digest in metadata. |
| `releases/<releaseId>/manifest.json` and bundle | Pin parent release/digest, schema and builder versions, lex cut, accepted batch digests, ID-map path/digest, credits/terms, row counts, sizes and SHA-256 of each binary. Deliver a regenerated batch as a new immutable release with its accepted-source diff, holds, complete transition coverage and reproducible binaries. Preserve each prior bundle by digest for historical lookups. |

**Uncompressed size budget, decimal MB.** The raw pilot was 72,769 bytes for 128 spellings (569 B/form), 152 readings and 376 senses. Allow 0.8–1.4 kB/form for accepted catalog text with registry and maps, 40–80 B/form for indexed lex membership and 0.65–1.2 kB/form for indexed catalog cards. These are first-release estimates. The lex classification, provenance and shard inputs for the whole source add an estimated 15–40 MB at every cut. Later retained revisions and experiment traces are additional. Replace estimates with measured file lengths after compilation.

| Cut | Accepted catalog source + registry | Built lex SQLite | Built catalog SQLite |
| --- | ---: | ---: | ---: |
| 20k | 16–28 MB | 0.8–1.6 MB | 13–24 MB |
| 30k | 24–42 MB | 1.2–2.4 MB | 19.5–36 MB |
| 40k | 32–56 MB | 1.6–3.2 MB | 26–48 MB |
