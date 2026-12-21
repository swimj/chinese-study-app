import type { DatabaseSync } from 'node:sqlite';
import type { GrowthReceipt } from './reader-catalog.ts';
import {
  comparedReaderDecisionCategories, readerDecisionComparison, readerDecisionMatchedCategory, type ReaderDecisionComparison,
} from './reader-decision-comparison.ts';
import type { ReaderDecisionRow } from './reader-ledger.ts';

// Match the report's ordering: successful unflagged answers first, then the latest
// recheck in that class. A recheck takes precedence over the equally ranked original.
const answerOrder = 'answerPriority DESC,(answerId<>decisionId) DESC,completedAt DESC,answerId DESC';

export function initializeReaderComparisons(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS activity_reader_comparisons (
    answerId TEXT PRIMARY KEY, decisionId TEXT NOT NULL, answerPriority INTEGER NOT NULL,
    completedAt TEXT NOT NULL, comparison TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS reader_comparison_by_decision ON activity_reader_comparisons
      (decisionId,${answerOrder})`);
}

export function recordReaderComparison(db: DatabaseSync, original: ReaderDecisionRow, answer: ReaderDecisionRow, receipt: GrowthReceipt) {
  const result = readerDecisionComparison(original, answer, receipt);
  if (!result) return;
  // A standalone growth worker may run before activity is initialized.
  initializeReaderComparisons(db);
  // Keep each settled answer so flagging the newest recheck can restore an earlier one.
  db.prepare(`INSERT INTO activity_reader_comparisons (answerId,decisionId,answerPriority,completedAt,comparison)
    VALUES (?,?,?,?,?) ON CONFLICT(answerId) DO UPDATE SET
    answerPriority=excluded.answerPriority,comparison=excluded.comparison`).run(
    answer.id, original.id, result.answerPriority, answer.completedAt, JSON.stringify(result.comparison));
}

// The original action owns one decision even if multiple rechecks finished in a different order.
const preferredAnswer = `SELECT answerId FROM activity_reader_comparisons
  WHERE decisionId=json_extract(s.lookupLatency,'$.decisionId')
  ORDER BY ${answerOrder} LIMIT 1`;

function readComparison(json: string): ReaderDecisionComparison {
  const comparison = JSON.parse(json) as ReaderDecisionComparison;
  // Only comparable rows had to pass the old Sol check. An unchecked card also
  // has a row, but has no contextual answer to attribute.
  if (comparison.contextModel === undefined) {
    comparison.contextModel = comparedReaderDecisionCategories.has(comparison.category) ? 'gpt-6.2-sol' : null;
  }
  return comparison;
}

export function comparisonsForActions(db: DatabaseSync, filter: 's.startedAt>=?' | 's.id=?' | 's.practiceSessionId=?', value: string) {
  const rows = db.prepare(`SELECT s.id,c.comparison,c.answerId,c.decisionId FROM activity_spans s
    JOIN activity_reader_comparisons c ON c.answerId=(${preferredAnswer})
    WHERE s.kind='action' AND s.lookupLatency IS NOT NULL AND ${filter}
    ORDER BY s.startedAt DESC,s.rowid DESC`).all(value);
  return new Map(rows.map(row => [String(row.id), {
    comparison: readComparison(String(row.comparison)),
    ...(row.answerId !== row.decisionId && { comparisonRecheckId: String(row.answerId) }),
  }]));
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
