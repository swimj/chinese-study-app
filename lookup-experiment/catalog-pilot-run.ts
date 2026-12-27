import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createReaderCatalog } from '../src/reading/reader-catalog.ts';
import { readerDecisionPolicy } from '../src/reading/reader-decision.ts';
import { validFocus } from '../src/reading/reader-lookup-input.ts';
import { createLookupService } from '../src/reading/reader-lookup-service.ts';
import { presentationFlags, readPresentation } from './decision-presentation-args.ts';

const { positionals: [output, ...extra], values, tokens } = parseArgs({ allowPositionals: true, tokens: true,
  options: { ...presentationFlags, resume: { type: 'boolean' }, extension: { type: 'boolean' } } });
const flags = tokens.filter(token => token.kind === 'option').map(token => token.name);
if (!output || extra.length || new Set(flags).size !== flags.length) {
  throw new Error('Usage: catalog-pilot-run.ts OUTPUT.jsonl [--window paragraph|sentence|clause] [--format fields|named|inline] [--extension] [--resume]');
}
const presentation = readPresentation(values);
const resume = values.resume;
const sample = values.extension ? 'extension/' : '';
if (!process.env.OPENROUTER_API_KEY || process.env.JOURNAL_DEMO === '1') {
  throw new Error('A real decision run requires OPENROUTER_API_KEY with JOURNAL_DEMO disabled');
}

const here = (name: string) => new URL(name, import.meta.url);
const data = (name: string) => here('../design/word-catalog-pilot/' + name);
const read = (file: URL) => readFileSync(file, 'utf8');
function parseLines<T>(raw: string, schema: z.ZodType<T>) {
  return raw.trimEnd().split('\n').map(line => schema.parse(JSON.parse(line)));
}

const input = {
  passages: read(data(sample + 'passages.jsonl')),
  taps: read(data(sample + 'taps.jsonl')),
  pilot: read(data('generation.jsonl')),
  seed: read(here('sense-catalog.sample.json')),
};
const nonempty = z.string().min(1);
const passageRows = parseLines(input.passages, z.object({ id: nonempty, text: nonempty }));
const passages = new Map(passageRows.map(p => [p.id, p.text]));
if (passages.size !== passageRows.length) throw new Error('Duplicate passage ID');
const tapRows = parseLines(input.taps, z.object({
  id: nonempty, passageId: nonempty, cohort: z.enum(['natural', 'challenge']),
  kind: z.enum(['tap', 'selection']).default('tap'), start: z.int().nonnegative(), end: z.int().positive(),
}));
const taps = tapRows.map(tap => {
  const text = passages.get(tap.passageId);
  if (!text || !validFocus({ ...tap, text })) throw new Error('Invalid occurrence: ' + tap.id);
  return { ...tap, text };
});
if (new Set(taps.map(t => t.id)).size !== taps.length) throw new Error('Duplicate tap ID');

// Only reading, label, notes and sense identity enter the live decision. The pilot
// can also restrict a sense to specific spellings of its parent reading.
const sense = z.object({ senseId: nonempty, label: nonempty, notes: z.array(nonempty).optional(),
  forms: z.array(nonempty).nonempty().optional() });
const entry = z.object({ wordId: nonempty, pinyin: nonempty, forms: z.array(nonempty).nonempty(),
  senses: z.array(sense).nonempty() });
