// Whether a saved word earns practice is derived from the append-only record.
import type { WordIntake, SavedWordItem } from './word-intake.ts';
import type { Store } from '../storage/unit.ts';
import type { MessageAuthor } from '../tutor/message-selection.ts';
import type { LookupEncounter } from '../reading/lookup-encounters.ts';
import type { Notice } from '../tutor/situations/notice.ts';
import { meta, targets as recordTargets, type JudgmentRecord, type NewEvent, type RecordedEvent, type Target } from '../storage/record.ts';

/** Historical unconditional saves, retained until the encounter is rejudged. */
export const EXPLICIT_SOURCE = 'rule:admit-v1';
export const ADMIT_PROMPT = 'admit-v3';
export const admissionSource = (mode: 'live' | 'demo') =>
  (mode === 'live' ? 'model:' + (process.env.JOURNAL_MODEL || 'gpt-6.2-sol') : 'demo') + '/' + ADMIT_PROMPT;
export const isAdmission = (source: string) => /[:/]admit-v\d+$/.test(source);

export type AdmissionDecision = { form: string; admit: boolean; reason: string };
export type AdmissionInput = {
  forms: { form: string; pinyin: string; gloss: string; example: string }[];
  /** Present for a candidate derived from lookups. */
  origin?: 'lookup';
  sent: string;
  context?: string;
  replies: string[];
  explanation: string;
  /** null when an old save predates any record of the learner’s intent. */
  explicit: boolean | null;
};

type EncounterEvidence = {
  lookups?: LookupEncounter[];
  otherIntake: boolean;
  otherIntakeContext?: string;
  selectedInReading: boolean;
  selectedInMessage?: { quote: string; sentence: string; author: MessageAuthor };
  selectedInPractice?: { quote: string; cardSentence: string };
  /** A matching learner turn, shown so the judge can distinguish usage from quotation. */
  learnerChat?: string;
  /** Learner words a reflection notice identified as a reach for this form. */
  productionNeed?: string;
};
export type AdmissionRequest = Omit<AdmissionInput, 'forms'> & {
  forms: (AdmissionInput['forms'][number] & { encounters: EncounterEvidence })[];
};
/** v1 model requests predate the explicit flag and encounter evidence. */
export type AdmissionBody = {
  decisions: AdmissionDecision[];
  explicit?: boolean | null;
  request?: Omit<AdmissionInput, 'explicit' | 'forms'> & {
    explicit?: boolean | null;
    forms: (AdmissionInput['forms'][number] & { encounters?: EncounterEvidence })[];
  };
  failed?: string;
};

export const LEGACY_REASON = 'saved before admission was judged';
// Freeze this set when v2 first opens the journal. A much older noticed or
// imported target can become a saved word for the first time after that point.
export function legacySaves(db: Store, targets?: Target[]): Target[] {
  const ids = meta(db, 'legacy_admission_ids');
  if (ids) {
    const frozen: number[] = JSON.parse(ids);
    if (!targets) return recordTargets(db, frozen);
    const legacy = new Set(frozen);
    return targets.filter(t => legacy.has(t.id));
  }
  const from = meta(db, 'admit_from');
  return (targets ?? recordTargets(db)).filter(t => t.origin === 'saved' && (!from || t.createdAt <= from));
}
export const legacyAdmissionEvent = (t: Target) => 'legacy-admission-' + t.id;

function latestCompleted(judgments: JudgmentRecord[], matches: (source: string) => boolean) {
  const latest = new Map<string, JudgmentRecord>();
  for (const j of judgments) {
    if (!matches(j.source) || (j.body as { failed?: string }).failed) continue;
    const seen = latest.get(j.eventId);
    if (!seen || seen.at <= j.at) latest.set(j.eventId, j);
  }
  return latest;
}

// Scheduling still has one target per spelling. When several saves share it,
// use the most recent admitted intake's saved word. Following the save ID
// keeps a later correction separate from the immutable admission evidence.
export function admittedWords(judgments: JudgmentRecord[], intakes: WordIntake[], saved: SavedWordItem[]) {
  const words = new Map<string, SavedWordItem>();
  const latest = latestCompleted(judgments, isAdmission);
  const byId = new Map(saved.map(item => [item.id, item]));
  for (const intake of intakes) {
    const admission = latest.get(intake.id)?.body as AdmissionBody | undefined;
    if (!admission) continue;
    for (const id of intake.savedIds ?? []) {
      const item = byId.get(id);
      if (item && admission.decisions.some(d => d.admit && d.form === item.title)) words.set(item.title, item);
    }
  }
  return words;
}

/** The learner's latest withdrawal of each exact spelling, in ledger order.
 * Undo identifies the withdrawal it reverses, including when a later explicit save reopens practice. */
export function activeWithdrawals(events: readonly (NewEvent | RecordedEvent)[]) {
  const active = new Map<string, string>();
  for (const e of events) {
    if (e.kind !== 'admissionWithdrawn' && e.kind !== 'admissionWithdrawalUndone') continue;
    const form = e.targets?.[0];
    if (!form || e.targets?.length !== 1) throw new Error('A practice withdrawal requires one exact form');
    if (e.kind === 'admissionWithdrawn') active.set(form, e.id);
    else if (!e.ref) throw new Error('Undo requires the original withdrawal');
    else if (e.ref === active.get(form)) active.delete(form);
  }
  return active;
}

