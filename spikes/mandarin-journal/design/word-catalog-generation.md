# Generating the Mandarin Journal word catalog

**Run a 128-spelling pilot before commissioning 2,000 spellings.** The model produced useful reading menus from spellings alone. It also gave 干 the meaning of 能干 and missed a common háng in an otherwise convincing inventory for 行. Scale when fresh passages show that the generated menus reduce contextual calls while preserving correct answers.

The [raw 128-spelling pilot on fresh passages](word-catalog-pilot/README.md) reached 237 natural catalog acceptances. Two cards explained part of a longer verb, including one borderline case. The next comparison should test whether a cross-check catches those errors.

## Calibration

I authored 48 hand-picked spellings in Codex, froze the batch, then checked every card in a separate pass. The result was **61 reading entries and 143 senses**. 蜘蛛 got “spider.” Its first character 蜘 got an explicit abstention. Both passes used the same agent's knowledge, with zero model API calls. The linked files preserve the uncorrected draft and a check result for every input. [Inputs](word-catalog-calibration/requests.jsonl) · [Generated cards and examples](word-catalog-calibration/generation.jsonl) · [Cross-check findings](word-catalog-calibration/cross-check.jsonl) · [Provenance and hashes](word-catalog-calibration/manifest.json)

The checker found **concrete defects on 11/48 spellings (22.9%)**. Nine had linguistic defects and two had duplicate spelling aliases. It raised questions on another 12 spellings, for 23 flagged in total. This measures defects detected per requested spelling. The sample deliberately includes difficult cases, and a second pass by the author cannot establish an independent checker's recall.

| Probe | Editorial judgment |
| --- | --- |
| 行 / 长 / 了 | Keep háng/xíng, cháng/zhǎng and le/liǎo separate. The two le labels distinguish 看了两场戏 from 不怕黑了. For 她在姐妹中行三, “rank third among siblings,” **None fits** is the right answer with the generated menu. |
| 给 / 干 | 自【给】 is weak evidence for a jǐ supply card. 能【干】 assigns “capable at work” to a fragment of an adjective. Hold both cards pending an example outside the compound. |
| 后 / 发 | 後 can offer “after” and “behind.” Only 后 can offer “empress.” 發 and 髮 lead to different readings. Relabel 发 in 一发子弹 as a classifier for rounds and add fā in 做生意发了, “struck it rich.” |
| 一定 / 不必 / 老虎 | yīdìng, bùbì and lǎohǔ pass the citation-tone rule despite their spoken sandhi. Unmarked particle le also passes. |
| 俟 / 甫 | I would retain both literary cards. The checker queried 后 in 俟雨停后. Changing the example to 俟河水退尽 clarifies “wait until.” 大雨甫停 supports “only just.” |

My spot-check found a miss on unflagged 条. In 两条烟 it can count cartons of cigarettes. The shape of a cigarette does not explain the quantity purchased. **For the next prompt**, require an explicit counted unit, a second context outside any apparent host compound, and an attempt to find a fresh use that none of the proposed cards explains. Deduplicate aliases mechanically.

## What to generate

The frequency lexicon supplies a ranked spelling. The generator supplies all linguistic content, including readings and any defensible peripheral uses. The authoring record extends the current catalog as follows. [Catalog types](../reader-catalog.ts) · [Decision question and menu](../lookup-experiment/decision-questions.ts)

| Field | Editorial or lookup use |
| --- | --- |
| `wordId`, `forms[]`, `pinyin` | One entry per lexical reading, with a durable opaque ID and exact supported spellings. Use lowercase NFC citation pinyin, tone marks, lexical neutral tones and word spaces in phrases. Preserve yī, bù and underlying third tones. |
| `senses[].senseId`, `label`, optional `notes[]` | Give each meaning a durable opaque ID. The reader sees pinyin and the short English label. The selector also sees notes. Put essential information such as “classifier for bound volumes” in the label. One short note can distinguish a construction or literary register. This covers the useful POS/register distinctions. |
| Optional sense-level `forms[]` | Restrict a sense to a subset of its entry's forms, as for 后. Filter by the exact spelling before building the menu. |
| A marked Chinese `example` per sense | Keep it as review evidence for the reading, gloss and both edges of the marked span. The runtime projection stays `wordId, senseId, pinyin, label, notes?`. |

**Split when one label would teach the wrong thing in a contrasting passage.** Merge paraphrases, changes of object and predictable shifts in tone. Separate lexical polyphones even when a written occurrence cannot resolve them. For example, 这杯茶 licenses both zhè and zhèi, so a forced pronunciation would be misleading. For a classifier, name what one unit counts and test a numeral–classifier–noun frame against any noun or verb sense.

**Give a meaning to the expression that owns it.** 有所 contributes unspecified extent in 有所改善. 蜘 has no corresponding independent animal sense. A whole chengyu such as 画蛇添足 earns its conventional meaning. Its literal image alone earns no additional card. Require a convincing occurrence for a rare or literary use. Record a reason for holding an uncertain reading or an entire spelling.

The generation brief adapts the hosted inventory's contrasting-use examples and the growth judge's exact-span test at revision `8982708a`. Here the author must infer the readings and compose its own examples from a bare spelling. [Generation brief](word-catalog-calibration/generate-v1.md) · [Hosted inventory prompt](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/vocabulary/reflection-prompts/sense-inventory.md) · [Growth judge](../reader-growth.ts)

## Serving the base and preserving journal history

