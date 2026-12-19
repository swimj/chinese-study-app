// The tutor compares encounters, timing and available next steps. Name the
// evidence here so new fields in the journal don't silently enter the request.
import type { CurationInput } from './curation-pool.ts';
import { emptySupply, type Planning } from './curation-supply.ts';
import type { ReadingSense } from './lookup-encounters.ts';
import type { TextLookupSource } from './reader-lookup-input.ts';
import type { NoticedCorrection } from './record.ts';

function correction({ line, flawedForm, form, relatedForms, note }: NoticedCorrection) {
  return { line, flawedForm, form, relatedForms, note };
}

function sourceOf(source?: TextLookupSource) {
  if (source) return { kind: source.kind, part: source.kind === 'practice' ? source.part : undefined };
}

function sense({ pinyin, gloss, sentence, contextStart, source }: ReadingSense) {
  return { pinyin, gloss, sentence, contextStart, source: sourceOf(source) };
}

export function curationView({ asOf, today, excluded, knownContrasts, candidates, evidence }: CurationInput, planning: Planning = emptySupply()) {
  return {
    vacancies: planning.vacancies, prepared: planning.prepared,
    asOf, today, excluded: Object.keys(excluded), ...(knownContrasts && { knownContrasts }),
    candidates: candidates.map(c => {
      const { id, label, forms, sources, events, target, practice, prior, material } = c;
      const hosted = target?.hosted;
      return {
        id, label, forms, sources, events, learnerRequest: c.request?.detail,
        target: target && {
          kind: target.kind, gloss: target.gloss, pinyin: target.pinyin, origin: target.origin, createdAt: target.createdAt,
          correction: target.correction && correction(target.correction),
          hosted: hosted ? {
            addedAt: hosted.addedAt, lastPractisedAt: hosted.lastPractisedAt, dueAt: hosted.dueAt,
            attempts: hosted.attempts, incorrect: hosted.incorrect, lastIncorrectAt: hosted.lastIncorrectAt,
            recentMistakes: hosted.recentMistakes,
          } : undefined,
        },
        practice: practice && {
          newLesson: practice.newLesson, correction: practice.correction, contrast: practice.contrast,
          refresh: practice.refresh && !practice.due,
          ...(practice.due && { recallScheduled: true }),
        }, admission: c.admission, readCheck: c.readCheck,
        material: material && { source: material.source, reading: material.reading },
        // These are requests for less of a topic, even when the description
        // itself just names the subject.
        lessOfTheseTopics: c.topicPreferences?.map(({ description, at }) => ({ description, at })),
        observation: c.observation,
        readingSaves: c.readingSaves?.map(({ at, source }) => ({ at, source })),
        // Document identity can connect a save to a lookup in the same reading.
        lookups: c.lookups?.map(l => ({
          count: l.count, readingCount: l.readingCount, practiceCardCount: l.practiceCardCount, messageCount: l.messageCount,
          firstAt: l.firstAt, lastAt: l.lastAt, sentence: l.sentence, contextStart: l.contextStart,
          pinyin: l.pinyin, gloss: l.gloss,
          ...('source' in l ? { source: sourceOf(l.source) } : { documentId: l.documentId }),
        })),
        lookupCardEvents: c.lookupCardEvents, teaching: c.teaching,
        prior: prior && { at: prior.at, decision: prior.decision, focus: prior.focus, rationale: prior.rationale,
          infeasibilityReason: prior.infeasibilityReason },
      };
    }),
    evidence: evidence.map(e => ({
      seq: e.seq, at: e.at, kind: e.kind, surface: e.surface, text: e.text, targets: e.targets,
      respondingTo: e.respondingTo, tutorSaid: e.tutorSaid, signals: e.signals,
      forms: e.forms, difficulty: e.difficulty, explicitSave: e.explicitSave, triage: e.triage,
      intent: e.intent, sent: e.sent, intake: e.intake,
      sentences: e.sentences,
      correction: e.correction ? correction(e.correction as NoticedCorrection) : undefined,
      readingSense: e.readingSense ? sense(e.readingSense as ReadingSense) : undefined,
      sentence: e.sentence, help: e.help, form: e.form, meaning: e.meaning,
      exercise: e.exercise, format: e.format, correct: e.correct, outcome: e.outcome,
      recognition: e.recognition, taught: e.taught, reference: e.reference,
    })),
  };
}

export type CurationView = ReturnType<typeof curationView>;
