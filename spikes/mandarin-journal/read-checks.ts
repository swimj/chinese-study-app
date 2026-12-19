import type { DatabaseSync } from 'node:sqlite';
import { addDays, learningDay } from './day.ts';
import { distinctLookupSources, sentenceFor, type LookupEncounter, type ReadingSense, type ReadSource } from './lookup-encounters.ts';

export const READ_CHECKS_PER_SESSION = 3;
export const READ_CHECK_KNOWN_DAYS = 7;
export const readResponses = new Map<string, 'known' | 'not_known'>([['Knew it', 'known'], ["Didn't know", 'not_known']]);
const RECENT_LESSON_DAYS = 14;
const MIN_LOOKUP_SOURCES = 2;

export type ReadCheck = { form: string; meaning: string; pinyin?: string; context?: string; contextStart?: number };
type SavedLesson = (form: string, savedWordId: string | undefined, taughtAt: string) =>
  { meaning?: string; pinyin?: string; context?: string } | undefined;

export function coolingReadForms(db: DatabaseSync, now: Date, zone: string): Set<string> {
  const today = learningDay(now, zone);
  const cooling = new Set<string>();
  const known = db.prepare(`SELECT at, json_extract(targets_json, '$[0]') AS form FROM events
    WHERE kind = 'answer' AND json_extract(context_json, '$.kind') = 'read'
      AND json_extract(context_json, '$.recognition') = 'known' AND at >= ?
      AND id NOT IN (SELECT ref FROM events WHERE kind = 'flag' AND ref IS NOT NULL)`).all(addDays(today, -READ_CHECK_KNOWN_DAYS));
  for (const row of known) {
    if (addDays(learningDay(String(row.at), zone), READ_CHECK_KNOWN_DAYS) > today) cooling.add(String(row.form));
  }
  return cooling;
}

/** A lookup must recur across independent sources in this sense. A completed
 * recent lesson already establishes relevance for the particular sense taught. */
export function readCheckCandidates(db: DatabaseSync, encounters: LookupEncounter[], now: Date, zone: string,
  savedForLesson: SavedLesson, cooling: ReadonlySet<string> = coolingReadForms(db, now, zone),
  retired: ReadonlySet<string> = new Set(), prepared?: ReadCheck): ReadCheck[] {
  const today = learningDay(now, zone);
  const oldestLesson = addDays(today, 1 - RECENT_LESSON_DAYS);
  const candidates: { at: number; check: ReadCheck; sense?: string | null }[] = [];
  function offer(at: string, form: string, gloss: string | null | undefined, pinyin: string | null | undefined,
    sources: ReadSource[], sense?: string | null) {
    const meaning = gloss?.trim();
    if (!meaning || retired.has(form) || cooling.has(form) || !/\p{Script=Han}/u.test(form)) return;
    // Recency and the newest eligible sense govern new proposals only.
    if (prepared && (form !== prepared.form || meaning !== prepared.meaning ||
        (pinyin?.trim() || undefined) !== prepared.pinyin)) return;
    const context = sentenceFor(form, meaning, pinyin?.trim(), sources);
    candidates.push({ at: Date.parse(at), sense, check: { form, meaning, ...(pinyin?.trim() && { pinyin: pinyin.trim() }),
      ...context } });
  }
  for (const e of encounters) {
    if (distinctLookupSources(e) >= MIN_LOOKUP_SOURCES) offer(e.lastAt, e.form, e.gloss, e.pinyin, [{ text: e.sentence, start: e.contextStart }], e.acceptedSenseId);
  }

  // A learner's local midnight may fall on the preceding UTC date.
  const lessons = db.prepare(`SELECT e.at, e.context_json, word.value AS form, t.gloss, t.pinyin
    FROM events e, json_each(e.targets_json) word LEFT JOIN targets t ON t.form = word.value
    WHERE e.kind = 'lesson' AND json_type(e.context_json, '$.correction') IS NULL AND e.at >= ? ORDER BY e.seq DESC`).all(prepared ? '' : addDays(oldestLesson, -1));
  for (const row of lessons) {
    const at = String(row.at);
    if (prepared ? row.form !== prepared.form : learningDay(at, zone) < oldestLesson) continue;
    const form = String(row.form);
    const lesson: { readingSense?: ReadingSense; savedWordId?: string; sentences?: string[] } = JSON.parse(String(row.context_json));
    const taught = (lesson.sentences ?? []).map(text => ({ text }));
    if (lesson.readingSense) {
      const { gloss, pinyin, sentence, contextStart } = lesson.readingSense;
      offer(at, form, gloss, pinyin, [{ text: sentence, start: contextStart }, ...taught], lesson.readingSense.acceptedSenseId);
    } else {
      const saved = savedForLesson(form, lesson.savedWordId, at);
      const meaning = saved?.meaning || (row.gloss as string | null);
      const pinyin = saved?.pinyin || (meaning === row.gloss ? row.pinyin as string | null : undefined);
      offer(at, form, meaning, pinyin, [{ text: saved?.context }, ...taught]);
    }
  }
  // Stable sorting keeps the lookup sample ahead of a lesson recorded at the same instant.
  candidates.sort((a, b) => b.at - a.at);
  const byForm = new Map<string, typeof candidates[number]>();
  for (const candidate of candidates) {
    const { check, sense } = candidate;
    const prior = byForm.get(check.form);
    if (!prior) byForm.set(check.form, candidate);
    else if (!prior.check.context && check.context) {
      // Keep the sense of the most recent encounter. An older lesson or lookup
      // can supply its example if the sense is identifiable on both records.
      const same = sense && prior.sense ? sense === prior.sense
        : check.meaning === prior.check.meaning && check.pinyin === prior.check.pinyin;
      if (same) byForm.set(check.form, candidate);
    }
  }
  return [...byForm.values()].map(c => c.check);
}
