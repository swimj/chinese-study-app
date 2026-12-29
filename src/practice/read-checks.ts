import { lessonsSince, unflagged } from '../storage/evidence-storage.ts';
import type { Store } from '../storage/unit.ts';
import { addDays, learningDay } from './day.ts';
import { distinctLookupSources, sentenceFor, type LookupEncounter, type ReadingSense, type ReadSource } from '../reading/lookup-encounters.ts';

export const READ_CHECKS_PER_SESSION = 3;
export const READ_CHECK_KNOWN_DAYS = 7;
export const readResponses = new Map<string, 'known' | 'not_known'>([['Knew it', 'known'], ["Didn't know", 'not_known']]);
const RECENT_LESSON_DAYS = 14;
const MIN_LOOKUP_SOURCES = 2;

export type ReadCheck = { form: string; meaning: string; pinyin?: string; context?: string; contextStart?: number };
function coolingKey(form: string, meaning: unknown, pinyin: unknown) {
  return meaning ? JSON.stringify([form, meaning, pinyin || null]) : form;
}
export function isCooling(cooling: ReadonlySet<string>, check: ReadCheck) {
  return cooling.has(check.form) || cooling.has(coolingKey(check.form, check.meaning, check.pinyin)) ||
    cooling.has(coolingKey(check.form, check.meaning, undefined));
}
type SavedLesson = (form: string, savedWordId: string | undefined, taughtAt: string) =>
  { meaning?: string; pinyin?: string; context?: string; senseId?: string | null } | undefined;

export function coolingReadForms(db: Store, now: Date, zone: string): Set<string> {
  const today = learningDay(now, zone);
  const cooling = new Set<string>();
  for (const event of unflagged(db, 'answer', addDays(today, -READ_CHECK_KNOWN_DAYS))) {
    if (event.context.kind !== 'read' || event.context.recognition !== 'known') continue;
    if (addDays(learningDay(event.at!, zone), READ_CHECK_KNOWN_DAYS) > today)
      cooling.add(coolingKey(event.targets[0], event.context.meaning, event.context.pinyin));
  }
  return cooling;
}

/** A lookup must recur across independent sources in this sense. A completed
 * recent lesson already establishes relevance for the particular sense taught. */
export function readCheckCandidates(db: Store, encounters: LookupEncounter[], now: Date, zone: string,
  savedForLesson: SavedLesson, cooling: ReadonlySet<string> = coolingReadForms(db, now, zone),
  retired: ReadonlySet<string> = new Set(), selection?: ReadCheck | 'allSenses'): ReadCheck[] {
  const prepared = selection === 'allSenses' ? undefined : selection;
  const today = learningDay(now, zone);
  const oldestLesson = addDays(today, 1 - RECENT_LESSON_DAYS);
  const candidates: { at: number; check: ReadCheck; sense?: string | null }[] = [];
  function offer(at: string, form: string, gloss: string | null | undefined, pinyin: string | null | undefined,
    sources: ReadSource[], sense?: string | null) {
    const meaning = gloss?.trim();
    if (!meaning || retired.has(form) || isCooling(cooling, { form, meaning, pinyin: pinyin?.trim() }) || !/\p{Script=Han}/u.test(form)) return;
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
  for (const row of lessonsSince(db, prepared ? '' : addDays(oldestLesson, -1))) {
    const { at, form } = row;
    if ('correction' in row.context) continue;
    if (prepared ? form !== prepared.form : learningDay(at, zone) < oldestLesson) continue;
    const lesson = row.context as { readingSense?: ReadingSense; savedWordId?: string; savedSenseId?: string; sentences?: string[] };
    const taught = (lesson.sentences ?? []).map(text => ({ text }));
    if (lesson.readingSense) {
      const { gloss, pinyin, sentence, contextStart } = lesson.readingSense;
      offer(at, form, gloss, pinyin, [{ text: sentence, start: contextStart }, ...taught], lesson.readingSense.acceptedSenseId);
    } else {
      const saved = savedForLesson(form, lesson.savedWordId, at);
      if (lesson.savedSenseId && lesson.savedSenseId !== saved?.senseId) continue;
      const meaning = saved?.meaning || row.gloss;
      const pinyin = saved?.pinyin || (meaning === row.gloss ? row.pinyin : undefined);
      offer(at, form, meaning, pinyin, [{ text: saved?.context }, ...taught], saved?.senseId);
    }
  }
  // Stable sorting keeps the lookup sample ahead of a lesson recorded at the same instant.
  candidates.sort((a, b) => b.at - a.at);
  const byForm = new Map<string, typeof candidates[number]>();
  for (const candidate of candidates) {
    const { check, sense } = candidate;
    const key = selection === 'allSenses' ? JSON.stringify([check.form, check.meaning, check.pinyin]) : check.form;
    const prior = byForm.get(key);
    if (!prior) byForm.set(key, candidate);
    else if (!prior.check.context && check.context) {
      // Keep the sense of the most recent encounter. An older lesson or lookup
      // can supply its example if the sense is identifiable on both records.
      const same = sense && prior.sense ? sense === prior.sense
        : check.meaning === prior.check.meaning && check.pinyin === prior.check.pinyin;
      if (same) byForm.set(key, candidate);
    }
  }
  return [...byForm.values()].map(c => c.check);
}
