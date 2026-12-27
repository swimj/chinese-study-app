#!/bin/sh
# Run from spikes/mandarin-journal. No Railway access or provider keys.
set -eu
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
sh experiments/stand-in-cert.sh "$context/stand-in.pem"
mkdir "$context/build"
for experiment in lookup lookup-timing lookup-candidates; do
  node --input-type=module - "$context/build" "$experiment" <<'JS'
import { stage } from './experiments/build.ts';
stage(process.argv[2], { experiment: process.argv[3], revision: '0'.repeat(40), nonce: crypto.randomUUID() });
JS
  docker build --network none -t mandarin-experiment-test "$context/build"
  docker run --network none --rm -v "$PWD/experiments/stand-in.mjs:/stand-in.mjs:ro" \
    -v "$context/stand-in.pem:/experiment/stand-in.pem:ro" \
    mandarin-experiment-test node --no-experimental-sqlite --import=/stand-in.mjs worker.mjs > "$context/output"
  node --input-type=module - "$context" <<'JS'
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { collect, saveResults } from './experiments/results.ts';
const path = process.argv[2];
const run = JSON.parse(readFileSync(path + '/build/run.json'));
const rows = collect(run, 'offline', readFileSync(path + '/output', 'utf8').split('\n'));
const original = run.experiment === 'lookup';
assert.equal(rows.length, { lookup: 264, 'lookup-timing': 132, 'lookup-candidates': 462 }[run.experiment]);
assert.deepEqual(rows.filter(r => r.error).map(r => r.error),
  run.experiment === 'lookup-timing' ? ['HTTP 503'] : ['HTTP 503', 'Decision timed out']);
if (!original) assert.ok(rows[1].elapsedMs > 1200 && rows[1].timing.setupMs !== null);
saveResults(path, run, rows);
console.log('Offline container passed ' + run.experiment + ' with ' + rows.length + ' attempts.');
JS
done
