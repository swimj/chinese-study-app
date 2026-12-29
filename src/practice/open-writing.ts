import type { Candidate } from './curation-pool.ts';
import type { HistoricalDecision } from './curation-history.ts';
import type { CurationView } from './curation-view.ts';

// Read once at startup so planner, writer schemas and serving share one policy.
export const openWritingEnabled = process.env.JOURNAL_OPEN_WRITING === '1';

// Both comparison candidates and stored plans can carry these sources.
// A target, request or separate teaching step has its own eligibility rules.
export function materialOnly(
  group: HistoricalDecision['group'],
  members: (Candidate | CurationView['candidates'][number])[],
) {
  return group.introduction === 'direct' && group.objectives.includes('production') &&
    !members.some(c => c.target) && members.some(c => c.material || c.messageSaves?.length || c.practiceSaves?.length || c.readingSaves?.some(save => save.source));
}
