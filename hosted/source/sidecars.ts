import { z } from 'zod';
import { validateJpeg } from '../../src/storage/attachments.ts';
import { decisionRelease, inspectCatalog } from '../../src/reading/reader-catalog.ts';
import { lookupEvidence } from '../../src/reading/reader-catalog-report.ts';
import type { LanguageRelease } from '../../src/reading/reader-language-release.ts';
import type { ReaderDecisionRow } from '../../src/reading/reader-ledger.ts';
import { textSource, validFocus } from '../../src/reading/reader-lookup-input.ts';
import { checked, requireSource } from './errors.ts';
import { parts, sha256, type Files } from './manifest.ts';

const offset = z.int().nonnegative(), id = z.string().min(1), at = z.iso.datetime();
const common = {
  version: z.literal(1), id: z.uuid(), startedAt: at, completedAt: at,
  trigger: z.enum(['gesture', 'check_in_context']).optional(), previousDecisionId: z.uuid().optional(),
  revision: z.strictObject({ spanChanged: z.boolean(), readingChanged: z.boolean(), glossChanged: z.boolean() }).optional(),
  input: z.strictObject({ kind: z.enum(['tap', 'selection']), text: id, start: offset, end: offset }),
  result: z.strictObject({
    route: id, start: offset, end: offset, evidence: z.record(z.string(), z.unknown()),
    answer: z.strictObject({ span: id, pinyin: z.string(), gloss: z.string(), chunks: z.array(z.string()).optional() }).nullable(),
  }),
};
const decision = z.union([
  z.strictObject({ ...common, documentId: id, blockId: id, endBlockId: id, sourceEnd: offset }),
  z.strictObject({ ...common, source: textSource }),
]);
const wrong = z.strictObject({ type: z.literal('marked_wrong'), at });
const json = (bytes: Buffer): unknown => JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes));

export function readSidecars(files: Files, release: LanguageRelease) {
  const lookups = new Map<string, ReaderDecisionRow>();
  const flags = new Map<string, z.infer<typeof wrong>>();
  const attachments = new Map<string, Buffer>(), devNotes = new Map<string, Buffer>();
  for (const [path, bytes] of files) {
    const [directory, name] = path.split('/');
    if (!name) continue;
    const key = name.split('.')[0];
    if (directory !== parts.lookups[0]) {
      requireSource(sha256(bytes) === key, 'Screenshot digest does not match filename');
      checked('Invalid JPEG screenshot', () => validateJpeg(bytes));
      (directory === parts.attachments[0] ? attachments : devNotes).set(key, bytes);
    } else if (name.endsWith('.wrong.json')) {
      flags.set(key, checked('Invalid lookup feedback', () => wrong.parse(json(bytes))));
    } else {
      const row = checked('Invalid lookup decision or unsupported version', () => decision.parse(json(bytes)));
      requireSource(row.id === key, 'Lookup filename and decision ID differ');
      const { input, result } = row;
      const bounds = 'source' in row && row.source.kind === 'practice' ? row.source.bounds : undefined;
      requireSource(validFocus(input, bounds) && result.start < result.end && result.end <= input.text.length &&
        (!result.answer || input.text.slice(result.start, result.end) === result.answer.span), 'Invalid lookup span');
      lookups.set(key, { ...row, feedback: null });
    }
  }
  for (const [key, flag] of flags) {
    const row = lookups.get(key);
    requireSource(row, 'Missing lookup decision for feedback');
    row.feedback = flag;
  }
  const visited = new Set<string>();
  for (const row of lookups.values()) {
    if (row.previousDecisionId || row.trigger === 'check_in_context' || row.revision) {
      const parent = row.previousDecisionId && lookups.get(row.previousDecisionId);
      requireSource(parent && parent.result.answer && parent.input.text === row.input.text &&
        parent.input.start === row.input.start && parent.input.end === row.input.end, 'Missing or invalid previous lookup decision');
      const chain = new Set<string>();
      let cursor: ReaderDecisionRow = row;
      while (cursor.previousDecisionId && !visited.has(cursor.id)) {
        requireSource(!chain.has(cursor.id), 'Circular previous lookup decision');
        chain.add(cursor.id);
        const prior = lookups.get(cursor.previousDecisionId);
        requireSource(prior, 'Missing previous lookup decision');
        cursor = prior;
      }
      for (const key of chain) visited.add(key);
    }
  }

  function catalog(bytes?: Buffer) {
    if (!bytes) return;
    const { file, resolveSense } = checked('Invalid catalog, sense reference or unsupported version',
      () => inspectCatalog(json(bytes), release));
    const unresolved = [];
    for (const receipt of file.receipts) {
      const row = lookups.get(receipt.decisionId);
      if (receipt.decisionId.startsWith('stash:')) {
        requireSource(!receipt.flagged && !receipt.previousDecisionId, 'Invalid Stash catalog receipt');
      } else {
        requireSource(row && (!receipt.flagged || row.feedback) &&
          (!receipt.previousDecisionId || receipt.previousDecisionId === row.previousDecisionId),
        'Missing lookup decision or feedback for catalog receipt');
      }
      requireSource((receipt.outcome === 'occurrence') === (receipt.senseId === null), 'Inconsistent catalog receipt');
      if (receipt.senseId) {
        const sense = resolveSense(receipt.senseId, receipt.release);
        if (sense.state !== 'learned' && sense.state !== 'base') unresolved.push(sense);
      }
    }
    return { file, unresolved, resolveSense };
  }
  const current = catalog(files.get(parts.catalog[0]));
  const previous = catalog(files.get(parts.previousCatalog[0]));
  requireSource(!previous || current, 'Missing current catalog beside recovery catalog');
  const historicalSenses = current?.unresolved ?? [];
  const resolveSense = current?.resolveSense ?? inspectCatalog({ version: 1, entries: [], receipts: [] }, release).resolveSense;
  for (const { result } of lookups.values()) {
    const origin = checked('Invalid lookup release', () => decisionRelease(result.evidence));
    const evidence = checked('Invalid lookup evidence', () => lookupEvidence.parse(result.evidence));
    const ids = new Set(evidence.candidates.map(c => typeof c === 'string' ? c : c.senseId));
    if (evidence.selectedSenseId) ids.add(evidence.selectedSenseId);
    for (const id of ids) {
      const sense = resolveSense(id, origin);
      requireSource(sense.state !== 'unknown' || !origin, 'Missing lookup sense in recorded release');
      if (sense.state !== 'learned' && sense.state !== 'base') historicalSenses.push(sense);
    }
  }
  return { attachments, devNotes, lookups, catalog: current?.file, historicalSenses,
    previousCatalog: previous?.file };
}
export type Sidecars = ReturnType<typeof readSidecars>;
