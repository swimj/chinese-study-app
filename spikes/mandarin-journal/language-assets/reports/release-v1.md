# First release of the Mandarin Journal language assets

Release `v1` accounts for all **30,000** spellings in the frozen band A cut. **29,490** have catalog senses and **510** have an empty menu with a recorded reason. The catalog contains 23,441 reading IDs, 32,081 sense IDs and 42,300 ordered spelling–sense rows. Both databases and the manifest reproduced byte for byte from source commit `b7cc928278dd24f40ff9ac0e0c1e0b826628dee9`. [Release manifest](../releases/v1/manifest.json) · [Spelling menus and holds](../catalog/A/menus.jsonl)

## Release files

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| [catalog.sqlite](../catalog.sqlite) | 5,738,496 | `85a0a46c99708b9ceacd801bf6c4d0b17390d3ba0dfa8316f13badfdd3e7bf94` |
| [lex.sqlite](../lex.sqlite) | 1,572,864 | `d30ffe682c068a83d9bc993f54e3e86a181cb63806e4fbca549c7b521ad89dee` |
| [manifest.json](../releases/v1/manifest.json) | 109,269 | `4e491102df2603dc0d558098254d84ae5d884a6fd99c4f724b655505255cc39a` |

The top-level SQLite paths resolve into the [immutable bundle](../releases/v1/). The 510 empty menus comprise 96 `alias-uncertainty`, 78 `lexical-boundary`, 284 `open-construction` and 52 `uncertain-reading-or-meaning`. Each empty menu records its source key and the editor's reason. A direct draft hold can still acquire a verified equivalent card during alias reconciliation.

| Catalog source or registry file | Bytes |
| --- | ---: |
| [catalog/A/words.jsonl](../catalog/A/words.jsonl) | 10,403,020 |
| [catalog/A/menus.jsonl](../catalog/A/menus.jsonl) | 2,247,836 |
| [registry/allocations.jsonl](../registry/allocations.jsonl) | 5,973,288 |
| [registry/v1.json](../registry/v1.json) | 378 |
| [registry/transitions/seed-to-v1.jsonl](../registry/transitions/seed-to-v1.jsonl) | 11,137,275 |

The five canonical catalog and identity files total 29,761,797 bytes. Accepted draft JSONL occupies 9,539,344 bytes, initial and retry author submissions 4,224,139 bytes, and alias decisions 2,097,429 bytes.

All **9 archived reading IDs and 14 archived sense IDs** resolve under their original IDs. The seed spellings in the cut retain their historical menu order. The archived idiom outside the cut retains its IDs in the registry. Every old and new ID/revision occurs on its respective side of one transition. The seed-to-v1 map records 55,499 additions and 23 keeps. [Allocations](../registry/allocations.jsonl) · [Transition map](../registry/transitions/seed-to-v1.jsonl) · [Registry state](../registry/v1.json)

## Lex base

The cut contains 11,015 simplified-only spellings, 10,801 traditional-only spellings and 8,184 shared spellings, all in band A. Its maximum length is eight Han code points. The matcher recovered 2,429 of 3,121 exact boundaries (77.83%), compared with 22 (0.70%) for the bundled baseline. Both taps in 回答 and 学会 resolve to the intended word. The [first build report](first-build.md) records the remaining boundary errors.

Two fresh builds using SQLite 3.54.0 produced the same 1,572,864-byte [lex.sqlite](../releases/v1/lex.sqlite), SHA-256 `d30ffe682c068a83d9bc993f54e3e86a181cb63806e4fbca549c7b521ad89dee`. Verification reopened each build read-only, ran the SQLite checks and compared every form, rank, band, priority and source key to the [30k cut](../lex/candidates/30000.tsv).

An independent local reviewer compared every row with the frozen cut, checked all 938 ordered input hashes and observed primary-key access for exact binary membership. The production matcher backed by read-only SQLite returned 回答 at offsets [51, 53) and 学会 at [1, 3) on both characters in their original control passages. A trailing-space probe returned no row.

