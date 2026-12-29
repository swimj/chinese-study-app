// Reconstruct the tutor's open subjects at the same cutoff as the encounters.
// The queue reserves work. Only shown work survives the loss of its card.
import { asPair } from './contrast-lessons.ts';
import { choiceForms, writtenForm } from './contrast.ts';
import type { Candidate } from './curation-pool.ts';
import { practiceDisplays, preparationHistory, servingDecisions } from './curation-storage.ts';
import type { Plan } from './curation-worker.ts';
import { deckForDisplay } from '../storage/evidence-storage.ts';
import { correctionNotice } from '../tutor/external-triage.ts';
import type { ReadingSense } from '../reading/lookup-encounters.ts';
import { correctionForms } from './noticed-lessons.ts';
import { attributedSlips } from './noticed-targets.ts';
import { catalogue } from './practice.ts';
import { hasPracticeSlice, readAttempts } from '../storage/practice-storage.ts';
import type { Signal } from './priority.ts';
import type { NoticedCorrection, RecordedEvent } from '../storage/record.ts';
import type { ExternalTriage } from '../tutor/situations/external-triage.ts';
import type { Notice } from '../tutor/situations/notice.ts';
import type { Store } from '../storage/unit.ts';

export type Eligibility = {
  open: boolean;
  reason: string;
  event?: number;
  decision?: string;
  mistake?: string;
  released?: { decision: string; reason: string };
};

type RecordOfLearning = {
  ledger: RecordedEvent[];
  byId: Map<string, RecordedEvent>;
  flagged: Set<string | null>;
  signals: Map<string, Signal[]>;
  notices: Map<string, Notice>;
  triage: Map<string, ExternalTriage>;
};

function sense(c: Candidate) {
  if (c.target?.senseId) return { id: c.target.senseId, gloss: c.target.gloss, pinyin: c.target.pinyin };
  return { id: c.lookups?.[0]?.acceptedSenseId ?? null,
    gloss: c.lookups?.[0]?.gloss ?? c.readCheck?.meaning ?? c.target?.gloss,
    pinyin: c.lookups?.[0]?.pinyin ?? c.readCheck?.pinyin ?? c.target?.pinyin };
}

// A lookup can become a target, and a saved quote can acquire a sense.
// A bare spelling must never consume every sense in the catalogue.
function subjects(candidates: Candidate[]) {
  const keys = new Map(candidates.map(c => [c.key, c]));
  const forms = new Map<string, Candidate[]>();
  for (const c of candidates) if (!c.request) for (const form of c.forms) {
    const group = forms.get(form) ?? [];
    group.push(c);
    forms.set(form, group);
  }
  function word(form: string, hint?: Partial<ReturnType<typeof sense>>) {
    const choices = forms.get(form) ?? [];
    if (hint?.id || hint?.gloss) {
      const matching = choices.filter(c => {
        const known = sense(c);
        if (hint.id && known.id) return hint.id === known.id;
        return known.gloss === hint.gloss && (!hint.pinyin || !known.pinyin || hint.pinyin === known.pinyin);
      });
      if (matching.length === 1) return matching[0];
      if (choices.length === 1 && !sense(choices[0]).gloss) return choices[0];
      return;
    }
    return choices.length === 1 ? choices[0] : choices.find(c => c.target || !c.lookups);
  }
  function members(plan: Plan) {
    const matched = new Set<Candidate>();
    const represented = new Set<string>();
    for (const member of plan.members) {
      if (member.request) continue;
      const exact = keys.get(member.key);
      if (exact) matched.add(exact);
      for (const form of member.forms) {
        represented.add(form);
        // A saved quote can lose its sole attached lookup when another
        // sense appears. Preserve both the original key and the taught sense.
        const subject = member.lookups ? word(form, sense(member)) : exact ?? word(form, sense(member));
        if (subject) matched.add(subject);
      }
    }
    // A requested expression or a tutor-supplied contrast companion may
    // have no separate member in the original comparison.
    for (const form of plan.forms) if (!represented.has(form)) {
      const subject = word(form);
      if (subject) matched.add(subject);
    }
    return [...matched];
  }
  return { keys, word, members };
}

