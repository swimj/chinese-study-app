import { openWritingEnabled } from './open-writing.ts';
// Scripted judgments for the offline journal. Fixtures can inject a different
// comparison, including an empty one, without changing preparation or serving.
import type { CurationView } from './curation-view.ts';
import type { Group } from './curation-report.ts';

export async function demoCuration(input: CurationView, allRefreshes = false): Promise<Group[]> {
  let rank = 0;
  let vacancies = input.vacancies;
  const used = new Set(input.evidence.filter(event => ['chat', 'reflect', 'answer'].includes(event.kind))
    .flatMap(event => event.signals?.filter(s => s.role === 'used').map(s => s.form) ?? []));
  return input.candidates.map((candidate): Group => {
    const pick = scripted(candidate, allRefreshes, used.has(candidate.label));
    const covered = pick && input.prepared.some(p => p.candidates.includes(candidate.id) && p.objectives.includes(pick[1]));
    const selected = pick && (candidate.learnerRequest || !covered && vacancies > 0);
    if (selected && !candidate.learnerRequest) vacancies--;
    const rationale = pick ? pick[2] : 'No matching lesson or exercise in this offline script.';
    return {
      id: candidate.id, members: [{ id: candidate.id, rationale }], rationale,
      taughtAt: pick?.[3] ?? null, focus: candidate.label,
      objectives: pick ? [pick[1]] : [], introduction: pick?.[0] ?? 'none',
      decision: selected ? 'selected' : pick ? 'deferred' : 'declined',
      rank: selected ? ++rank : null,
    };
  });
}

function scripted(c: CurationView['candidates'][number], allRefreshes: boolean, used: boolean): [Group['introduction'], Group['objectives'][number], string, number?] | undefined {
  if (c.learnerRequest) return ['direct', c.forms.length > 1 ? 'contrast' : 'production', 'The learner requested this practice.'];
  if (c.practice?.correction) return ['lesson', 'refinement', 'Introduce the correction in the original line.'];
  if (c.practice?.newLesson && !used) return ['lesson', 'production', 'Meet the saved expression before retrieving it.'];
  if (c.practice?.refresh && (allRefreshes || ['分心','鸟食','透透气','报备','挪'].includes(c.label))) return ['refresh', 'production', 'Recall this unfamiliar word after a sentence.'];
  if (!c.practice?.recallScheduled && c.target && (c.target.origin === 'noticed' || c.sources.includes('noticed') && c.admission || c.target.hosted?.attempts || c.practice?.contrast))
    return ['direct', 'production', 'Try the expression in a new situation.'];
  if (c.readCheck) return ['direct', 'recognition', 'Check the encountered sense.'];
  const receipt = c.teaching?.find(t => !t.objective.startsWith('Expected answer only'));
  if (receipt && c.forms.length) return ['reminder', 'recognition', 'Revisit the displayed meaning.', receipt.id];
  if (openWritingEnabled && c.material) return ['direct', 'production', 'Use this scene for open writing.'];
}
