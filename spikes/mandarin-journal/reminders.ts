import { unflagged } from './record.ts';
import type { Store } from './unit.ts';
import { addDays, learningDay } from './day.ts';

const daysAfterResponse = new Map([['Good reminder', 3], ["I've got this", 21]]);
export const reminderResponses = [...daysAfterResponse.keys()];
export type Reminder = { pieceId: string; form: string; meaning: string; context?: string };

/** Each piece keeps its own sense and return window. Flags discount the response they name. */
export function reminderDays(db: Store, zone: string): Map<string, string> {
  const days = new Map<string, string>();
  for (const { context, at, text } of unflagged(db, 'reminder')) {
    const piece = context.pieceId;
    const interval = daysAfterResponse.get(text);
    if (typeof piece !== 'string' || interval === undefined) throw new Error('Invalid recorded reminder response');
    days.set(piece, addDays(learningDay(at!, zone), interval));
  }
  return days;
}

/** A short extract of the encounter, centered on the expression in a long passage. */
export function reminderContext(source: string | undefined, form: string): string | undefined {
  const lines = source?.split(/\n+/).map(line => line.trim()).filter(line => line && line !== form &&
    line.replace(/^(?:(?:please )?(?:save|keep|remember|add|stash)\s+|收藏\s*|记住\s*)/i, '') !== form) ?? [];
  const line = lines.find(line => line.includes(form)) ?? lines[0];
  if (!line) return;
  const at = line.indexOf(form);
  const start = Math.max(0, at - 60);
  const end = Math.max(start + 160, at + form.length);
  return (start ? '…' : '') + line.slice(start, end) + (end < line.length ? '…' : '');
}