export function pairKey(forms: string[]) {
  return JSON.stringify(forms.map(writtenForm).sort());
}

export function practiceList(db: Store, candidates: Candidate[], record: RecordOfLearning) {
  const { ledger, byId, flagged, signals, notices, triage } = record;
  const bySeq = new Map(ledger.map(e => [e.seq, e]));
  const { keys, word, members } = subjects(candidates);
  const attempts = hasPracticeSlice(db) ? readAttempts(db) : [];
  const forgotten = new Set(attempts.filter(a => a.checkOutcome === 'forgotten' && !a.flagged).map(a => a.card.id));
  const attemptsById = new Map(attempts.map(a => [a.id, a]));
  const shown = practiceDisplays(db);
  const served = servingDecisions(db);
  const plans = preparationHistory(db);
  const decisions = new Map(plans.map(row => [row.plan.id, row.plan]));
  const deck = hasPracticeSlice(db) ? deckForDisplay(db) : undefined;
  const waiting = new Set(deck?.cards.slice(deck.index).map(c => c.id));
  const acted = new Set<string>();
  const pairs = new Set<string>();
  const detached: string[] = [];
  const reserved = new Map<Candidate, Eligibility>();
  const released = new Map<Candidate, Eligibility['released']>();
  const notePair = (forms: string[]) => {
    if (forms.length === 2) pairs.add(pairKey(forms));
  };
  for (const c of candidates) {
    const old = c.target?.hosted;
    const missed = old?.lastIncorrectAt && (!old.lastPractisedAt || old.lastIncorrectAt >= old.lastPractisedAt);
    c.eligibility = c.request ? { open: true, reason: 'Learner request' }
      : missed ? { open: true, reason: 'Last imported answer missed', mistake: 'miss' }
      : old?.attempts || old?.lastPractisedAt ? { open: false, reason: 'Practised before import' }
      : { open: true, reason: 'Unpractised' };
  }
  for (const { plan, card } of plans) if (card) served.set(card, plan.id);

  // Event order works across imports, identical timestamps and converted
  // journals that have no answer dates. A mistake wins on its own card.
  for (const e of ledger) {
    const { kind, context, ref, seq } = e;
    const attempt = attemptsById.get(e.id);
    const bad = flagged.has(e.id) || attempt?.flagged;
    const card = kind === 'skip' && typeof context.cardId === 'string' ? context.cardId : ref;
    const action = ['answer', 'lesson', 'refresh', 'reminder', 'knownContrast'].includes(kind) ||
      kind === 'admissionWithdrawn' && card && served.has(card) ||
      kind === 'skip' && (context.skipExercise && !context.owed || context.contrastPair);
    if (action) {
      const plan = card ? decisions.get(served.get(card) ?? '') : undefined;
      // A flagged grade is never evidence. If it was the only proof of
      // display, count the prepared card at its cutoff, not as a new grade.
      if (bad) {
        if (plan && card && !shown.has(card)) shown.set(card, '');
        continue;
      }
      if (card) acted.add(card);
      const items = new Set(plan ? members(plan) : []);
      const add = (candidate?: Candidate) => { if (candidate) items.add(candidate); };
      const forms = new Set(e.targets);
      for (const signal of signals.get(e.id) ?? []) if (signal.exercise) forms.add(signal.form);
      if (kind === 'reminder' && typeof context.form === 'string') forms.add(context.form);
      if (context.correction) for (const form of correctionForms(context.correction as NoticedCorrection)) forms.add(form);
      const pair = asPair(context.contrastPair);
      if (pair) {
        notePair(pair);
        for (const form of pair) forms.add(form);
      }
      if (kind === 'answer' && (context.kind === 'recall' || context.kind === 'choice') &&
          typeof context.reference === 'string') {
        const seed = catalogue.find(c => c.id === card || c.prompt === context.prompt);
        const primary = e.targets[0] ?? seed?.expression ?? context.reference;
        forms.add(primary);
        const others = choiceForms(primary, context.reference, context.choices ?? seed?.choices);
        if (others.length === 1) {
          notePair([primary, others[0]]);
          forms.add(others[0]);
        }
      }
      if (typeof context.externalNoteId === 'string') {
        const note = byId.get(context.externalNoteId);
        if (note) add(keys.get('event:' + note.seq));
      }
      const reading = (context.readingSense as ReadingSense | undefined) ?? attempt?.card.readingSense;
      const hint = context.kind === 'read' && typeof context.meaning === 'string'
        ? { gloss: context.meaning, pinyin: context.pinyin as string | undefined }
        : reading ? { id: reading.acceptedSenseId, gloss: reading.gloss, pinyin: reading.pinyin }
        : typeof context.savedSenseId === 'string' ? { id: context.savedSenseId } : undefined;
      for (const form of forms) {
        if (!plan?.members.some(m => !m.request && m.forms.includes(form))) add(word(form, hint));
      }
      const mistake = kind === 'refresh' && card && forgotten.has(card) ? 'forgotten'
        : kind !== 'answer' ? undefined
        : context.recognition === 'not_known' ? 'didn’t know'
        : context.outcome === 'revealed' ? 'revealed'
        : context.correct === false || signals.get(e.id)?.some(s => s.role === 'missed') ? 'miss' : undefined;
      for (const c of items) {
        c.eligibility = { open: !!mistake, reason: mistake ?? 'Practised', event: seq, decision: plan?.id, mistake };
      }
    }
    if (bad) continue;
    const route = triage.get(e.id);
    const notice = route ? correctionNotice(route) : notices.get(e.id);
    // A meaning question can produce a "need". Reuse the attribution for
    // correction lessons, including a new slip on an already known target.
    const slips = notice && attributedSlips(e, notice);
    for (const signal of signals.get(e.id) ?? []) {
      const reach = kind === 'chat' && signal.role === 'needed' && !slips?.has(signal.form);
      if (!reach && signal.role !== 'flawed' && !slips?.has(signal.form)) continue;
      const c = word(signal.form);
      if (c) c.eligibility = reach ? { open: true, reason: 'Reached for expression', event: seq }
        : { open: true, reason: 'Noticed slip', event: seq, mistake: 'slip' };
    }
  }

  for (const { plan, card, status, detail } of plans) {
    const items = members(plan);
    const pending = status === 'selected';
    const assigned = status === 'assigned' && card && !acted.has(card);
    const active = pending || status === 'ready' || status === 'reserve' || assigned && waiting.has(card);
    const display = card ? shown.get(card) : undefined;
    if (active) {
      const reason = pending ? 'Being prepared' : assigned ? 'In the deck' : 'Prepared';
      for (const c of items) {
        // A requested exercise stays queued behind the chat lesson. It
        // must leave the expression available for the lesson itself.
        if (c.practice?.correction && c.target?.correction &&
            byId.get(c.target.correction.eventId)?.kind === 'chat' && plan.members.some(m => m.request)) continue;
        reserved.set(c, { open: false, reason, decision: plan.id });
      }
    } else if (card && acted.has(card)) {
      // The grade, lesson or skip above is stronger evidence than a display receipt.
    } else if (display !== undefined) {
      for (const c of items) {
        const last = c.eligibility?.event;
        if (last && last > (plan.cutoff ?? 0) && (bySeq.get(last)?.at ?? '') >= display) continue;
        c.eligibility = { open: false, reason: 'Shown', decision: plan.id };
      }
    } else {
      if (assigned) detached.push(plan.id);
      for (const c of items) if ((c.eligibility?.event ?? 0) <= (plan.cutoff ?? Infinity))
        released.set(c, { decision: plan.id, reason: assigned ? 'Left the deck unseen' : detail });
      continue;
    }
    if (plan.group.objectives.includes('contrast') || plan.group.pair) notePair(plan.forms);
  }
  for (const c of candidates) {
    const reservation = reserved.get(c);
    if (reservation) c.eligibility = reservation;
    else if (c.eligibility?.open && released.has(c)) c.eligibility.released = released.get(c);
  }
  return { pairs: [...pairs], detached };
}
