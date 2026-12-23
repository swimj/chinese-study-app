import { z } from 'zod';
import { learnerZone, practiceDay } from './day.ts';
import type { State } from './journal.ts';
import { currentCard } from './session.ts';

export const practiceInterval = z.object({
  sessionId: z.string().min(1).max(200),
  startMs: z.int().nonnegative(),
  endMs: z.int().nonnegative(),
}).refine(i => i.startMs < i.endMs);
export type PracticeInterval = z.infer<typeof practiceInterval>;

// Older credits are point events on completion. New ones describe disjoint
// half-open intervals, tagged so only this session's intervals can be merged.
export type PracticeCredit = { at: string; seconds: number; sessionId?: string };

function dayEnd(start: number, end: number, zone: string) {
  const day = practiceDay(new Date(start), zone);
  if (practiceDay(new Date(end - 1), zone) === day) return end;
  // Find the first millisecond of the next waking day, including on DST days.
  while (end - start > 1) {
    const mid = Math.floor((start + end) / 2);
    if (practiceDay(new Date(mid), zone) === day) start = mid;
    else end = mid;
  }
  return end;
}

export function creditPracticeTime(s: Pick<State, 'practice' | 'settings' | 'practiceTime'>,
  { sessionId, startMs, endMs }: PracticeInterval, now: number): boolean {
  const p = s.practice;
  const session = p.session;
  if (!session || session.id !== sessionId || session.ended ||
      (!currentCard(p) && (p.mode === 'Past mistakes' || session.stopped))) return false;

  // A report can grow back to the start of a continuous visit, never before
  // this session or into the future. Reject future endpoints even on retry.
  const credits = s.practiceTime;
  let first = credits.length;
  while (first && credits[first - 1].sessionId === sessionId) first--;
  const previous = credits[first - 1];
  const floor = previous ? Date.parse(previous.at) + (previous.sessionId ? Math.round(previous.seconds * 1000) : 0) : 0;
  let start = Math.max(startMs, Date.parse(session.startedAt), floor);
  let end = endMs;
  if (end > now || end <= start) return false;

  // Insert in time order. A retry, a late blur, and overlapping tabs all
  // contribute only the milliseconds outside the union already saved.
  let index = first;
  let covered = 0;
  let count = 0;
  for (const credit of credits.slice(first)) {
    const from = Date.parse(credit.at);
    const duration = Math.round(credit.seconds * 1000);
    const to = from + duration;
    if (to < start) { index++; continue; }
    if (from > end) break;
    start = Math.min(start, from);
    end = Math.max(end, to);
    covered += duration;
    count++;
  }
  const added = end - start - covered;
  if (!added) return false;
  if (added < 0) throw new Error('Overlapping stored practice intervals');
  const zone = learnerZone(s.settings);
  const merged: PracticeCredit[] = [];
  while (start < end) {
    const until = dayEnd(start, end, zone);
    merged.push({ at: new Date(start).toISOString(), seconds: (until - start) / 1000, sessionId });
    start = until;
  }
  credits.splice(index, count, ...merged);
  session.spent = (Math.round(session.spent * 1000) + added) / 1000;
  return true;
}
