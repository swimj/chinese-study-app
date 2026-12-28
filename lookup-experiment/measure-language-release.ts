// Run from the journal with node lookup-experiment/measure-language-release.ts
// [language-assets directory] [release id, default latest]. Uses an empty journal.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openReaderCatalog } from '../src/reading/reader-catalog.ts';
import type { LookupInput } from '../src/reading/reader-dictionary.ts';
import { openLanguageRelease } from '../src/reading/reader-language-release.ts';
import { createLookupService } from '../src/reading/reader-lookup-service.ts';

const assets = process.argv[2];
const releaseId = process.argv[3] ?? 'latest';
if (releaseId === 'seed') throw new Error('Choose a generated release for comparison with seed');
const sample = fileURLToPath(new URL('./reader-dictionary.sample.u8', import.meta.url));
const passages = readFileSync(new URL('../design/segmentation-pilot/raw.tsv', import.meta.url), 'utf8');
const taps: LookupInput[] = [];
for (const line of passages.trimEnd().split('\n').slice(1)) {
  const [, , text] = line.split('\t');
  for (const match of text.matchAll(/\p{Script=Han}/gu)) {
    taps.push({ kind: 'tap', text, start: match.index, end: match.index + match[0].length });
  }
}

const folder = mkdtempSync(join(tmpdir(), 'journal-release-timings-'));
function open(id: string) {
  const release = openLanguageRelease(id, assets);
  const catalog = openReaderCatalog(join(folder, 'empty.sqlite'), release);
  catalog.snapshot();
  const reader = createLookupService({ release, catalogSnapshot: catalog.snapshot,
    dictionaryPath: sample, decisionEnabled: false, contextEnabled: false });
  return { release, catalog, reader };
}
function p95(values: number[]) {
  return values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
}
async function measure(id: string) {
  const opens: number[] = [];
  for (let i = 0; i < 65; i++) {
    const started = performance.now();
    const { release } = open(id);
    const elapsed = performance.now() - started;
    release.close();
    if (i >= 5) opens.push(elapsed);
  }
  const { release, reader, catalog } = open(id);
  try {
    const timings: number[] = [];
    for (const tap of taps) {
      const started = performance.now();
      await reader.lookup(tap);
      timings.push(performance.now() - started);
    }
    return { ...release.identity, ...catalog.summary(), opens: opens.length, taps: timings.length,
      openP95Ms: p95(opens), lookupP95Ms: p95(timings) };
  } finally {
    release.close();
  }
}
try {
  const seed = await measure('seed');
  const generated = await measure(releaseId);
  console.log(JSON.stringify({ seed, generated, extraOpenP95Ms: generated.openP95Ms - seed.openP95Ms,
    extraLookupP95Ms: generated.lookupP95Ms - seed.lookupP95Ms }, null, 2));
} finally {
  rmSync(folder, { recursive: true, force: true });
}
