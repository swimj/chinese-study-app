# Mandarin Journal language assets

Release `v1` contains the frozen 30,000-form lexicon and its word catalog. Use [lex.sqlite](lex.sqlite) for exact membership and [catalog.sqlite](catalog.sqlite) for ordered sense lookups. The [release manifest](releases/v1/manifest.json) pins the source revision, stable registry, transitions and database digests.

Run `python3 tools/build_release.py verify releases/v1` here with SQLite 3.54.0 to rebuild both databases and verify all 30,000 menus. The [release report](reports/release-v1.md) gives the coverage, spot-check results and reproduction commands. The [first build report](reports/first-build.md) preserves the comparative boundary scores and initial draft-cache evidence.

## Reproduce and resume the lex build

Run these commands here with the Node version used by the journal. The coordinator alone changes frozen manifests, accepts attempts, and commits checkpoints.

1. Reproduce the pinned projection with `node tools/project-lex.mjs /path/to/cedict_ts.u8`. The source digest, row counts, eligible forms, immutable shard inputs and brief digest are in [the lex manifest](shards/lex/manifest.json). See the [credits](sources/NOTICE.md).
2. Give a local author the [banding brief](briefs/lex-band-v1.md) and a disjoint list of missing shard IDs. Numbered input blocks are in `shards/lex/inputs/NNNN.tsv`. Write the completed codes for a whole attempt to `../.local/asset-build/submitted/NNNN.WORKER.txt`, using a temporary file and rename. For a rejected attempt, reread the whole shard and use `.r2.txt`, `.r3.txt` and so on.
3. For coordinator review, run `node tools/review-lex.mjs sample NNNN.WORKER.txt`. Inspect the six random forms, two risk cases and any prior failures. Run the same command with `accept` or `reject`, the filename and a quoted editorial verdict. To withdraw an acceptance after discovering a specific error, use `revoke FILENAME FORM "reason"`. The prior receipt remains in the rejected ledger.
4. For parallel peer review, each lex worker can run `node tools/peer-review.mjs list WORKER MIN_ID MAX_ID COUNT`. Read all displayed samples and record verdicts with `node tools/peer-review.mjs record WORKER accept FILE1,FILE2 "reason"` or `reject FILE "specific failure"`. The coordinator runs `node tools/peer-review.mjs merge WORKER` to verify each reviewed digest and promote peer decisions. Authors use `node tools/peer-review.mjs revisions WORKER` to find their required rereads.
5. Run `node tools/merge-lex.mjs --verify-partial` to verify accepted attempts against the frozen inputs and parent receipts. `node tools/status.mjs` counts progress. Accepted directories are authoritative across checkouts. An unaccepted private submission missing after an interruption can be regenerated from its immutable input. The accepted compact codes, expanded rows and review receipts are all checked in.
6. After all 769 shards pass, run `node tools/merge-lex.mjs`. It writes the ranked 20k/30k/40k membership lists, hashes, script and band counts, and 24 samples per band in `lex/candidates/`. Rebuild with `--reverse` and compare file digests. Review those samples, retaining the failed forms and rerunning their owning shards before scoring. Store the sample and candidate-manifest SHA-256 digests, the 24 reviewed forms per band, reviewer, time and all five dispositions in `band-review.json`.
7. Run `node tools/evaluate-lex.mjs 30000` after freezing the lists. This runs the actual reader matcher on 3,121 taps and the positive and negative controls. `--baseline` can verify the pilot and bundled arm independently. The full comparison writes the score, available cuts, selected cut and newly wrong tap records in `lex/evaluation/`. Run `node tools/explain-boundaries.mjs` to group newly wrong taps by distinct occurrence, including cut membership and the source of each gold form. Inspect each occurrence against the gold annotations. The first run recorded a null selected cut. The product owner subsequently selected the 30k list for v1.

## Pipeline early catalog work

Run `node tools/claim-early.mjs 8` to claim up to eight additional jobs of at most 32 forms from accepted band A. Give each job's requests and the [generation brief](briefs/catalog-v1.md) to its local author. The brief, schema and model policy contribute to the draft cache key. Each claim records the accepted lex attempt for each key.

Write the complete UTF-8 JSONL attempt atomically to `../.local/asset-build/catalog/batch-NNNN.WORKER.jsonl`. Inspect `node tools/check-catalog.mjs sample FILENAME`, then use `cache FILENAME "verdict"` or `reject FILENAME "reason"` with the same tool. The accepted draft contains generation rows and a receipt with the sampled keys. On a retry, include the attempt suffix before the extension. Final catalog assembly must check current cut membership and generation inputs again.

Run `node tools/verify-cache.mjs` to verify all claims and cached outputs from the checked-in files. The cache may contain forms outside the eventual cut. A held spelling retains its lex grade. Catalog examples and glosses come from the authoring agent's own linguistic knowledge. This build uses the fixture and checked-in pilot data for evaluation.

### Within-band A priority

Before scoring any candidate list, the coordinator audited 43,264 accepted spellings. Of 10,135 A rows, nearly all carried high priority. That would leave the cuts largely to the hash tie-break. The [priority brief](briefs/a-priority-v1.md) gives high, normal and low concrete anchors. Original A membership and the eligibility rule for early drafting are preserved.

Shards 0225 onward use the anchors when first classified. For 0001–0224, `node tools/priority.mjs prepare` freezes the accepted A forms in 56 groups of four original shards. A local reader supplies only the priority field. The coordinator runs `node tools/priority.mjs sample FILENAME` and `accept FILENAME "reason"` or `reject FILENAME "reason"`. The merge verifies complete A coverage for each group and appends its attempt to the source key. The original decisions remain available for audit.

The [run manifest](shards/lex/run.json) records original shard owners and worker settings. A targeted `node tools/paired-boundary-audit.mjs` checks the direct written counterparts of confirmed open-boundary errors. Reread inconsistent pairs against both source spellings, retaining independently justified differences with their reason and attempt. The [measured throughput](reports/throughput.md) covers the first 20 accepted catalog jobs.
