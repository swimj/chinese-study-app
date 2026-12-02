import type { DatabaseSync } from 'node:sqlite';
import { addDays, learningDay } from './day.ts';

const daysAfterResponse = new Map([['Good reminder', 3], ["I've got this", 21]]);
export const reminderResponses = [...daysAfterResponse.keys()];
export type Reminder = { pieceId: string; form: string; meaning: string; context?: string };

/** Each piece keeps its own sense and return window. Flags discount the response they name. */
export function reminderDays(db: DatabaseSync, zone: string): Map<string, string> {
  const days = new Map<string, string>();
  const rows = db.prepare(`SELECT json_extract(context_json, '$.pieceId') piece, at, text FROM events
    WHERE kind = 'reminder' AND at IS NOT NULL
    AND id NOT IN (SELECT ref FROM events WHERE kind = 'flag' AND ref IS NOT NULL)
    ORDER BY seq`).all();
  for (const { piece, at, text } of rows) {
    const interval = daysAfterResponse.get(String(text));
    if (typeof piece !== 'string' || interval === undefined) throw new Error('Invalid recorded reminder response');
    days.set(piece, addDays(learningDay(String(at), zone), interval));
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
