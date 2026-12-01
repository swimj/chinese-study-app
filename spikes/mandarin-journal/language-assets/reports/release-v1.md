# First release of the Mandarin Journal language assets

The product owner selected the 30,000-form cut for v1. The lex database is compiled and verified. Catalog authoring and review are in progress on the [frozen inputs](../shards/catalog/v1/manifest.json). Integration awaits the completed catalog, permanent ID registry, and release manifest.

## Lex base

The cut contains 11,015 simplified-only spellings, 10,801 traditional-only spellings and 8,184 shared spellings, all in band A. Its maximum length is eight Han code points. The matcher recovered 2,429 of 3,121 exact boundaries (77.83%), compared with 22 (0.70%) for the bundled baseline. Both taps in 回答 and 学会 resolve to the intended word. The [first build report](first-build.md) records the remaining boundary errors.

Two fresh builds using SQLite 3.54.0 produced the same 1,572,864-byte [lex.sqlite](../releases/v1/lex.sqlite), SHA-256 `d30ffe682c068a83d9bc993f54e3e86a181cb63806e4fbca549c7b521ad89dee`. Verification reopened each build read-only, ran the SQLite checks and compared every form, rank, band, priority and source key to the [30k cut](../lex/candidates/30000.tsv).

An independent local reviewer compared every row with the frozen cut, checked all 938 ordered input hashes and observed primary-key access for exact binary membership. The production matcher backed by read-only SQLite returned 回答 at offsets [51, 53) and 学会 at [1, 3) on both characters in their original control passages. A trailing-space probe returned no row.

## Early drafts

The original cache verifier passed for 80 claims and 73 completed batches covering 2,336 forms. The coordinator read the entries, examples, pinyin, spelling restrictions and holds for every one of the 1,316 in-cut forms. Of these, 1,293 retained their cached draft, 18 received replacements, and five had all claims dropped with an editorial reason. The remaining 1,020 cached forms fall outside the cut. Each [audit receipt](../shards/catalog/v1/early-audit/) links the disposition to its exact input key and cache digest. For example, the retained meaning of 机制 as an institutional mechanism applies to 機制, while the manufacturing adjective “machine-made” can use 機製.

## Resume catalog authoring and review

Run these commands from `language-assets/`. All linguistic judgments come from local agents working with bare forms and the [catalog brief](../briefs/catalog-v1.md). Release shards A-0001 through A-0279 belong to author one, A-0314 through A-0626 to two, and A-0627 through A-0900 to three. The coordinator took the untouched A-0280 through A-0313 and A-0901 through A-0938 for additional authoring. Author one checks their samples. Each reviewer also owns one of four disjoint alias queues, selected by SHA-256 of the first spelling. All three authors use gpt-6.2-sol with medium reasoning. The coordinator expands and reviews their submissions. The [submission files](../shards/catalog/v1/submissions/) are private to each author's queue until accepted.

1. Run `python3 tools/catalog_shards.py freeze` to reproduce the ordered inputs, cache join and lex source. The command rejects conflicting existing bytes. Run `node tools/verify-cache.mjs` to verify the original cache.
2. Author the missing keys in a single input TSV, skipping rows with an early-draft reference. Write each sense as tab-separated form, citation pinyin, English label, and an original example with one tilde marking the input form. An optional fifth column lists comma-separated equivalent forms for that sense. For a hold, write the form, `HOLD`, a specific reason, and a dash. Submit the complete file atomically as `shards/catalog/v1/submissions/<author>/A-NNNN.<attempt>.tsv`.
3. Run `python3 tools/catalog_shards.py pending 12` for the next independent samples, or use `sample A-NNNN --attempt N` for one. After inspection run `accept` or `reject` with the same arguments and `--reason 'editorial disposition'`. For rejection, include the failed key and error category. Retain each rejected attempt and reread its entire shard. A fresh attempt samples the original failures again. Only a verified [accepted receipt](../shards/catalog/v1/reviews/) and matching [draft JSONL](../catalog/A/drafts/) complete this step.
4. To reproduce the lex database alone, run `python3 tools/build_release.py lex /tmp/journal-lex-v1.sqlite`. The full builder requires all 938 accepted shards, the reconciled source menus, allocations and transitions. An interrupted run must finish those stages before publishing a catalog binary.

The journal typecheck and all 281 existing journal tests passed with the checkout's fixture environment. Runtime integration, boundary repair and the offline decision experiment are separate work.
