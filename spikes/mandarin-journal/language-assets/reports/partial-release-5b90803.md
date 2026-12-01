# Reproducing the partial catalog from 5b90803

The [partial release](../releases/v1-partial-5b90803/manifest.json) packages the frozen 30,000-form lex cut and the catalog claims ready at source commit `5b90803e5d077da2e21e970ee13dddd01adac5b2`. For journal installation and release selection, see the [journal runbook](../../RUNBOOK.md).

The builder replays 367 accepted shards containing 11,728 draft spellings. It accepts a group once all its in-cut drafts are present and either it needs no alias review or the recorded decision matches the current claims. It preserves the reviewed form restrictions and reading owners, the original examples and all seed IDs. That leaves 7,774 spellings with a menu containing one or more of the 9,939 senses. The remaining 22,226 spellings participate in segmentation. The manifest gives counts for editorial holds and spellings outside the partial catalog.

Each added reading or sense ID starts with `v1-partial-5b90803/`. The release’s [ID registry](../releases/v1-partial-5b90803/registry/state.json) pins its allocations and its transition map from seed. A later publisher can use the [canonical payloads](../releases/v1-partial-5b90803/words.jsonl) and their source references to match these IDs and record its decisions explicitly.

## Verify the installed bytes

Use Python 3 with SQLite 3.54.0. Run from the repository root. This procedure also works after the catalog authoring branch advances. It extracts the historical source in a temporary directory and verifies the installed bundle against a fresh build there.

```sh
partial_assets=spikes/mandarin-journal/language-assets
partial_src=$(mktemp -d)
git archive 5b90803e5d077da2e21e970ee13dddd01adac5b2 "$partial_assets" | tar -x -C "$partial_src"
cp "$partial_assets/tools/build_partial_release.py" "$partial_src/$partial_assets/tools/"
python3 -B "$partial_src/$partial_assets/tools/build_partial_release.py" verify \
  "$PWD/$partial_assets/releases/v1-partial-5b90803"
```

To emit the bundle in a fresh directory, use `build` and an unused output path in place of `verify` and the installed path. The builder checks the exact digest of the inputs, resulting catalog payloads and SQLite binaries before publishing that directory. It compares every compiled form and ordered menu with its source and checks SQLite integrity and foreign keys.
