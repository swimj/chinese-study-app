# Mandarin Journal language assets

Release `v1` contains a segmentation lexicon of 30,000 Mandarin spellings for exact membership lookup and an indexed word catalog of senses for those spellings. The public release distributes two archives. The language bundle contains both SQLite databases and their sources and review records. The registry snapshot contains the allocation history for reading and sense IDs. The Git manifest pins both archives and each extracted file by SHA-256. [GitHub Release](https://github.com/swimj/chinese-study-app/releases/tag/journal-language-assets-v1) · [v1 manifest](releases/v1/manifest.json) · [CC-CEDICT attribution](releases/v1/NOTICE.md) · [CC BY-SA 4.0](releases/v1/LICENSE.txt)

## Fetch and verify a release

From `spikes/mandarin-journal/language-assets/` on macOS or Linux, run the command below with Python 3. The download is public and requires no credentials.

```sh
python3 tools/fetch_release.py v1
```

The tool checks each archive’s byte length, SHA-256 and members, then installs both under the ignored `.cache/v1/`. An existing v1 cache can fetch just the registry snapshot. Open `.cache/v1/releases/v1/lex.sqlite` to check membership in the segmentation lexicon and `.cache/v1/releases/v1/catalog.sqlite` for sense menus from the word catalog. The cache also contains the headword projection, candidate lists, evaluations, shards, review receipts, seed catalog, and historical build reports in their original paths. Start with `.cache/v1/reports/release-v1.md` for coverage and `.cache/v1/reports/first-build.md` for the cut comparison.

Run the same command again to verify both cached archives and their files offline. A changed or missing file produces an error with its path. The following command downloads a fresh copy and replaces this release's cache.

```sh
python3 tools/fetch_release.py v1 --repair
```

## Identity across releases

Git holds a state file for each generated release and a JSONL transition map for each parent-to-child step. The state records the release and parent IDs, the map digest and the highest allocated reading and sense numbers. A shared ID keeps its identity across revisions. A fresh ID is an implicit addition. Write a row only when an old ID is replaced, split, merged or retired. All nine seed readings and 14 seed senses survive in v1, so its tracked transition map is empty.

The fetched `.cache/v1/registry/allocations.jsonl` records the first release and payload reference for every issued reading and sense ID. Future allocations start above the parent’s high-water marks and retain the full issuance history, including retired IDs. The v1 snapshot also archives the exact identity inputs named by the original compiler’s source hashes. The manifest’s `idMap` and `transitionMap` pins select the compact files used by the reader.

For a regeneration based on v1, collect all new IDs needed for the child release in one JSONL request file, in canonical merge order. Each request names an entity (`word` or `sense`) and its `firstPayloadRef`. Run the allocator once for the whole release. It reads the pinned parent ledger and prints the new allocation rows. Append these to the parent ledger in the child’s staging directory.

```sh
python3 tools/release_identity.py allocate v1 v2 requests.jsonl
```

The packager compares the child catalog, cumulative ledger, counters and sparse map with the parent. Each disappearing ID needs one matching change, and every new ID must have a fresh allocation at revision 1. Use `python3 tools/release_identity.py verify <id>` to repeat that check with the parent and child releases fetched.

## Rebuild and check v1

Use Python linked to SQLite **3.54.0** for the byte-for-byte rebuild. Check the version with `python3 -c 'import sqlite3; print(sqlite3.sqlite_version)'`. Run these checks from the same directory.

```sh
python3 tools/build_release.py verify
python3 tools/check_release.py
python3 tools/test_catalog_release.py
python3 tools/test_release_identity.py
python3 tools/test_fetch_release.py
```

Verification replays the accepted and rejected attempts, merges the source and identity files in two shard orders, and checks all 30,000 menus. Both orders must reproduce the archived databases and the compilation fields of the manifest. The v1 entry points run the byte-pinned compiler in a temporary directory with the fetched bundle, the original registry inputs from the snapshot, and the briefs from Git. For a fresh pair of databases and the compiler's original manifest, `python3 tools/build_release.py build` writes to `.cache/build/v1/release/`.

To regenerate the tracked state and sparse map for comparison, run `python3 tools/catalog_identity.py merge`. The candidate files, full ledger and catalog sources go to `.cache/build/v1/sources/`.

## Package and publish a release

Use a new release ID for changed data. Start with the compiler's manifest in `releases/<id>/manifest.json`, its matching `NOTICE.md` and `LICENSE.txt` beside it, and the reviewed data staged under `.cache/<id>/`. Preserve the relative paths recorded by the compiler, including `releases/<id>/{lex,catalog}.sqlite`. Stage the cumulative allocation ledger under `.cache/<id>/registry/allocations.jsonl`. The packager puts that directory’s contents in the registry snapshot and the other payload files in the language bundle. Both archives include the release’s attribution and license from Git.

1. Run `python3 tools/package_release.py <id>`. It writes `mandarin-journal-language-assets-<id>.zip` and `mandarin-journal-language-registry-<id>.zip` in `.cache/packages/`. The manifest pins each asset’s URL, size, archive SHA-256 and member digests. Each previously pinned asset must repack byte for byte. The v1 archives were packaged with Python 3.9.6 and zlib 1.2.12.
2. Review and commit the manifest, license, attribution, and the associated tools and identity records. Push the commit so GitHub can tag it.
3. From an account with release-write access to this repository, use the release ID and the pushed commit to create the tag and upload both archives.

   ```sh
   id=v2  # Use the new release ID.
   gh release create "journal-language-assets-$id" ".cache/packages/mandarin-journal-language-assets-$id.zip" \
     ".cache/packages/mandarin-journal-language-registry-$id.zip" \
     --repo swimj/chinese-study-app --target "$(git rev-parse HEAD)" --latest=false \
     --title "Mandarin Journal language assets $id" \
     --notes "Both archives include CC-CEDICT attribution and the CC BY-SA 4.0 license."
   ```

4. From a clean checkout of that commit, run the fetch command for the new ID and the corresponding build checks.

<a id="reproduce-and-resume-the-lex-build"></a>

## Reproduce and resume the segmentation lexicon build

Run these commands here with the Node version used by the journal. Data paths in the steps below are relative to the selected cache. The Node tools and v1 Python builder default to `.cache/v1/`. To experiment with a copy of the published evidence, copy the data into a fresh directory and select it for the current shell.

```sh
cp -R .cache/v1 .cache/lex-work
export JOURNAL_LANGUAGE_RELEASE=lex-work
```

The coordinator freezes inputs and accepts attempts in that cache. Evaluation records the scorer's source hash, so a run with a revised tool records its new hash.

1. Reproduce the pinned projection with `node tools/project-lex.mjs /path/to/cedict_ts.u8`. The source digest, row counts, eligible forms, immutable shard inputs and brief digest are in the cached `shards/lex/manifest.json`. See the [credits](releases/v1/NOTICE.md).
2. Give a local author the [banding brief](briefs/lex-band-v1.md) and a disjoint list of missing shard IDs. Numbered input blocks are in `shards/lex/inputs/NNNN.tsv`. Write the completed codes for a whole attempt to `../.local/asset-build/submitted/NNNN.WORKER.txt`, using a temporary file and rename. For a rejected attempt, reread the whole shard and use `.r2.txt`, `.r3.txt` and so on.
3. For coordinator review, run `node tools/review-lex.mjs sample NNNN.WORKER.txt`. Inspect the six random forms, two risk cases and any prior failures. Run the same command with `accept` or `reject`, the filename and a quoted editorial verdict. To withdraw an acceptance after discovering a specific error, use `revoke FILENAME FORM "reason"`. The prior receipt remains in the rejected ledger.
4. For parallel peer review, each worker on the segmentation lexicon can run `node tools/peer-review.mjs list WORKER MIN_ID MAX_ID COUNT`. Read all displayed samples and record verdicts with `node tools/peer-review.mjs record WORKER accept FILE1,FILE2 "reason"` or `reject FILE "specific failure"`. The coordinator runs `node tools/peer-review.mjs merge WORKER` to verify each reviewed digest and promote peer decisions. Authors use `node tools/peer-review.mjs revisions WORKER` to find their required rereads.
5. Run `node tools/merge-lex.mjs --verify-partial` to verify accepted attempts against the frozen inputs and parent receipts. `node tools/status.mjs` counts progress. The release manifest pins the accepted directories. An unaccepted private submission missing after an interruption can be regenerated from its immutable input. The bundle preserves the compact codes, expanded rows and review receipts.
6. After all 769 shards pass, run `node tools/merge-lex.mjs`. It writes the ranked 20k/30k/40k membership lists, hashes, script and band counts, and 24 samples per band in `lex/candidates/`. Rebuild with `--reverse` and compare file digests. Review those samples, retaining the failed forms and rerunning their owning shards before scoring. Store the sample and candidate-manifest SHA-256 digests, the 24 reviewed forms per band, reviewer, time and all five dispositions in `band-review.json`.
7. Run `node tools/evaluate-lex.mjs 30000` after freezing the lists. This runs the actual reader matcher on 3,121 taps and the positive and negative controls. `--baseline` can verify the pilot and bundled arm independently. The full comparison writes the score, available cuts, selected cut and newly wrong tap records in `lex/evaluation/`. Run `node tools/explain-boundaries.mjs` to group newly wrong taps by distinct occurrence, including cut membership and the source of each gold form. Inspect each occurrence against the gold annotations. The first run recorded a null selected cut. The product owner subsequently selected the 30k list for v1.

## Pipeline early catalog work

Run `node tools/claim-early.mjs 8` to claim up to eight additional jobs of at most 32 forms from accepted band A. Give each job's requests and the [generation brief](briefs/catalog-v1.md) to its local author. The brief, schema and model policy contribute to the draft cache key. For each key, the claim records which attempt the coordinator accepted during the segmentation lexicon build.

Write the complete UTF-8 JSONL attempt atomically to `../.local/asset-build/catalog/batch-NNNN.WORKER.jsonl`. Inspect `node tools/check-catalog.mjs sample FILENAME`, then use `cache FILENAME "verdict"` or `reject FILENAME "reason"` with the same tool. The accepted draft contains generation rows and a receipt with the sampled keys. On a retry, include the attempt suffix before the extension. Final catalog assembly must check current cut membership and generation inputs again.

Run `node tools/verify-cache.mjs` to verify all claims and cached outputs from the fetched files. The cache may contain forms outside the eventual cut. A held spelling retains its grade from the segmentation lexicon build. Catalog examples and glosses come from the authoring agent's own linguistic knowledge. This build uses the fixture and checked-in pilot data for evaluation.

### Within-band A priority

Before scoring any candidate list, the coordinator audited 43,264 accepted spellings. Of 10,135 A rows, nearly all carried high priority. That would leave the cuts largely to the hash tie-break. The [priority brief](briefs/a-priority-v1.md) gives high, normal and low concrete anchors. Original A membership and the eligibility rule for early drafting are preserved.

Shards 0225 onward use the anchors when first classified. For 0001–0224, `node tools/priority.mjs prepare` freezes the accepted A forms in 56 groups of four original shards. A local reader supplies only the priority field. The coordinator runs `node tools/priority.mjs sample FILENAME` and `accept FILENAME "reason"` or `reject FILENAME "reason"`. The merge verifies complete A coverage for each group and appends its attempt to the source key. The original decisions remain available for audit.

The cached `shards/lex/run.json` records original shard owners and worker settings. A targeted `node tools/paired-boundary-audit.mjs` checks the direct written counterparts of confirmed open-boundary errors. Reread inconsistent pairs against both source spellings, retaining independently justified differences with their reason and attempt. The cached `reports/throughput.md` covers the first 20 accepted catalog jobs.
