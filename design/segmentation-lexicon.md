# A segmentation lexicon for the Mandarin Journal reader

**Proposal for approval.** Segment about one million Han characters from three licensed corpora, the journal fixture and original writing. Count every accepted spelling exactly as printed. The proposed run targets **20,000–40,000 distinct forms** and costs an estimated **80–140 agent-hours**. Its frequencies describe this particular mix of texts. They will let a later catalog project work through common forms first.

The pilot shows what this buys a reader. With the bundled dictionary and seed catalog, a tap on 叠 in 她踩着一把折叠椅 has no local occurrence. Adding the pilot forms gives the matcher the span **折叠椅**. A contextual lookup can use that suggestion even when there is no local card to show. [Reader matcher](../reader-dictionary.ts) · [Lookup service](../reader-lookup-service.ts)

## What the pilot produced

I wrote two of the six batches and segmented all six directly as the implementing Codex agent (GPT-6). No model API was called to generate or segment text. No rule-based segmenter supplied boundaries. The recount program checks reconstruction and counts the units I marked.

| Batch | Raw material | Han characters | Counted occurrences |
| --- | --- | ---: | ---: |
| reading | All ten paragraphs of 河边的报刊亭 and 散场以后 | 857 | 639 |
| fixture | Seven scripted learner messages, including a switch to English | 92 | 64 |
| tatoeba | 41 credited Mandarin sentences in both scripts | 630 | 413 |
| news | Five paragraphs of original Wikinews arts reporting | 520 | 281 |
| guide | Original traditional Chinese guide to scanning family photos | 527 | 373 |
| chat | Original simplified Chinese neighbourhood thread about a repair stall | 495 | 340 |
| **Total** | **76 records** | **3,121** | **2,110** |

There are **964 distinct forms**, including 627 multi-character forms and 657 singletons. 玻璃 occurs four times across the story and the guide. Of the three occurrences of 庆功 and three of 派对, all six come from the same article. The batch counts expose repetition of that kind when interpreting rank.

| Source text | Marked units (spaces show boundaries) | Judgment |
| --- | --- | --- |
| 青绿色的铁皮被雨冲得发白 | 青绿色 的 铁皮 被 雨 冲 得 发白 | A named colour with an attributive particle and a result verb. The complement marker stands alone. |
| 請將這個檔案用電子郵件寄出。 | 請 將 這 個 檔案 用 電子郵件 寄出 。 | 電子郵件 names a medium. 這 and its classifier can vary independently. |
| 周阿姨把原来的订报广告揭下来 | 周 阿姨 把 原来 的 订 报 广告 揭 下来 | Keep the surname and kinship title independently available for taps. |
| 庆功派对 | 庆功 派对 | The type of party varies. Repetition of the phrase in the report gives no reason to fuse it. |

The [raw records](segmentation-pilot/raw.tsv) and [segmented records](segmentation-pilot/segmented.txt) share batch and record IDs. Each additional tab marks one boundary. Removing those tabs reconstructs the raw record, including punctuation and original spaces. The [form counts](segmentation-pilot/forms.tsv) are in UTF-8 byte order with per-batch contributions. The [batch manifest](segmentation-pilot/batches.json) records source, rights, version, agent and date. [Tatoeba credits](segmentation-pilot/tatoeba-credits.tsv) identify each contributor and original sentence.

From the repository root, verify all records and the table offline. [Pilot recount](segmentation-pilot/recount.mjs)

```sh
cd spikes/mandarin-journal/design/segmentation-pilot
node recount.mjs | diff -u forms.tsv -
```

## Corpus to approve

Volumes below count Unicode Han code points in the source body. Take complete records up to the nearest batch boundary. Freeze source text before annotation. Retain raw and segmented excerpts, credits, license links and a note that boundaries were added, including with redistribution of the resulting artifact.

