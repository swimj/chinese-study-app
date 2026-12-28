import type { JournalStorage } from '../storage/journal-storage.ts';
// Read the same catalog the reader uses. Reporting never schedules work.
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { decisionRelease, openReaderCatalog, type GrowthReceipt, type ReaderCatalogStore } from './reader-catalog.ts';
import { readerLedger, type ReaderDecisionRow } from './reader-ledger.ts';

const displayLimit = 50;
export const lookupEvidence = z.object({
  selectedSenseId: z.string().nullish(),
  candidates: z.array(z.union([z.string(), z.object({ senseId: z.string(), label: z.string().optional() })])).default([]),
});
type SenseReference = ReturnType<ReaderCatalogStore['resolveSense']>;

function referenceText(reference: SenseReference) {
  const states = {
    base: 'base sense', learned: 'learned sense', replace: 'replaced', split: 'split', merge: 'merged',
    retire: 'retired', unavailable: 'unavailable in active release', unknown: 'unknown ID',
  };
  return [reference, ...(reference.laterTransitions ?? [])].map(({ senseId, state, successors }) =>
    senseId + ' (' + states[state] + (successors.length ? ' → ' + successors.join(', ') : '') + ')'
  ).join(' · ');
}

function decisionReferences(row: ReaderDecisionRow, receipt: GrowthReceipt | undefined, catalog: ReaderCatalogStore) {
  const evidence = lookupEvidence.parse(row.result.evidence);
  const release = decisionRelease(row.result.evidence);
  const candidates = evidence.candidates.map(candidate => {
    const { senseId, label } = typeof candidate === 'string' ? { senseId: candidate, label: undefined } : candidate;
    return { ...catalog.resolveSense(senseId, release), recordedLabel: label ?? null };
  });
  const selected = evidence.selectedSenseId ? catalog.resolveSense(evidence.selectedSenseId, release) : null;
  const linked = receipt?.senseId ? catalog.resolveSense(receipt.senseId, receipt.release) : null;
  return { release: release ?? null, candidates, selected, linked };
}

function changesReport(databasePath: JournalStorage, catalog: ReaderCatalogStore, query: string, json: boolean, limit: number) {
  const ledger = readerLedger(databasePath);
  const superseded = new Set(catalog.receipts().filter(receipt => !receipt.flagged).map(receipt => receipt.previousDecisionId));
  const id = z.uuid().safeParse(query);
  const decision = id.success ? ledger.get(id.data) : null;
  const decisions = decision ? [decision] : [...ledger.rows()].sort((a, b) => a.completedAt.localeCompare(b.completedAt));
  if (Number.isFinite(limit)) decisions.reverse();
  const rows = [];
  for (const row of decisions) {
    const receipt = catalog.receipt(row.id);
    const references = decisionReferences(row, receipt, catalog);
    const form = row.result.answer?.span ?? row.input.text.slice(row.input.start, row.input.end);
    const gloss = row.result.answer?.gloss ?? '';
    if (query && !decision) {
      const fields = [row.id, form, gloss, ...references.candidates.map(sense => sense.recordedLabel)];
      for (const sense of [references.selected, references.linked, ...references.candidates]) {
        if (sense) fields.push(sense.senseId, sense.label, ...sense.successors);
      }
      if (!fields.some(value => value?.normalize().toLowerCase().includes(query))) continue;
    }
    rows.push({
      id: row.id, completedAt: row.completedAt, form, gloss, route: row.result.route,
      passage: row.input.text, start: row.result.start, end: row.result.end,
      previousAnswer: row.previousDecisionId ? ledger.get(row.previousDecisionId)?.result.answer ?? null : null,
      previousDecisionId: row.previousDecisionId ?? null, revision: row.revision ?? null, feedback: row.feedback,
      receipt: receipt ?? null, catalogLabel: references.linked?.label ?? null, superseded: superseded.has(row.id),
      ...references,
    });
    if (rows.length > limit) break;
  }
  if (json) return JSON.stringify(rows.slice(0, limit), null, 2);
  const lines = rows.slice(0, limit).map(row => {
    const before = row.passage.slice(Math.max(0, row.start - 16), row.start);
    const after = row.passage.slice(row.end, row.end + 16);
    const prior = row.previousAnswer;
    const details = [row.receipt?.reason, row.superseded && 'superseded by a second look',
      row.feedback && 'marked wrong'].filter(Boolean).join(' · ');
    return [
      [row.completedAt, row.form, row.receipt?.outcome ?? 'pending'].join('  '),
      '  ' + before + '【' + row.passage.slice(row.start, row.end) + '】' + after,
      prior && '  Earlier answer  ' + prior.span + ' · ' + prior.gloss,
      row.gloss && '  Reader answer  ' + row.gloss,
      '  Lookup release  ' + (row.release ? row.release.id + ' · ' + row.release.digest : 'seed (historical lookup)'),
      ...row.candidates.map(candidate => '  Offered  ' + (candidate.recordedLabel ? candidate.recordedLabel + ' · ' : '') + referenceText(candidate)),
      row.selected && '  Selected  ' + referenceText(row.selected),
      row.linked && '  Receipt  ' + referenceText(row.linked) + (row.catalogLabel ? ' · ' + row.catalogLabel : '') +
        (row.receipt?.release && row.receipt.release.digest !== row.release?.digest ? ' · recorded in ' + row.receipt.release.id : ''),
      details && '  ' + details,
      '  ' + row.id,
    ].filter(Boolean).join('\n');
  });
  if (rows.length > limit) lines.push('Showing the newest ' + limit + ' matches. Search to narrow the change ledger.');
  return lines.join('\n\n') || 'No matching lookup decisions.';
}