**Every approved base sense is eligible on the first lookup.** For the resolved span, fetch all visible cards for its spelling across both layers and all readings. One card gets a yes/no check. Multiple cards get a menu plus **None fits**. A positive choice at ≥0.85 displays the stored pinyin and label. Rejection, uncertainty or a failed call goes to contextual lookup. Keep the existing eligible single dictionary card when the catalog has no candidate. [Lookup routing](../reader-lookup-service.ts) · [Decision policy](../reader-decision.ts)

A checked hit links directly to the selected ID. For a contextual answer, the growth judge compares the exact occurrence with visible base and local senses. It may link one, add a local sense under an existing or new reading, or keep an occurrence-only explanation. A local sense needs an unflagged, unsuperseded receipt with independent evidence. Historical unchecked instant matches supply no support. Reviewed base cards need no receipt. Learning targets have their own admission process. [Visibility rules](../reader-catalog.ts) · [Learning model](../MODEL.md)

| Layer | Proposed operation |
| --- | --- |
| Immutable SQLite base | Index exact form → eligible senses, joined to words by ID in stable editorial order. Record each batch version in a release manifest. Hash once at build and verify at install. |
| Per-journal SQLite overlay | Store local readings and senses, their parent word metadata, and receipts unique by decision ID. Index sense ID and previous decision ID. Commit a receipt, any new sense and affected visibility in one transaction. Local extensions retain their parent even if the base retires it. |
| Snapshot | Pin a base digest and monotonic overlay revision. Query senses by form. Cache base spellings once per release for tap segmentation and update changed overlay spellings incrementally. Compare the revision pair under the write lock before committing growth, rechecking feedback and retrying stale judgments. This removes catalog-wide rebuilds and hashes from the write path. |

**Identity across releases.** Replace batch-local references such as `A05.w2.s1` with registry IDs at approval. Reconcile a regeneration by reading, eligible forms, meaning and contrastive examples. A rewording keeps the ID and gets a new content version. A changed reading, split or meaning-changing merge gets new IDs with predecessor edges. Keep retired versions resolvable. A receipt for a split sense keeps its historical referent. Neither child inherits that evidence automatically.

**First install over an existing journal.** Generate the eight seed spellings from bare forms. Match equivalent cards to the seed's nine reading IDs and 14 sense IDs, including `return` for huán. Archive the original seed and hash. Transactionally import JSON extensions and receipts, retaining IDs, flags, supersession, instant-match status and decision links. Verify counts, references and visible cards against the legacy snapshot before activating the new base. Keep the original file and make retries idempotent. Show a reviewed local/base equivalent once via a release-specific alias. Keep uncertain overlaps local for review. Journal evidence stays private. [Seed](../lookup-experiment/sense-catalog.sample.json)

Archive immutable releases and ID maps. Keep old ledger rows and hashes intact. New decisions retain the revision pair, ordered card contents, option-to-ID mapping and selected ID. Resolve a queued historical hit against its recorded card. To withdraw a batch, activate a manifest with its prior version or omit a newly added batch. Switch the journal's base pin and aliases atomically. Retired base cards leave the menu while receipts and local extensions retain their targets.

## Pilot and scale decision

1. **Generate by frequency.** Freeze the lexicon revision, rank distinct spellings by token count and break ties by spelling. Use batches of 16 for ranks 1–128, then 129–512 and 513–2,000. Count held inputs in the rank budget. Plan for **2,200–2,600 publishable reading entries** at 2,000 spellings, assuming 1.1–1.3 per input. Measure the actual yield and token coverage at each band.
2. **Check and review each batch.** In a bulk run, a cheaper second model gets the full spelling menu, notes, examples and holds in a fresh context. It checks polyphone/gloss agreement, sandhi and neutral tones, script aliases, missing uses, lexical ownership and rare-register evidence. Validate unique IDs/aliases, schema, form subsets, marked spans and pinyin normalization mechanically. A Mandarin-capable reviewer resolves every flag, hold, rare reading and identity change and samples four random unflagged spellings per batch (all if fewer). A material miss sends the batch back for full review. Withhold unresolved cards, rerun the check after edits and publish the approved diff. [Check brief](word-catalog-calibration/check-v1.md)
3. **Retain provenance.** Every entry version references its input key and batch manifest. Store model/snapshot and settings, UTC date, prompt version and SHA-256, exact inputs, raw outputs, checker findings and reviewer dispositions. Give retries distinct attempt IDs. The frozen output supports exact restoration even when regeneration changes the wording.
4. **Budget the run.** At 16 spellings per job, 2,000 takes 125 generation/check pairs. Allow 3–6 minutes to generate and 1–3 to check a batch. That gives **8–19 serial model-hours**, roughly 2–5 hours with four concurrent pairs, plus retries, queueing and editorial review. These are assumptions for a future Codex or API run. Measure the first eight pairs and the review time before budgeting the rest.
5. **Decide on reader outcomes.** Replay the seed and pilot on the same ≥300 fresh, naturally sampled lookups with independently adjudicated spans, readings and senses. Count contextual fallbacks and wrong accepted cards. Separately challenge polyphones, mixed scripts, missing senses and broken boundaries. Proceed only with zero wrong cards in ≥200 natural pilot acceptances, correct deferral on every must-defer challenge, and a ≥10 percentage-point fallback reduction on the natural sample. Extend sampling for the denominator. If a gate fails, inspect the missed spans, readings and senses before revising and testing on fresh passages. This calibration measured content, so these routing results are open.

**Follow-up packets**

1. Offline authoring, review and the 128-spelling pilot.
2. Release compiler, ID registry and indexed base, with split/merge/rollback fixtures.
3. Journal adapter and legacy import, tested for visibility, historical replay, concurrency and rollback.
4. Paired reader evaluation and a decision on the remaining frequency bands.