## Early drafts

The original cache verifier passed for 80 claims and 73 completed batches covering 2,336 forms. The coordinator read the entries, examples, pinyin, spelling restrictions and holds for every one of the 1,316 in-cut forms. The initial audit kept 1,293 drafts, regenerated 18 and dropped all claims on five forms with an editorial reason. The final shard reviews kept 1,274, regenerated 37 and dropped five. Run `python3 tools/catalog_progress.py` to reproduce those counts. The remaining 1,020 cached forms fall outside the cut. Each [audit receipt](../shards/catalog/v1/early-audit/) links the disposition to its exact input key and cache digest. For example, the retained meaning of 机制 as an institutional mechanism applies to 機制, while the manufacturing adjective “machine-made” can use 機製.

## Shard review and provenance

The continuation began with [PR #681](https://github.com/swimj/chinese-study-app/pull/681) at `5b90803e`. At that head, 370 shards covering 11,824 forms had received a peer decision. Of those, 367 shards covering 11,728 forms had passed. These totals count each form in a reviewed shard once. The peer reads the frozen random and risk forms and all prior failure keys on a retry.

| State at the start of the continuation | Shards (A prefix) |
| --- | --- |
| Accepted | 0001–0105, 0107, 0261, 0280–0289, 0291, 0314–0429, 0627–0720, 0722, 0901–0938 |
| Complete submissions awaiting a decision | 0108.1, 0290.2, 0292.1, 0293.1, 0294.1 |
| Rejected, awaiting a fresh attempt | 0106.2, 0721.2 |
| Awaiting a first draft | 0109–0260, 0262–0279, 0295–0313, 0430–0626, 0723–0900 |

Independent peers reassembled and sampled all five inherited submissions. Four passed. A-0293.1 was rejected because the example for 上場 contained the compositional phrase “previous game.” Its full reread follows the original rejection in the ledger.

| Measure | #681 head | Reset checkpoint | v1 |
| --- | ---: | ---: | ---: |
| Shards with a peer decision, of 938 | 370 | 720 | 938 |
| Forms in those shards, of 30,000 | 11,824 | 23,024 | 30,000 |
| Accepted shards, of 938 | 367 | 710 | 938 |
| Forms in accepted shards, of 30,000 | 11,728 | 22,704 | 30,000 |
| Accepted forms with no direct draft reading | 44 | 378 | 437 |
| Retained in-cut early drafts | 1,289 | 1,276 | 1,274 |
| Regenerated in-cut early drafts | 22 | 35 | 37 |
| Dropped in-cut early drafts | 5 | 5 | 5 |
| Alias receipts including superseded decisions | 703 | 3,390 | 6,777 |

The reset checkpoint was `2230eb84` on [PR #683](https://github.com/swimj/chinese-study-app/pull/683), stacked on `codex/journal-language-assets-v1`. At that point 188 shards needed a first submission, 32 needed a peer decision and eight needed a retry. The native resumption replayed the accepted, rejected and pending attempts before continuing. All three queues are now empty. The pool gained 7,296 accepted forms in the first 34 minutes 30 seconds of the resumption, about 12,690 forms per elapsed hour across three worker slots. That interval includes reviews of inherited submissions and concurrent alias work. The band sample and its retries followed.

The earlier continuation used ten local Claude Code authors (`claude-sonnet-5-5`, medium effort), additional Claude Code peers and alias reviewers, and three local `gpt-6.2-sol` workers. After the reset, three native Codex subagents (`gpt-6.2-sol`, medium effort) filled all available worker slots. Each authored its own shard queue, reviewed another queue and adjudicated a disjoint set of alias groups. The coordinator checkpointed accepted attempts and assigned permanent IDs. Three fresh native Codex peers (`gpt-6.2-sol`, medium effort) reviewed the frozen band sample and independently checked the compiled lex membership, ordered menus and identity transitions. Each receipt records its actual author or reviewer. Generation made no direct model API calls. CC-CEDICT supplied the headword list and paired spellings only. [Author roster](../shards/catalog/v1/authors.json) · [Peer receipts](../shards/catalog/v1/reviews/) · [Alias decisions](../shards/catalog/v1/aliases/)

| Native Codex worker | Accepted author submissions | Shard acceptances as peer | Alias decisions recorded | Additional band menus judged |
| --- | ---: | ---: | ---: | ---: |
| native-zero | 72 | 72 | 1,221 | 0 |
| native-one | 73 | 76 | 935 | 0 |
| native-two | 64 | 80 | 1,231 | 0 |
| verify_lex (gpt-6.2-sol) | 0 | 0 | 0 | 6 |
| verify_menus (gpt-6.2-sol) | 0 | 2 | 0 | 5 |
| verify_registry (gpt-6.2-sol) | 0 | 0 | 0 | 5 |

The shard review covered 1,876 distinct first-attempt sample keys. 267 first attempts required a reread, including withdrawn acceptances. The ledger contains 302 rejected attempts across all retries. Alias reconciliation finished with 6,768 current adjudications.

## Band A spot check

Peers examined 16 additional spelling menus after alias reconciliation. The frozen sample covers shared, simplified and traditional spellings, empty menus and the largest remaining menus. Each rate counts sampled spellings with at least one error in the named category. The same spelling can contribute to multiple categories. [Frozen sample](../shards/catalog/v1/band-sample/input.json) · [Findings](../shards/catalog/v1/band-sample/findings/) · [Band acceptance](../shards/catalog/v1/band-review.json)

| Error category | First review | Released menus |
| --- | ---: | ---: |
| Wrong sense | 2/16 (12.50%) | 0/16 (0.00%) |
| Wrong reading | 1/16 (6.25%) | 0/16 (0.00%) |
| Wrong gloss | 1/16 (6.25%) | 0/16 (0.00%) |

The first 片子 menu used piànzi for mainland film and X-ray examples and conflated X-ray film with a generic sheet. The corrected menu uses piānzi and gives each meaning its own example. The first 态 menu was empty because the draft treated the form as bound. The new card shows the independent technical noun tài in a sentence about the energy levels of an atom. The same 16 frozen keys passed re-review.

A retry also removed a productive 来 + 得 example from 来得 and kept its conventional comparative use. Another retry receipt flagged an omitted chime sense of 叮 even though the existing insect-bite card was accurate. The ledger preserves that verdict. The final peer accepted the insect and chime cards on their own evidence.

## Verify or reproduce v1

From this directory, with Python linked to SQLite 3.54.0, run the following commands. The verifier regenerates the canonical catalog and permanent IDs in opposite shard arrival orders, compiles both bundles, checks SQLite integrity and foreign keys, and compares all 30,000 ordered lookup results and the published files.

```sh
python3 tools/build_release.py verify releases/v1
python3 tools/check_release.py
python3 tools/test_catalog_release.py
```

To reproduce the published files from their source revision alone, check out the manifest's `sourceRevision` in a clean worktree, enter `spikes/mandarin-journal/language-assets/`, and build to a new directory. The explicit source revision supplies the pin that was recorded after the source commit.

```sh
python3 tools/build_release.py build /tmp/journal-language-v1 --source-revision "$(git rev-parse HEAD)"
```

The controls returned huídá for 回答 (verb “answer” and noun “reply”) and xuéhuì for 学会 (“learn how to” and “learned society”). SQLite used the composite primary key of `form_senses` to retrieve each menu in order and primary keys for the reading and sense joins. Offline release checks cover the prior seed, retries, outside-cut draft exclusion, restricted spellings, empty menus, and historical split, merge, retirement and reorder fixtures.

Journal typechecking passed. With the checkout's fixture, 272 of 281 existing journal tests passed in this session. Seven listener tests failed with `EPERM` when the sandbox denied binding to 127.0.0.1. Two enclosing tests consequently failed. All 281 tests passed at the reset checkpoint. This release changes only the offline language assets. Runtime wiring, boundary repair and phase 4 passage measurement remain separate work.
