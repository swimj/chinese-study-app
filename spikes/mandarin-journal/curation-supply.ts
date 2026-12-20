// Supply is measured in tutor-picked openings. A lesson and its closer share
// a decision, and switching decks can assign the same opening more than once.
import type { DatabaseSync } from 'node:sqlite';
import type { Candidate } from './curation-pool.ts';
import type { Plan, Selection } from './curation-worker.ts';
import { practiceDay } from './day.ts';
import type { QueuedCard } from './journal.ts';
import { scheduledOpening } from './session.ts';

export const INITIAL_DAILY_OPENINGS = 10;
const DAYS = 5;

export function dailyOpenings(db: DatabaseSync, zone: string) {
  const days = new Map<string, number>();
  const requests = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='practice_requests'").get();
  const first = db.prepare(`SELECT at, detail->>'$.day' AS day FROM curation_servings
    WHERE rowid IN (SELECT min(rowid) FROM curation_servings s
      WHERE reason='Prepared opening' AND decision IS NOT NULL
      AND coalesce(detail->>'$.actual.purpose','') != 'settle'
      ${requests ? 'AND NOT EXISTS (SELECT 1 FROM practice_requests r WHERE r.decision=s.decision)' : ''}
      GROUP BY card)
    ORDER BY at DESC`);
  for (const row of first.iterate()) {
    const day = String(row.day ?? practiceDay(String(row.at), zone));
    if (!days.has(day) && days.size === DAYS) break;
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  return ([...days.values()].reduce((total, n) => total + n, 0) + (DAYS - days.size) * INITIAL_DAILY_OPENINGS) / DAYS;
}

export function requested(plan: Pick<Selection, 'members'>) {
  return plan.members.some(c => c.request);
}

// Also recognize pending and ready reviews selected by older comparisons.
// A read check or reminder on that same candidate still belongs to the tutor.
export function recallIntroduction({ introduction, objectives }: Pick<Selection['group'], 'introduction' | 'objectives'>) {
  return introduction === 'refresh' ||
    introduction === 'direct' && !(objectives.length === 1 && objectives[0] === 'recognition');
}

export function scheduledTarget(plan: Selection) {
  if (requested(plan) || !recallIntroduction(plan.group)) return;
  const member = plan.members.find(c => c.target);
  const stage = member?.practice?.stage;
  if (member?.target && (stage === 'scheduled' || stage === 'checkup' || stage === 'comparison'))
    return { id: member.target.id, form: member.target.form, due: member.practice?.due, stage };
}

export function scheduled(plan: Selection, card?: QueuedCard | null) {
  return card ? !requested(plan) && scheduledOpening(card) : !!scheduledTarget(plan);
}

export type Stock = { plan: Plan; card: QueuedCard | null };
export function inventory(rows: Stock[], daily: number) {
  const discretionary = rows.filter(row => !requested(row.plan) && !scheduled(row.plan, row.card));
  const supply = discretionary.filter(row => row.card).length;
  const pending = discretionary.length - supply;
  const target = Math.ceil(2 * daily);
  return { daily, target, supply, pending, vacancies: Math.max(0, target - supply - pending) };
}

function sense(c: Candidate) {
  return c.lookups?.[0]?.gloss ?? c.readCheck?.meaning ?? c.target?.gloss;
}

// Compare stable subjects, never wording chosen by a planner. A lookup can
// acquire a target key between passes. Keep distinct senses of one spelling.
function sameSubject(a: Candidate, b: Candidate) {
  if (a.key === b.key) return true;
  if (!a.forms.some(f => b.forms.includes(f))) return false;
  const first = a.lookups?.[0]?.acceptedSenseId, second = b.lookups?.[0]?.acceptedSenseId;
  if (first && second) return first === second;
  return !sense(a) || !sense(b) || sense(a) === sense(b);
}

export function coverage(rows: Stock[], candidates: Candidate[]) {
  return rows.filter(row => !scheduled(row.plan, row.card)).map(({ plan, card }) => ({
    candidates: candidates.filter(c => !c.request && plan.members.some(m => sameSubject(m, c))).map(c => c.id),
    forms: plan.forms, focus: plan.group.focus, objectives: plan.group.objectives,
    exercise: card?.contrastPair ? 'contrastLesson' : card?.kind ?? plan.group.introduction,
  }));
}

export type Planning = { vacancies: number; prepared: ReturnType<typeof coverage> };
export const emptySupply = (): Planning => ({ vacancies: 2 * INITIAL_DAILY_OPENINGS, prepared: [] });

// Preview older snapshots without opening them for upgrade.
export function previewSupply(db: DatabaseSync, zone: string, candidates: Candidate[]): Planning {
  const columns = new Set(db.prepare('PRAGMA table_info(curation_preparations)').all().map(row => row.name));
  if (!columns.size) return emptySupply();
  const rows: Stock[] = [];
  for (const row of db.prepare(`SELECT plan,card,${columns.has('attempts') ? 'json_array_length(attempts)' : '0'} AS attempts
    FROM curation_preparations WHERE status IN ('ready','reserve','selected')`).iterate()) {
    const plan: Plan = JSON.parse(String(row.plan));
    if (!row.card && !columns.has('retired_in') && !row.attempts && !requested(plan)) continue;
    rows.push({ plan, card: row.card ? JSON.parse(String(row.card)) : null });
  }
  return { vacancies: inventory(rows, dailyOpenings(db, zone)).vacancies, prepared: coverage(rows, candidates) };
}