export function dictionaryReport(databasePath: JournalStorage, args: string[], catalog = openReaderCatalog(databasePath), changeLimit = Infinity) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    changes: { type: 'boolean' }, json: { type: 'boolean' },
  } });
  if (positionals.length > 1) throw new Error('Expected at most one word or sense search.');
  const query = positionals[0]?.normalize().toLowerCase() ?? '';
  if (values.changes) return changesReport(databasePath, catalog, query, !!values.json, changeLimit);

  const matches = catalog.search(query, displayLimit + 1);
  const entries = matches.slice(0, displayLimit);
  if (values.json) return JSON.stringify(entries, null, 2);
  const lines = entries.map(entry => [entry.forms.join(' / ') + '  ' + entry.pinyin,
    ...entry.senses.map(sense => '  ' + sense.label + ' · ' + sense.source +
      (sense.active ? '' : ' (inactive)') + '  [' + sense.senseId + ']'),
  ].join('\n')).join('\n');
  return (lines || 'No matching entries.') +
    (matches.length > displayLimit ? '\n\nShowing the first ' + displayLimit + ' matches. Search to narrow the entries.' : '');
}

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export function dictionaryPage(databasePath: JournalStorage, params: URLSearchParams, catalog = openReaderCatalog(databasePath)) {
  const changes = params.get('view') === 'changes';
  const query = params.get('q') || '';
  const args = changes ? ['--changes'] : [];
  const report = dictionaryReport(databasePath, [...args, '--', query], catalog, displayLimit);
  const { baseSenses, learnedSenses } = catalog.summary();
  const link = (label: string, view: string, current: boolean) => {
    const search = new URLSearchParams();
    if (view === 'changes') search.set('view', view);
    if (query) search.set('q', query);
    return '<a href="/operator/dictionary?' + escapeHtml(search.toString()) + '"' +
      (current ? ' aria-current="page"' : '') + '>' + label + '</a>';
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reader dictionary · Journal operator</title>
<style>
  :root { color-scheme: light dark; font: 110%/1.55 system-ui, sans-serif }
  body { max-width: 62rem; margin: auto; padding: clamp(1rem, 4vw, 3rem) }
  main { overflow-wrap: anywhere }
  h1 { font: 2rem/1.2 Georgia, serif; margin: 0 0 1rem }
  nav, form { display: flex; flex-wrap: wrap; gap: .7rem; align-items: center; margin-bottom: 1rem }
  a { color: inherit; text-underline-offset: .2em } [aria-current] { font-weight: bold }
  input, button { font: inherit; box-sizing: border-box; padding: .3rem .5rem; max-width: 100% }
  pre { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; border-top: 1px solid GrayText; padding-top: 1rem }
</style></head><body><main><h1>Reader dictionary</h1>
<p>Active release <strong>${escapeHtml(catalog.release.id)}</strong> · ${baseSenses.toLocaleString()} base ${baseSenses === 1 ? 'sense' : 'senses'} · ${learnedSenses.toLocaleString()} learned ${learnedSenses === 1 ? 'sense' : 'senses'}</p>
<nav aria-label="Dictionary views">${link('Entries', 'entries', !changes)} ${link('Change ledger', 'changes', changes)}</nav>
<form role="search" method="get">${changes ? '<input type="hidden" name="view" value="changes">' : ''}
<input type="search" aria-label="Search dictionary" name="q" value="${escapeHtml(query)}"><button>Search</button></form>
<pre>${escapeHtml(report)}</pre></main></body></html>`;
}
