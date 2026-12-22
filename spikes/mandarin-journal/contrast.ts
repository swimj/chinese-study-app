// A contrast belongs to one target and one competing written form. Replay the
// learner's choices separately from the evidence for recall and graduation.
import { addDays, learningDay } from './day.ts';
import type { RecordedEvent } from './record.ts';
import type { Signal } from './priority.ts';

export const CONTRAST_CORRECT_DAYS = 2;

export type Contrast = { confusedForm: string; state: 'open' | 'retired'; correctDays: number; reopened?: true };
export type Contrasts = Map<string, Contrast[]>;
export type ComparisonRecall = { eventId: string; seq: number; due: string; prompts: string[] };

/** Compare the written forms a learner could actually enter. Cited constructions
 * can end in an ellipsis even when the card asks for just the words before it. */
export function writtenForm(text: string) {
  return text.normalize('NFKC').trim().replace(/\s+/gu, '').replace(/[.。！？!?，,]+$/u, '');
}

export function competingForm(target: string, text: string) {
  const form = writtenForm(text);
  return /\p{Script=Han}/u.test(form) && /^[\p{L}\p{N}·.-]{1,40}$/u.test(form) && form !== writtenForm(target)
    ? form : undefined;
}

/** A gloss, a caption or a multi-target exercise need not identify a comparison. */
export function choiceForms(target: string, reference: unknown, choices: unknown): string[] {
  if (typeof reference !== 'string' || !Array.isArray(choices) || !choices.every((s): s is string => typeof s === 'string')) return [];
  const key = writtenForm(target);
  const options = choices.map(writtenForm);
  if (!options.includes(key) || !options.includes(writtenForm(reference))) return [];
  // A two-way card may ask for the other member. With more options its answer
  // needs to be the target to say which distinctions a correct choice tested.
  if (options.length !== 2 && writtenForm(reference) !== key) return [];
  const others = options.filter(form => form !== key);
  if (others.some(form => !competingForm(target, form))) return [];
  return [...new Set(others)];
}

export function answerContrast(form: string, event: RecordedEvent, exercise: 'choice' | 'recall', correct: boolean) {
  const { reference, choices, outcome } = event.context;
  const options = exercise === 'choice' ? choiceForms(form, reference, choices) : [];
  let wrong: string | undefined;
  if (!correct && outcome !== 'revealed') {
    if (exercise === 'recall' || (typeof reference === 'string' && writtenForm(reference) === writtenForm(form)))
      wrong = competingForm(form, event.text);
    else if (options.length === 1 && writtenForm(event.text) === writtenForm(form))
      wrong = options[0]; // Reversed two-way choice: the other form was called for.
  }
  return { ...(options.length > 0 && { choiceForms: options }), ...(wrong && { confusedForms: [wrong] }) };
}

type Observation = Signal & { knownPairsOnly?: true };

/** Personal and starter cards can have a rule grade on the event without an
 * assigned target. A uniquely matching answer can practise an existing pair
 * without contributing an extra signal to the expression's score. */
function includeUnassigned(byTarget: Map<string, Observation[]>, events: RecordedEvent[]) {
  const names = new Map<string, string | null>();
  for (const form of byTarget.keys()) {
    const key = writtenForm(form);
    names.set(key, names.has(key) ? null : form);
  }
  const flagged = new Set(events.filter(e => e.kind === 'flag').map(e => e.ref));
  for (const e of events) {
    const { kind, correct, reference } = e.context;
    if (e.kind !== 'answer' || !e.at || e.targets.length || flagged.has(e.id) || typeof reference !== 'string' ||
        typeof correct !== 'boolean' || (kind !== 'choice' && kind !== 'recall')) continue;
    const form = names.get(writtenForm(reference));
    if (!form) continue;
    byTarget.get(form)!.push({ form, at: e.at, seq: e.seq, eventId: e.id, exercise: kind,
      role: correct ? (kind === 'choice' ? 'recognized' : 'correct') : 'missed',
      ...answerContrast(form, e, kind, correct), knownPairsOnly: true });
  }
}

/** Signals for one target, in event order. A different miss leaves this pair's
 * recognition alone. An undated attempt cannot establish a learner day or reopen it. */
