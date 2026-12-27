#!/bin/sh
# Run from spikes/mandarin-journal. No Railway access or provider keys.
set -eu
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
node --input-type=module - "$context" <<'JS'
import { stage } from './experiments/build.ts';
stage(process.argv[2], { experiment: 'lookup', revision: '0'.repeat(40), nonce: crypto.randomUUID() });
JS
docker build --network none -t mandarin-experiment-test "$context"
docker run --network none --rm -v "$PWD/experiments/stand-in.mjs:/stand-in.mjs:ro" \
  mandarin-experiment-test node --no-experimental-sqlite --import=/stand-in.mjs worker.mjs > "$context/output"
node --input-type=module - "$context" <<'JS'
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { collect, saveResults } from './experiments/results.ts';
const path = process.argv[2];
const run = JSON.parse(readFileSync(path + '/run.json'));
const rows = collect(run, 'offline', readFileSync(path + '/output', 'utf8').split('\n'));
assert.equal(rows.length, 264);
assert.deepEqual(rows.filter(r => r.error).map(r => r.error), ['HTTP 503', 'Decision timed out']);
saveResults(path, run, rows);
console.log('Offline container passed both panels, including the HTTP error and timeout.');
JS
