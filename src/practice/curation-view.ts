// The tutor compares encounters, timing and available next steps. Name the
// evidence here so new fields in the journal don't silently enter the request.
import type { CurationInput } from './curation-pool.ts';
import { emptySupply, type Planning } from './curation-supply.ts';
import { lookupView, lookupSourceView, type ReadingSense } from '../reading/lookup-encounters.ts';
import type { NoticedCorrection } from '../storage/record.ts';

function correction({ line, flawedForm, reach, form, relatedForms, note }: NoticedCorrection) {
  return { line, flawedForm, ...(reach && { reach }), form, relatedForms, note };
}

function sense({ pinyin, gloss, sentence, contextStart, source }: ReadingSense) {
  return { pinyin, gloss, sentence, contextStart, source: lookupSourceView(source) };
}

export function curationView({ asOf, today, excluded, knownContrasts, recentSkips, candidates, evidence }: CurationInput, planning: Pick<Planning, 'vacancies'> = emptySupply()) {
  const open = candidates.filter(c => c.eligibility?.open !== false);
  const cited = new Set(open.flatMap(c => [...c.events, ...(c.lookupCardEvents ?? [])]));
  return {
    vacancies: Math.min(planning.vacancies, open.filter(c => !c.request).length),
    asOf, today, excluded: Object.keys(excluded), ...(knownContrasts && { knownContrasts }),
    ...(recentSkips && { recentSkips }),
    candidates: open.map(c => {
      const { id, label, forms, sources, events, target, practice, prior, material } = c;
      return {
        id, label, forms, sources, events, learnerRequest: c.request?.detail,
        ...(c.eligibility?.mistake && { mistake: { kind: c.eligibility.mistake, event: c.eligibility.event } }),
        target: target && {
          kind: target.kind, gloss: target.gloss, pinyin: target.pinyin, origin: target.origin, createdAt: target.createdAt,
          correction: target.correction && correction(target.correction),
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
        messageSaves: c.messageSaves?.map(({ at, sentence, author, note }) => ({ at, sentence, author, note })),
        practiceSaves: c.practiceSaves?.map(({ at, sentence, note }) => ({ at, sentence, note })),
        readingSaves: c.readingSaves?.map(({ at, source }) => ({ at, source })),
        lookups: c.lookups?.map(lookupView),
        lookupCardEvents: c.lookupCardEvents, teaching: c.teaching,
        prior: prior && { at: prior.at, decision: prior.decision, focus: prior.focus, rationale: prior.rationale,
          infeasibilityReason: prior.infeasibilityReason },
      };
    }),
    evidence: evidence.filter(e => cited.has(e.seq)).map(e => ({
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
