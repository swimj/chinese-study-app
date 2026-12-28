import { isUnit, type Store, type Unit } from '../storage/unit.ts';
import type { GrowthReceipt } from './reader-catalog.ts';
import {
  comparedReaderDecisionCategories, readerDecisionComparison, readerDecisionMatchedCategory, type ReaderDecisionComparison,
} from './reader-decision-comparison.ts';
import type { ReaderDecisionRow } from './reader-ledger.ts';

// Match the report's ordering: successful unflagged answers first, then the latest
// recheck in that class. A recheck takes precedence over the equally ranked original.
const answerOrder = 'answerPriority DESC,(answerId<>decisionId) DESC,completedAt DESC,answerId DESC';

export function initializeReaderComparisons(db: Store) {
  if (isUnit(db)) return;
  db.exec(`CREATE TABLE IF NOT EXISTS activity_reader_comparisons (
    answerId TEXT PRIMARY KEY, decisionId TEXT NOT NULL, answerPriority INTEGER NOT NULL,
    completedAt TEXT NOT NULL, comparison TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS reader_comparison_by_decision ON activity_reader_comparisons
      (decisionId,${answerOrder})`);
}

export function recordReaderComparison(db: Store, original: ReaderDecisionRow, answer: ReaderDecisionRow, receipt: GrowthReceipt) {
  const result = readerDecisionComparison(original, answer, receipt);
  if (!result) return;
  // A standalone growth worker may run before activity is initialized.
  initializeReaderComparisons(db);
  // Keep each settled answer so flagging the newest recheck can restore an earlier one.
  const fields = { answerPriority: result.answerPriority, comparison: JSON.stringify(result.comparison) };
  if (isUnit(db)) {
    db.dirty = true;
    const entries = db.rows.activity_reader_comparisons;
    const existing = entries.find(row => row.answerId === answer.id);
    if (existing) Object.assign(existing, fields);
    else entries.push({ answerId: answer.id, decisionId: original.id, completedAt: answer.completedAt, ...fields });
    return;
  }
  db.prepare(`INSERT INTO activity_reader_comparisons (answerId,decisionId,answerPriority,completedAt,comparison)
    VALUES (?,?,?,?,?) ON CONFLICT(answerId) DO UPDATE SET
    answerPriority=excluded.answerPriority,comparison=excluded.comparison`).run(
    answer.id, original.id, fields.answerPriority, answer.completedAt, fields.comparison);
}

function readComparison(json: string): ReaderDecisionComparison {
  const comparison = JSON.parse(json) as ReaderDecisionComparison;
  // Only comparable rows had to pass the old Sol check. An unchecked card also
  // has a row, but has no contextual answer to attribute.
  if (comparison.contextModel === undefined) {
    comparison.contextModel = comparedReaderDecisionCategories.has(comparison.category) ? 'gpt-6.2-sol' : null;
  }
  return comparison;
}

type Comparison = Unit['rows']['activity_reader_comparisons'][number];

// The original action owns one decision even if multiple rechecks finished in a different order.
export function comparisonsForActions(db: Store, actions: readonly { id: string; lookupLatency: string | null }[]) {
  const lookups = actions.flatMap(row => row.lookupLatency ?
    [{ id: row.id, decision: JSON.parse(row.lookupLatency).decisionId as string }] : []);
  const decisions = new Set(lookups.map(row => row.decision));
  const preferred = new Map<string, Comparison>();
  if (decisions.size) {
    const records = isUnit(db) ? db.rows.activity_reader_comparisons
      : db.prepare('SELECT * FROM activity_reader_comparisons WHERE decisionId IN (SELECT value FROM json_each(?))')
        .all(JSON.stringify([...decisions])) as Comparison[];
    const recheck = (row: Comparison) => Number(row.answerId !== row.decisionId);
    for (const row of records.filter(row => decisions.has(row.decisionId)).sort((a, b) =>
      b.answerPriority - a.answerPriority || recheck(b) - recheck(a) ||
      b.completedAt.localeCompare(a.completedAt) || b.answerId.localeCompare(a.answerId))) {
      if (!preferred.has(row.decisionId)) preferred.set(row.decisionId, row);
    }
  }
  return new Map(lookups.flatMap(({ id, decision }) => {
    const row = preferred.get(decision);
    return row ? [[id, {
      comparison: readComparison(row.comparison),
      ...(row.answerId !== row.decisionId && { comparisonRecheckId: row.answerId }),
    }] as const] : [];
  }));
}

type ComparisonGroup = Pick<ReaderDecisionComparison, 'policyVersion' | 'outcome' | 'category' | 'contextModel'> & {
  count: number; matchedProbabilities: number[];
};

export function summarizeReaderComparisons(records: Iterable<{ comparison: ReaderDecisionComparison }>) {
  const groups = new Map<string, ComparisonGroup>();
  for (const { comparison } of records) {
    const { policyVersion, outcome, category, contextModel, probability } = comparison;
    const key = JSON.stringify([policyVersion, outcome, category, contextModel]);
    let group = groups.get(key);
    if (!group) {
      group = { policyVersion, outcome, category, contextModel, count: 0, matchedProbabilities: [] };
      groups.set(key, group);
    }
    group.count++;
    if (outcome === 'below-threshold' && category === readerDecisionMatchedCategory && probability !== null) {
      group.matchedProbabilities.push(probability);
    }
  }
  return [...groups.values()].sort((a, b) => b.policyVersion - a.policyVersion ||
    a.outcome.localeCompare(b.outcome) || a.category.localeCompare(b.category) ||
    (a.contextModel ?? '').localeCompare(b.contextModel ?? ''));
}
