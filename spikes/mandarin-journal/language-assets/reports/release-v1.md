# First release of the Mandarin Journal language assets

The frozen cut contains 30,000 band A forms. Independent peers have accepted **22,704 forms in 710 of 938 catalog shards**. The local authoring pool reached its five-hour usage limit during the continuation on [PR #683](https://github.com/swimj/chinese-study-app/pull/683). The verified lex database is available. The 7,296 remaining forms, outstanding alias decisions and final band sample precede publication of the catalog, permanent registry and release manifest.

## Lex base

The cut contains 11,015 simplified-only spellings, 10,801 traditional-only spellings and 8,184 shared spellings, all in band A. Its maximum length is eight Han code points. The matcher recovered 2,429 of 3,121 exact boundaries (77.83%), compared with 22 (0.70%) for the bundled baseline. Both taps in 回答 and 学会 resolve to the intended word. The [first build report](first-build.md) records the remaining boundary errors.

Two fresh builds using SQLite 3.54.0 produced the same 1,572,864-byte [lex.sqlite](../releases/v1/lex.sqlite), SHA-256 `d30ffe682c068a83d9bc993f54e3e86a181cb63806e4fbca549c7b521ad89dee`. Verification reopened each build read-only, ran the SQLite checks and compared every form, rank, band, priority and source key to the [30k cut](../lex/candidates/30000.tsv).

An independent local reviewer compared every row with the frozen cut, checked all 938 ordered input hashes and observed primary-key access for exact binary membership. The production matcher backed by read-only SQLite returned 回答 at offsets [51, 53) and 学会 at [1, 3) on both characters in their original control passages. A trailing-space probe returned no row.

## Early drafts

The original cache verifier passed for 80 claims and 73 completed batches covering 2,336 forms. The coordinator read the entries, examples, pinyin, spelling restrictions and holds for every one of the 1,316 in-cut forms. The initial audit kept 1,293 drafts, regenerated 18 and dropped all claims on five forms with an editorial reason. Shard peers can supersede these first-pass dispositions. The progress command below counts each form by its latest accepted disposition. The remaining 1,020 cached forms fall outside the cut. Each [audit receipt](../shards/catalog/v1/early-audit/) links the disposition to its exact input key and cache digest. For example, the retained meaning of 机制 as an institutional mechanism applies to 機制, while the manufacturing adjective “machine-made” can use 機製.

## Continuation from #681

This run continues [PR #681](https://github.com/swimj/chinese-study-app/pull/681) from `5b90803e`. At that head, 370 shards covering 11,824 forms had received a peer decision. Of those, 367 shards covering 11,728 forms had passed. These totals count each form in a reviewed shard once. The peer reads the frozen random and risk forms and all prior failure keys on a retry.

| State at the start of the continuation | Shards (A prefix) |
| --- | --- |
| Accepted | 0001–0105, 0107, 0261, 0280–0289, 0291, 0314–0429, 0627–0720, 0722, 0901–0938 |
| Complete submissions awaiting a decision | 0108.1, 0290.2, 0292.1, 0293.1, 0294.1 |
| Rejected, awaiting a fresh attempt | 0106.2, 0721.2 |
| Awaiting a first draft | 0109–0260, 0262–0279, 0295–0313, 0430–0626, 0723–0900 |

Independent peers reassembled and sampled all five inherited submissions. Four passed. A-0293.1 was rejected because the example for 上場 contained the compositional phrase “previous game.” Its full reread follows the original rejection in the ledger.

Ten subscription-authenticated local Claude Code authors worked from the frozen forms and [catalog brief](../briefs/catalog-v1.md), using `claude-sonnet-5-5` at medium effort. The coordinator validated the response model and structural checks before publishing complete TSVs. Three local `gpt-6.2-sol` sessions at medium effort authored disjoint ranges, read peer samples and reconciled aliases. East initially reviewed odd-numbered shards and west reviewed even-numbered shards. Two additional subscription-authenticated Claude Code peers later took shard numbers congruent to 2 and 3 modulo 4. West kept 0 and east kept 1. Four separate local Claude Code sessions also reviewed alias groups. The [author roster](../shards/catalog/v1/authors.json), [submissions](../shards/catalog/v1/submissions/) and [alias receipts](../shards/catalog/v1/aliases/) identify the participants and evidence. The build scripts made no direct model API calls. CC-CEDICT supplied only headword forms and their source pairing.

| Measure | #681 head | Usage-limit checkpoint |
| --- | ---: | ---: |
| Shards with at least one independent decision | 370 | 720 |
| Forms in those shards, out of 30,000 | 11,824 | 23,024 |
| Accepted shards, out of 938 | 367 | 710 |
| Forms in accepted shards, out of 30,000 | 11,728 | 22,704 |
| Forms with no direct draft reading in accepted shards | 44 | 378 |
| In-cut early drafts kept / regenerated / dropped | 1,289 / 22 / 5 | 1,276 / 35 / 5 |
| Alias decision receipts, including superseded decisions | 703 | 3,390 |

The accepted draft JSONL occupies **7,181,282 bytes** and contains 22,797 provisional readings and 30,606 provisional senses before alias reconciliation. Author submissions, including retries, occupy 3,269,511 bytes. The alias ledger occupies 1,100,132 bytes. All 3,386 active decisions matched their current claims at the checkpoint. Another 502 groups are ready for reconciliation. Further groups become eligible when their selected spellings have accepted drafts.

The 720 reviewed shards supplied 1,440 distinct first-attempt sampled keys. Two hundred first attempts have rejection receipts, including withdrawals after later inspection. Band A is the only band in the selected cut. Its **wrong-sense, wrong-reading and wrong-gloss rates are unmeasured**. Each rate uses the additional 16-form sample from the reconciled band menus.

## Resume after the usage reset

The local Claude Code clients returned HTTP 429 and reported a five-hour usage window ending December 1 at 8:10 p.m. Eastern. Dispatch stopped at that signal. The checkpoint preserves complete submissions, rejections and accepted attempts. A peer encountered a membership error while A-0747.1 was being prepared. Its complete saved submission passed structural replay and still awaits its independent decision.

| Next operation | Shards | Exact shard or attempt (A prefix) |
| --- | ---: | --- |
| Author a first attempt | 188 | 0477–0499, 0603–0604, 0606–0607, 0610–0620, 0622–0626, 0756–0900 |
| Review a complete submission | 32 | 0467.1, 0471.1, 0472.2, 0475.1, 0523.1, 0531.1, 0535.1, 0539.1, 0543.1, 0547.1, 0551.1, 0555.1, 0559.1, 0563.1, 0567.1, 0571.1, 0575.1, 0579.1, 0583.1, 0586.2, 0587.1, 0591.1, 0595.1, 0599.1, 0602.1, 0605.1, 0609.1, 0621.1, 0747.1, 0751.1, 0754.1, 0755.1 |
| Reread and submit the next attempt | 8 | 0457.2, 0463.2, 0573.3, 0576.3, 0585.2, 0592.2, 0593.2, 0601.2 |

Run the commands below from `language-assets/`. `python3 tools/catalog_progress.py --list` lists the exact outstanding authoring, peer review and retry queues. `python3 tools/build_release.py verify-partial` verifies the frozen inputs, replays accepted and rejected decisions, and reassembles pending submissions. Run it on the committed checkout before dispatch. Each attempt needs a complete submission before review, and each accepted draft needs a matching receipt.

1. Run `python3 tools/catalog_shards.py freeze` to reproduce the ordered inputs, cache join and lex source. The command rejects conflicting existing bytes. Run `node tools/verify-cache.mjs` to verify the original cache.
2. Author the missing keys in a single input TSV, skipping rows with an early-draft reference. Write each sense as tab-separated form, citation pinyin, English label, and an original example with one tilde marking the input form. An optional fifth column lists comma-separated equivalent forms for that sense. For a hold, write the form, `HOLD`, a specific reason, and a dash. Submit the complete file atomically as `shards/catalog/v1/submissions/<author>/A-NNNN.<attempt>.tsv`.
3. Run `python3 tools/catalog_shards.py pending 12 --author two` for the next independent samples from author two, or use `sample A-NNNN --attempt N` for one. After inspection run `accept` or `reject` with the same shard and attempt, the actual `--reviewer`, and `--reason 'editorial disposition'`. For rejection, include the failed key and error category. Retain each rejected attempt and reread its entire shard. A fresh attempt samples the original failures again. Only a verified [accepted receipt](../shards/catalog/v1/reviews/) and matching [draft JSONL](../catalog/A/drafts/) complete this step.
4. Reconcile the groups shown by `python3 tools/catalog_identity.py list --bucket 1 3 --snapshot /tmp/catalog-alias-sample.json`. The bucket index is the SHA-256 of the first spelling modulo the number of buckets. For resumption, divide the same ready groups among the available local editors. Cover every bucket index from zero to the bucket count minus one and give each editor a distinct snapshot path. A reviewed TSV contains the group leader, approved numbered clusters and the reason. Use `1+3;2@*` to join claims 1 and 3 and extend claim 2 to all listed spellings. Use `@后` for a restricted spelling and `!2` to hold a claim. An optional slash separates the sense decisions from an explicit partition of reading owners. Record with `python3 tools/catalog_identity.py record --snapshot /tmp/catalog-alias-sample.json --input file.tsv --reviewer 'reviewer name'`. Receipts pin the claims. A fourth TSV field can identify a previous receipt digest being corrected.
5. If a band sample uncovers an error in an accepted attempt, the peer can run `python3 tools/catalog_shards.py withdraw A-NNNN --attempt N --reason 'failure including exact key' --reviewer 'reviewer name'` before allocation. The command archives the accepted payload and reopens that shard for a full reread. A retry can supply replacements for cached forms. The compiler replays both the rejected and accepted attempts.
6. To reproduce the lex database alone, run `python3 tools/build_release.py lex /tmp/journal-lex-v1.sqlite`. The full builder requires all 938 accepted shards, the reconciled source menus, allocations and transitions. An interrupted run must finish those stages before publishing a catalog binary.

After all 938 shards pass, clear the alias `list` and `conflicts` queues. Run `python3 tools/catalog_identity.py merge --out /tmp/journal-v1-candidate` to assemble a candidate. Freeze the additional band sample with `python3 tools/catalog_band_review.py freeze --source /tmp/journal-v1-candidate --reviewers PEER1 PEER2 PEER3`, using the real reviewers’ labels. Have each assigned peer sample and record findings against the candidate. Resolve any failed content before committing permanent allocations. The [release builder](../tools/build_release.py) verifies both clean builds in forward and reverse order. The [lookup check](../tools/check_release.py) exercises 回答, 学会 and the form index on the compiled bundle.

The continuation passed all 281 existing journal tests with the checkout's fixture environment, the journal typecheck and nine offline release checks. An independent verifier reopened the published lex binary read-only. All 30,000 ordered tuples matched the cut, SQLite integrity and foreign keys passed, and both control words used the binary primary-key index. A fresh lex build reproduced the published SHA-256. The successful catalog checks at this checkpoint cover partial source and fixture behavior. The real catalog binary, final ID map, transitions and full-bundle digest comparison await completion.