| Source and target | Selection, fetch and rights |
| --- | --- |
| **Tatoeba · 220,000 Han** | Everyday questions, statements and translations. The 28 Nov 2026 Mandarin detailed export has **89,368 rows**, 1,727,811 compressed bytes. Fetch the bzip2 TSV, pin its SHA-256 and use the text and named owner fields from `cmn` rows. Attribute each used ID to its contributor with the sentence URL. The pilot pins this exact export. Use the standard text release under CC BY 2.0 FR. [Export](https://downloads.tatoeba.org/exports/per_language/cmn/cmn_sentences_detailed.tsv.bz2) · [Format and license](https://tatoeba.org/en/downloads) |
| **Chinese Wikinews · 250,000 Han** | Dated reporting on local affairs, culture, environment, science, transit and sport. The 1 Nov 2026 articles XML archive has **18,708 non-redirect main-namespace pages** before eligibility checks (33,815,460 compressed bytes). Verify published checksums, then select published stories and render pinned revision IDs via `action=parse&oldid=…&variant=zh`. Cache rendered paragraphs in source script. Take original reporting or clearly credited Wikinews prose. Exclude syndication, direct external quotes, captions, references and templates. Credit Wikinews and contributors with revision and history links under CC BY 4.0. [Dump and checksums](https://dumps.wikimedia.org/zhwikinews/20261101/) · [Text license](https://zh.wikinews.org/wiki/Wikinews%3A%E7%89%88%E6%AC%8A%E8%B3%87%E8%A8%8A) · [Pilot article](https://zh.wikinews.org/w/index.php?oldid=274778) |
| **Global Voices 繁體中文 · 130,000 Han** | Community features and first-person reporting add longer passages of traditional Chinese. The edition's WordPress API reported **6,234 published posts** before filtering on 1 Dec 2026. Page through `wp/v2/posts` with a fixed publication cutoff, ascending ID and 100 posts/page. Cache ID, modification date, article URL, body and hash. Use only Global Voices prose on articles carrying CC BY 3.0. Check the article byline and rights notice, credit Global Voices, author and translator, and link the original. Omit embedded social posts, partner material, external quotations and images. Group translations by original story URL. [Posts API](https://zht.globalvoices.org/wp-json/wp/v2/posts?per_page=1&_fields=id,date,link) · [Attribution policy](https://zht.globalvoices.org/about/attribution-policy/) · [Article license example](https://zht.globalvoices.org/2026/11/06/37348/) |
| **Journal · 949 Han** | Include the ten reading paragraphs and seven literal fixture messages in the pilot once. The manifest pins the Git revision and record IDs. These are project materials with no public license specified. Repeated reading quotes in lookup tests, fixture annotations, imported readings and personal journals fall outside this input. [Readings](../reading.ts) · [Fixture](../fixture.ts) |
| **Original writing · 400,000 Han** | The implementing agent writes passages directly for project use. Budget 90k for fiction (family, work, travel), 80k for conversations (school, shopping, appointments), 70k for instructions (cooking, repairs, digital tasks), 60k for social posts (neighbourhoods, hobbies, complaints), 50k for short news pieces (local services, sport, culture) and 50k for explanations (nature, design, everyday science). Change setting, speaker and subject between passages. Record the writing brief and script for each. |

Aim for 65% simplified and 35% traditional by Han volume. Label passages from edition, orthography and regional usage. Report indeterminate/mixed passages separately. Keep each observed spelling and its own count (pilot 师傅 × 3, 師傅 × 1). Never multiply a passage by converting scripts. Fill script shortfalls in the original-writing allocation with locally natural wording, such as 檔案 and 螢幕.

Within each source, stratify by topic and script, and by year for reporting. Order eligible IDs within strata by SHA-256 of `journal-seg-v1/<source>/<id>`; rotate strata and cap any article at 2,000 Han and any Tatoeba contributor at 5% of its allocation. Drop duplicate paragraphs across the entire intake, group near-identical translations, wire copies and sentence templates before sampling, and keep one representative per group. Record skipped IDs and the retained representative. The small journal allocation gets first claim on duplicate passages. Mix source kinds at each checkpoint so news names or one writer's habits cannot dominate the early inventory.

## Boundary guidelines · journal-seg-v1

Mark the surface expression a reader could reasonably tap as one word in context. Preserve each code point in order. Keep conventional compounds even when their parts also make sense. When in doubt, try substituting the modifier or object. A productive combination with the same ordinary meaning generally splits.

| Case | Decision |
| --- | --- |
| Compounds and complements | Keep objects and lexical units such as 报刊亭, 折叠椅, 電子郵件, 发白 and 看见. Keep 下雨 as the ordinary weather verb. Split a modifier or replaceable object (旧 / 报刊亭, 买 / 菜, 修 / 钟). Split productive complements, including physical placement (带 / 上, 装 / 上), completion (换 / 好) and direction (揭 / 下来, 看 / 起來). Keep a conventional result verb such as 找到. Inserting a potential marker splits the unit (看 / 不 / 清). |
| Names and titles | Keep a personal or geographic name as written, including a contiguous transliteration such as 威斯敏斯特. Split titles and address prefixes (周 / 阿姨, 老 / 何). A script change or middle dot ends a Han component (米歇尔 / · / 拉米). Segment book titles and long institutional descriptions internally. Retain established short names such as 道德經 and 纽约市. |
| Quantities | Keep the written cardinal together, including adjacent estimates such as 六七. Split ordinal marker, classifier, date or time unit and noun (第 / 二 / 天, 两 / 只 / 麻雀, 15 / 分钟). Keep lexical forms such as 一切, 一会儿 and 一下. |
| Particles | Split aspect 了, 着/著 and 过/過, possessive/nominalizing 的, adverbial 地 and complement 得. Keep spellings integral to a word such as 觉得, 地方, 記得 and 来得及. Split negated or interrupted constructions (想 / 了 / 想, 等 / 得 / 及). |
| Set phrases and repetition | Keep a conventional idiom such as 奇装异服 and lexical reduplication such as 敲敲打打. Keep contiguous AA (看看), and the reduplicated surface of an established separable verb (透透气 from 透气). Split open repetitions such as 停 / 一 / 停 and 看 / 着 / 看 / 着. Count only the actual surface occurrence. |
| Foreign material | Keep a Han loan or transliteration as above. Preserve Latin text, digits, punctuation and spaces on the annotation line, with a boundary at each Han/non-Han transition. English `get distracted` in the library fixture contributes zero forms. |

For counting, admit 1–8 code points all matching the reader's `Script=Han`. Exclude punctuation, whitespace, Latin, Arabic/full-width digits, mixed tokens and tokens made entirely from the Han numeral list in the recount (including 零, 两/兩, financial numerals and 半). Allow the lexical exception 万一/萬一 (“in case”). The surface filter can lose a standalone surname such as 万. Quantifiers 几 and classifiers such as 个 survive. Flag every longer Han unit for review against the raw passage. Keep genuine long units in the annotation and report them as excluded. Keep accepted singletons. No smoothing, aliases, substring counts or extra counts for an idiom's components.

## Running, resuming and reviewing

Plan for roughly **502 batches** of about 2,000 Han (1,600–2,400 with whole sentence/paragraph boundaries, plus the two small journal batches). Give one Codex session about six batches, roughly **84 sessions** in sequence. The implementing agent supplies every boundary and writes any original text directly. Scripts may fetch, clean, deduplicate, validate and count. Budget 7–12 minutes per batch to segment and proof it, another 4–8 minutes for each of about 200 original-writing batches, and 8–15 hours for intake and audits. That gives 80–140 hours of serial work, excluding idle time between sessions. Time the first 12 full-sized batches and update the estimate.

The pilot yields 0.68 counted occurrences per Han character, or roughly 680,000 occurrences at the proposed volume if that density holds. Distinct forms accumulate more slowly as common words recur. **20k–40k is a planning range**, with substantial uncertainty from source mix, names and script variants. Record cumulative unique forms and additions per 10k Han, split by register and length. Reforecast at 100k and halfway. If the curve predicts fewer than 20k, use underrepresented topics within the remaining budget and report the shortfall before proposing any extension.

- **Freeze and claim.** Check in a manifest of stable batch and record IDs, kind/script, source title, revision or source hash, URL, license and credits. Normalize source tabs/newlines to record-safe whitespace during extraction and document it. Freeze each raw batch as UTF-8 with LF. Before counting, reserve 200 taps across both scripts and all major registers. Set their target spans from raw passages in a separate annotation pass, blind to both reader outputs. Exclude those documents and near duplicates from intake.
- **Checkpoint.** Cache by raw SHA-256, guidelines version, segmenting agent/model and serialization version. Retain dated, reviewed segmentation with its digest. A session starts from this manifest, the guidelines and the last audit decisions. Write incomplete work to a temporary file, publish validated batches atomically, and resume from a manifest of accepted IDs. Each ID contributes exactly one accepted revision. Replacing a batch rebuilds counts from accepted files. A changed guideline triggers review and reannotation of affected batches before mixing results.
- **Audit.** Reconstruct every raw record and check counts, credits and per-source quotas. Every 20 batches, re-mark 20 sampled sentences without seeing earlier cuts. Compare the sets of internal Han boundaries using F1, target ≥0.95. Also read up to 30 new singletons, the longest 10 forms and 10 examples of names, particles or quantities in context. Record decisions and affected batch IDs. A missed threshold or recurring systematic split pauses acceptance of that group until corrected and rechecked. Repeated event names in the pilot news batch are a reason to inspect name-heavy batches explicitly.

## Text artifact, SQLite and lookup

Check in raw text, marked units, manifests/attribution and a reproducible UTF-8 `forms.tsv` with the pilot's columns. Sort by form bytes and sort batch IDs within each row. Per-batch counts sum to the total. Assign ordinal rank by descending count, then binary form order for equal counts. Derive rank at build time so a one-count edit need not renumber thousands of lines in review.

Build a separate, disposable SQLite file **on first journal start**, and when the input digest or schema version changes. Keep the binary in the checkout's ignored cache. Use a temporary database and transaction, check totals and integrity, close it and atomically publish to a digest-specific path so concurrent opens see only complete files. A prepared installation can run the same builder ahead of time. The reader opens it once using `new DatabaseSync(path, { readOnly: true })`. [Existing journal read-only open](../storage.ts)

| Table | Contents and access |
| --- | --- |
| `forms` | `form TEXT PRIMARY KEY COLLATE BINARY`, positive integer count, unique integer rank. Prepared indexed membership probe by form. |
| `batches` and `form_batches` | Source manifest and attribution references keyed by batch ID. Composite primary key (form, batch ID) with occurrence count and foreign keys. Follow a spelling back to its passages. |
| `metadata` | Input digest, schema/guidelines version, number of forms, maximum accepted form length in Unicode code points. Read once at service creation. |

Compose `hasForm` from the generated index, current catalog set and CC-CEDICT's existing form map (bundled sample or configured file). Take the **maximum** of their code-point length bounds. When the catalog hash changes, rebuild only its overlay. The existing `withCatalogForms` checks `dictionary.byForm` directly, so wrapping it around another membership predicate as written would silently drop generated forms. Keep CC-CEDICT entries as the source of dictionary glosses and the catalog as the source of senses. A generated-only match supplies an occurrence with no local gloss. Record the lexicon digest and distinguish that reason in lookup evidence. Preserve deliberate selections, UTF-16 offsets and the current fallback on competing forward/backward boundaries. Frequency has no role in picking a span or answering a tap.

## Questions

- **Is the proposed one-million-character budget worth the expected coverage?** Recommend approving the 80–140 agent-hours with a reforecast after 100k Han. An extension would need its own decision.
- **Should a name observed once enter the lexicon?** Recommend yes for v1. A reader can tap names, and the provenance shows when an artist or event accounts for a rare form. A catalog-generation project can later make its own content decision.

## Follow-up brief for the implementing agent

1. Freeze the approved mix, decisions and held-out taps. Build source intake, credited batch manifests, resume/replace, lossless validation and deterministic reduction. Adopt the reviewed pilot batches once against their source quotas. Segment and write directly in agent sessions, with no model API or automatic segmenter. Deliver the full text artifact, quality logs, actual run time and distinct-form curve.
2. Build the versioned read-only SQLite cache and wire membership and maximum length into the journal lookup service. Cover clean build, cache reuse, concurrent first open, interrupted build, replacement without double counting, binary sorting of equal counts, and read-only reopen. Match row counts, ranks, per-batch sums, digest and max length against the text. Document build/cache lifecycle, credits and lookup evidence in the journal runbook.
3. Replay the same fixture taps with and without the generated forms. In the pilot I exercised `lookupLocal` with the sample dictionary and seed catalog, then added the pilot spellings through the existing in-memory overlay. The observed results below are regression cases for the SQLite path. For a generated-only span assert the contextual suggestion and absence of a local card. Check catalog refresh, configured dictionary, an explicit selection and a supplementary Han character through the service as well.

   | Passage and tapped character | Sample + seed | Sample + seed + pilot |
   | --- | --- | --- |
   | 她踩着一把折叠椅 · 叠 | No occurrence | 折叠椅 |
   | 請將這個檔案用電子郵件寄出。 · 郵 | No occurrence | 電子郵件 |
   | 河边那座旧报刊亭关了三年。 · 刊 | 报刊亭, “newsstand” | Same span and gloss |
   | 研究生命起源 · 生 | Competing boundaries | Competing boundaries |

4. On the 200 held-out taps compare exact spans to independently marked targets. Publish the counts of correct, missing, competing and wrong spans before/after by script and register. Require a net gain in exact spans, inspect every new wrong span, and report card availability separately. Time the initial build, 30 fresh process opens against an already built file and 1,000 warm local lookups spanning short and long runs, with model/network work disabled. Report baseline and candidate p50/p95 on the same machine with Node version and file size. Proposed budgets are ≤50 ms additional p95 open and ≤5 ms additional p95 local lookup. Investigate regressions before review. Run the journal suite and leave the follow-up PR for human review.