function replay(own: Observation[], zone: string, events: ReadonlyMap<string, RecordedEvent>, after: number) {
  // Each open claim belongs to the choice that first crossed the threshold.
  // A single typed answer can settle several pairs for this target.
  const pending = new Map<string, RecordedEvent>();
  const prompts = new Set<string>();
  const practice = new Map<string, Set<string>>();
  const misses = new Map<string, Set<string>>();
  const slips = new Map<string, number>();
  const retiredBefore = new Set<string>();
  function daysFor(form: string) {
    let days = practice.get(form);
    if (!days) {
      days = new Set();
      practice.set(form, days);
    }
    return days;
  }
  for (const s of own) {
    if (!s.at) continue;
    if (s.role === 'untested') {
      if (!s.requestEventId) pending.clear();
      continue;
    }
    if (s.exercise && !s.knownPairsOnly) {
      for (const [form, at] of slips) {
        if (at < Date.parse(s.at)) {
          daysFor(form);
          slips.delete(form);
        }
      }
    }
    const event = events.get(s.eventId);
    if (s.exercise === 'recall' && (s.role === 'correct' || event?.context.comparisonEvent)) pending.clear();
    if (s.exercise === 'choice' && s.choiceForms && typeof event?.context.prompt === 'string')
      prompts.add(event.context.prompt);
    if (s.role === 'recognized') {
      for (const form of s.choiceForms ?? []) {
        if (s.knownPairsOnly && !practice.has(form)) continue;
        const days = daysFor(form);
        const before = days.size;
        days.add(learningDay(s.at, zone));
        if (before < CONTRAST_CORRECT_DAYS && days.size === CONTRAST_CORRECT_DAYS) {
          retiredBefore.add(form);
          if (event && event.seq > after && !event.context.contrastPair) pending.set(form, event);
        }
      }
      continue;
    }
    if (s.role !== 'missed' && s.role !== 'needed' && s.role !== 'flawed') continue;
    // Older notices sometimes quoted just the offending form. A whole line
    // mentioning another expression is insufficient to attribute a substitution.
    const quoted = s.role !== 'missed' && s.evidence && writtenForm(s.evidence);
    const wrong = s.confusedForms ?? (quoted && practice.has(quoted) ? [quoted] : []);
    for (const form of wrong) {
      const days = practice.get(form);
      if (days) {
        days.clear();
        pending.delete(form);
      } else if (s.knownPairsOnly) {
        continue;
      } else if (s.role === 'missed') {
        const seen = misses.get(form) ?? new Set<string>();
        seen.add(s.eventId);
        misses.set(form, seen);
        if (seen.size >= 2 || s.choiceForms?.includes(form)) daysFor(form);
      } else {
        slips.set(form, Date.parse(s.at));
      }
    }
  }
  const pairs: Contrast[] = [...practice].map(([confusedForm, days]) => ({
    confusedForm, state: days.size >= CONTRAST_CORRECT_DAYS ? 'retired' : 'open', correctDays: days.size,
    ...(days.size < CONTRAST_CORRECT_DAYS && retiredBefore.has(confusedForm) && { reopened: true }),
  }));
  return { pairs, pending, prompts };
}

export function contrastsFrom(signals: Signal[], zone: string, events: RecordedEvent[] = []): Contrasts {
  return contrastHistory(signals, zone, new Map(events.map(e => [e.id, e])), Infinity).contrasts;
}

export function contrastHistory(signals: Signal[], zone: string, events: ReadonlyMap<string, RecordedEvent>, after: number) {
  const byTarget = new Map<string, Observation[]>();
  for (const s of signals) {
    if (!s.at) continue;
    const own = byTarget.get(s.form) ?? [];
    own.push(s);
    byTarget.set(s.form, own);
  }
  if (events.size) includeUnassigned(byTarget, [...events.values()]);
  const recalls = new Map<string, Map<string, ComparisonRecall>>();
  const contrasts: Contrasts = new Map();
  for (const [form, own] of byTarget) {
    own.sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!) || (a.seq ?? 0) - (b.seq ?? 0));
    const { pairs, pending, prompts } = replay(own, zone, events, after);
    if (pairs.length) contrasts.set(form, pairs);
    if (pending.size) recalls.set(form, new Map([...pending].map(([other, event]) => [other, {
      eventId: event.id, seq: event.seq, due: addDays(learningDay(event.at!, zone), 1), prompts: [...prompts],
    }])));
  }
  return { contrasts, recalls };
}
