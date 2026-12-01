# First release of the Mandarin Journal language assets

The product owner selected the 30,000-form cut for v1. The lex database is compiled and verified. Catalog authoring and review are in progress on the [frozen inputs](../shards/catalog/v1/manifest.json). Integration awaits the completed catalog, permanent ID registry, and release manifest.

## Lex base

The cut contains 11,015 simplified-only spellings, 10,801 traditional-only spellings and 8,184 shared spellings, all in band A. Its maximum length is eight Han code points. The matcher recovered 2,429 of 3,121 exact boundaries (77.83%), compared with 22 (0.70%) for the bundled baseline. Both taps in 回答 and 学会 resolve to the intended word. The [first build report](first-build.md) records the remaining boundary errors.

Two fresh builds using SQLite 3.54.0 produced the same 1,572,864-byte [lex.sqlite](../releases/v1/lex.sqlite), SHA-256 `d30ffe682c068a83d9bc993f54e3e86a181cb63806e4fbca549c7b521ad89dee`. Verification reopened each build read-only, ran the SQLite checks and compared every form, rank, band, priority and source key to the [30k cut](../lex/candidates/30000.tsv).

An independent local reviewer compared every row with the frozen cut, checked all 938 ordered input hashes and observed primary-key access for exact binary membership. The production matcher backed by read-only SQLite returned 回答 at offsets [51, 53) and 学会 at [1, 3) on both characters in their original control passages. A trailing-space probe returned no row.

## Early drafts

The original cache verifier passed for 80 claims and 73 completed batches covering 2,336 forms. The coordinator read the entries, examples, pinyin, spelling restrictions and holds for every one of the 1,316 in-cut forms. The initial audit kept 1,293 drafts, regenerated 18 and dropped all claims on five forms with an editorial reason. Shard peers can supersede these first-pass dispositions. The progress command below counts each form by its latest accepted disposition. The remaining 1,020 cached forms fall outside the cut. Each [audit receipt](../shards/catalog/v1/early-audit/) links the disposition to its exact input key and cache digest. For example, the retained meaning of 机制 as an institutional mechanism applies to 機制, while the manufacturing adjective “machine-made” can use 機製.

## Resume catalog authoring and review

This run continues [PR #681](https://github.com/swimj/chinese-study-app/pull/681) from `5b90803e`. At that head, 370 shards covering 11,824 forms had received a peer decision. Of those, 367 shards covering 11,728 forms had passed. These totals count each form in a reviewed shard once. The peer reads the frozen random and risk forms and all prior failure keys on a retry.

| State at the start of the continuation | Shards (A prefix) |
| --- | --- |
| Accepted | 0001–0105, 0107, 0261, 0280–0289, 0291, 0314–0429, 0627–0720, 0722, 0901–0938 |
| Complete submissions awaiting a decision | 0108.1, 0290.2, 0292.1, 0293.1, 0294.1 |
| Rejected, awaiting a fresh attempt | 0106.2, 0721.2 |
| Awaiting a first draft | 0109–0260, 0262–0279, 0295–0313, 0430–0626, 0723–0900 |

Independent peers reassembled and sampled all five inherited submissions. Four passed. A-0293.1 was rejected because the example for 上場 contained the compositional phrase “previous game.” Its full reread follows the original rejection in the ledger.

Ten subscription-authenticated local Claude Code authors worked from the frozen forms and [catalog brief](../briefs/catalog-v1.md), using `claude-sonnet-5-5` at medium effort. The coordinator validated the response model and structural checks before publishing complete TSVs. Three local `gpt-6.2-sol` sessions at medium effort read the peer samples, recorded decisions and reconciled aliases. They also drafted disjoint shards when their review queues allowed. The east peer reviewed odd shard numbers and the west peer reviewed even ones. Each reviewed the other peer’s submissions. The [author roster](../shards/catalog/v1/authors.json) and [submissions](../shards/catalog/v1/submissions/) identify each attempt. Prior runs used the coordinator and authors one, two and three.

Run the commands below from `language-assets/`. `python3 tools/catalog_progress.py --list` lists the exact outstanding authoring, peer review and retry queues. `python3 tools/build_release.py verify-partial` verifies the frozen inputs, replays accepted and rejected decisions, and reassembles pending submissions. Run it on the committed checkout before dispatch. Each attempt needs a complete submission before review, and each accepted draft needs a matching receipt.

1. Run `python3 tools/catalog_shards.py freeze` to reproduce the ordered inputs, cache join and lex source. The command rejects conflicting existing bytes. Run `node tools/verify-cache.mjs` to verify the original cache.
2. Author the missing keys in a single input TSV, skipping rows with an early-draft reference. Write each sense as tab-separated form, citation pinyin, English label, and an original example with one tilde marking the input form. An optional fifth column lists comma-separated equivalent forms for that sense. For a hold, write the form, `HOLD`, a specific reason, and a dash. Submit the complete file atomically as `shards/catalog/v1/submissions/<author>/A-NNNN.<attempt>.tsv`.
3. Run `python3 tools/catalog_shards.py pending 12 --author two` for the next independent samples from author two, or use `sample A-NNNN --attempt N` for one. After inspection run `accept` or `reject` with the same shard and attempt, the actual `--reviewer`, and `--reason 'editorial disposition'`. For rejection, include the failed key and error category. Retain each rejected attempt and reread its entire shard. A fresh attempt samples the original failures again. Only a verified [accepted receipt](../shards/catalog/v1/reviews/) and matching [draft JSONL](../catalog/A/drafts/) complete this step.
4. Reconcile the groups shown by `python3 tools/catalog_identity.py list --bucket 1 3 --snapshot /tmp/catalog-alias-sample.json`. The bucket index is the SHA-256 of the first spelling modulo the number of buckets. This run assigned buckets 0, 1 and 2 of 3 to the identity, east and west peers respectively. Give every reviewer a distinct snapshot path. A reviewed TSV contains the group leader, approved numbered clusters and the reason. Use `1+3;2@*` to join claims 1 and 3 and extend claim 2 to all listed spellings. Use `@后` for a restricted spelling and `!2` to hold a claim. An optional slash separates the sense decisions from an explicit partition of reading owners. Record with `python3 tools/catalog_identity.py record --snapshot /tmp/catalog-alias-sample.json --input file.tsv --reviewer 'reviewer name'`. Receipts pin the claims. A fourth TSV field can identify a previous receipt digest being corrected.
5. If a band sample uncovers an error in an accepted attempt, the peer can run `python3 tools/catalog_shards.py withdraw A-NNNN --attempt N --reason 'failure including exact key' --reviewer 'reviewer name'` before allocation. The command archives the accepted payload and reopens that shard for a full reread. A retry can supply replacements for cached forms. The compiler replays both the rejected and accepted attempts.
6. To reproduce the lex database alone, run `python3 tools/build_release.py lex /tmp/journal-lex-v1.sqlite`. The full builder requires all 938 accepted shards, the reconciled source menus, allocations and transitions. An interrupted run must finish those stages before publishing a catalog binary.

The journal typecheck and all 281 existing journal tests passed with the checkout's fixture environment. Runtime integration, boundary repair and the offline decision experiment are separate work.