const restrictions = new Map<string, Set<string>>();
const entries = parseLines(input.pilot, z.object({ entries: z.array(entry) })).flatMap(row => row.entries);
const inventory = createReaderCatalog(entries.map(word => ({
  ...word, senses: word.senses.map(({ forms, ...card }) => {
    if (forms) {
      if (forms.some(f => !word.forms.includes(f))) throw new Error('Unlisted spelling of ' + card.senseId);
      restrictions.set(card.senseId, new Set(forms));
    }
    return card;
  }),
})));
const pilotSenses = (form: string) => inventory.sensesFor(form).filter(card => {
  const forms = restrictions.get(card.senseId);
  return !forms || forms.has(form);
});
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const snapshots = {
  seed: createReaderCatalog(JSON.parse(input.seed)),
  pilot: { hash: sha(input.pilot), forms: [...inventory.forms].filter(f => pilotSenses(f).length), sensesFor: pilotSenses },
};
const dictionary = here('reader-dictionary.sample.u8');
function service(arm: keyof typeof snapshots) {
  // Run through the actual lookup route. Its would-be Sol calls stop at
  // context-offline; no journal, dictionary overrides, authored answers or growth.
  return createLookupService({ catalogSnapshot: () => snapshots[arm], dictionaryPath: fileURLToPath(dictionary),
    decisionEnabled: true, contextEnabled: false, decisionPresentation: presentation });
}
const services = { seed: service('seed'), pilot: service('pilot') };
const arms = ['seed', 'pilot'] as const;
const jobs = taps.flatMap(tap => arms.map(arm => ({ tap, arm })));

// Preserve completed attempts (including timeouts) only for exactly the same
// fixtures, policy and implementation. A repeat measurement uses a new filename.
const protocol = ['catalog-pilot-run.ts', 'decision-provider.ts', 'decision-questions.ts', '../src/reading/reader-decision.ts',
  '../src/reading/reader-lookup-service.ts', '../src/reading/reader-dictionary.ts', '../src/reading/reader-catalog.ts', '../src/reading/cc-cedict.ts'];
const runHash = sha(JSON.stringify([...Object.values(input), read(dictionary), readerDecisionPolicy, presentation,
  ...protocol.map(file => sha(read(here(file))))]));
const key = (tapId: string, arm: string) => JSON.stringify([tapId, arm]);
const remaining = new Map(jobs.map(j => [key(j.tap.id, j.arm), j]));
const lock = output + '.lock';
writeFileSync(lock, String(process.pid) + '\n', { flag: 'wx' });
try {
  if (resume) {
    const old = readFileSync(output, 'utf8');
    if (old && !old.endsWith('\n')) throw new Error('Partial trailing JSONL row; inspect the output before resuming');
    for (const line of old.trimEnd().split('\n').filter(Boolean)) {
      const row = JSON.parse(line);
      if (row.runHash !== runHash || !remaining.delete(key(row.tapId, row.arm))) {
        throw new Error('Incompatible, unrecognized or duplicate row in ' + output);
      }
    }
  }
  const fd = openSync(output, resume ? 'a' : 'wx', 0o600);
  try {
    const queue = remaining.values();
    async function worker() {
      for (const { tap, arm } of queue) {
        const at = new Date().toISOString();
        const result = await services[arm].lookup({ kind: tap.kind, text: tap.text, start: tap.start, end: tap.end });
        const { localSpan, localReason, calls, candidates, selectedSenseId, steps } = result.evidence;
        const decision = calls.find(c => c.stage === 'decision') ?? null;
        if (result.route === 'unavailable' ? !steps.includes('context-offline') :
            result.route !== 'catalog' && result.route !== 'dictionary') throw new Error('Unexpected route ' + result.route);
        const route = result.route === 'unavailable' ? 'sol' : result.route;
        const cause = route !== 'sol' ? null : !decision ? 'no-candidate' :
          decision.outcome === 'error' ? 'failure' : decision.outcome;
        const card = result.answer ? { senseId: selectedSenseId, pinyin: result.answer.pinyin, label: result.answer.gloss } : null;
        appendFileSync(fd, JSON.stringify({ tapId: tap.id, cohort: tap.cohort, arm, at, runHash, presentation, localSpan, localReason,
          candidateSenseIds: candidates.map(c => c.senseId), decision, route, cause, card }) + '\n');
      }
    }
    // Settle all in-flight writes before closing the descriptor after an exception.
    const workers = await Promise.allSettled([worker(), worker()]);
    for (const w of workers) if (w.status === 'rejected') throw w.reason;
    console.log('Recorded ' + remaining.size + ' attempts (' + jobs.length + ' total).');
  } finally {
    closeSync(fd);
  }
} finally {
  unlinkSync(lock);
}