/** Which forms were assessed in each encounter, including unsuccessful attempts.
 * A notice about the same request to save a word is not independent usage. */
export function admissionFormsByEvent(judgments: JudgmentRecord[]) {
  const forms = new Map<string, Set<string>>();
  for (const j of judgments) {
    if (!isAdmission(j.source)) continue;
    const body = j.body as AdmissionBody;
    forms.set(j.eventId, new Set((body.request?.forms ?? body.decisions).map(d => d.form)));
  }
  return forms;
}

/** Preserve other encounters even when a rerun changes one event's decision. */
export function admitted(judgments: JudgmentRecord[], legacyTargets: Target[]): Map<string, string> {
  const out = new Map<string, string>();
  const latest = latestCompleted(judgments, isAdmission);
  for (const j of latest.values())
    for (const d of (j.body as AdmissionBody).decisions) if (d.admit) out.set(d.form, d.reason);
  for (const t of legacyTargets)
    if (!latest.has(legacyAdmissionEvent(t)) && !out.has(t.form)) out.set(t.form, LEGACY_REASON);
  return out;
}

/** The original submission and its clarification share an event. Neither stored
 * explanations, practice responses nor legacy review anchors are new encounters. */
export function withEncounterEvidence(
  input: AdmissionInput, events: RecordedEvent[], judgments: JudgmentRecord[], excludeIds: string[],
  lookups: LookupEncounter[] = [],
): AdmissionRequest {
  const excluded = new Set(excludeIds);
  const others = events.filter(e => !excluded.has(e.id) && !e.id.startsWith('legacy-admission-'));
  const latest = latestCompleted(judgments, isAdmission);
  const notices = latestCompleted(judgments, source => /[:/]notice-v\d+$/.test(source));
  const reaches = new Map<string, string>();
  for (const event of others) {
    if (event.kind !== 'reflect') continue;
    const notice = notices.get(event.id)?.body as Notice | undefined;
    for (const need of notice?.needs ?? []) reaches.set(need.form, need.evidence.slice(0, 240));
  }
  return {
    ...input,
    forms: input.forms.map(word => {
      const form = word.form;
      const other = others.findLast(e => (e.kind === 'addWord' && e.text === form) ||
        (latest.get(e.id)?.body as AdmissionBody | undefined)?.decisions.some(d => d.form === form));
      const priorContext = other && ((latest.get(other.id)?.body as AdmissionBody | undefined)?.request?.context
        ?? other.context.context ?? other.context.respondingTo);
      // Home may append the submission itself (e.g. "save 报备") to context.
      // Only compare source passages when ruling out a repeat of the current one.
      const source = input.context?.split('\n').filter(line => line !== input.sent).join('\n').trim();
      const samePassage = (text: string) => source && (source.includes(text) ||
        (source.length > form.length && text.includes(source)));
      // A selected single character is evidence. A character inside an arbitrary
      // passage could belong to a different word. Chat supplies its actual wording.
      const selected = (e: RecordedEvent) => e.kind === 'capture' &&
        (e.text === form || (form.length > 1 && e.text.includes(form)));
      const selectedInReading = others.some(e => e.surface === 'read' && selected(e) && !samePassage(e.text));
      // The selected word itself occurs in every context. Compare the card sentence
      // to avoid counting a lookup and a save from the same line as two encounters.
      const practice = others.findLast(e => e.surface === 'practice' && selected(e) &&
        typeof e.context.sentence === 'string' && !samePassage(e.context.sentence));
      const message = others.findLast(e => (e.surface === 'chat' || e.surface === 'tutor') && selected(e) &&
        typeof e.context.sentence === 'string' && !samePassage(e.context.sentence));
      const chat = others.findLast(e => e.kind === 'chat' && e.text.includes(form) && e.text !== form
        && !(typeof e.context.respondingTo === 'string' && e.context.respondingTo.includes(form))
        && !samePassage(e.text));
      const encounters: EncounterEvidence = { otherIntake: !!other, selectedInReading };
      if (practice && typeof practice.context.sentence === 'string')
        encounters.selectedInPractice = { quote: practice.text, cardSentence: practice.context.sentence };
      if (message) {
        const { sentence, author } = message.context;
        if (typeof sentence === 'string' && (author === 'learner' || author === 'tutor' || author === 'partner'))
          encounters.selectedInMessage = { quote: message.text, sentence, author };
      }
      if (typeof priorContext === 'string' && priorContext) encounters.otherIntakeContext = priorContext.slice(0, 300);
      const reading = lookups.filter(entry => entry.form === form);
      if (reading.length) encounters.lookups = reading;
      const reach = reaches.get(form);
      if (reach) encounters.productionNeed = reach;
      if (chat) {
        const start = Math.max(0, chat.text.indexOf(form) - 80);
        encounters.learnerChat = chat.text.slice(start, start + form.length + 160);
      }
      return { ...word, encounters };
    }),
  };
}
