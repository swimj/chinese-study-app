// Supply is measured in tutor-picked openings. A lesson and its closer share
// a decision, and switching decks can assign the same opening more than once.
import { preparationRows, type LocalSnapshot } from './curation-local.ts';
import type { Store } from '../storage/unit.ts';
import { assignedOpenings } from './curation-storage.ts';
import type { Plan, Selection } from './curation-worker.ts';
import { practiceDay } from './day.ts';
import type { QueuedCard } from '../../journal.ts';
import { scheduledOpening } from './session.ts';

export const INITIAL_DAILY_OPENINGS = 10;
const DAYS = 5;

export function dailyOpenings(db: Store, zone: string) {
  const days = new Map<string, number>();
  const seen = new Set<string>();
  const first = [];
  for (const row of assignedOpenings(db)) {
    if (row.purpose === 'settle' || seen.has(String(row.card))) continue;
    first.push(row);
    seen.add(String(row.card));
  }
  for (const row of first.sort((a, b) => String(b.at).localeCompare(String(a.at)))) {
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
// A read check on that same candidate still belongs to the tutor.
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

export type Planning = { vacancies: number; prepared: number };
export const emptySupply = (): Planning => ({ vacancies: 2 * INITIAL_DAILY_OPENINGS, prepared: 0 });

// Preview older snapshots without opening them for upgrade.
export function previewSupply(db: LocalSnapshot, zone: string): Planning {
  const rows: Stock[] = [];
  for (const row of preparationRows(db, true)) {
    const plan: Plan = JSON.parse(String(row.plan));
    rows.push({ plan, card: row.card ? JSON.parse(String(row.card)) : null });
  }
  const { vacancies, supply, pending } = inventory(rows, dailyOpenings(db, zone));
  return { vacancies, prepared: supply + pending };
}
