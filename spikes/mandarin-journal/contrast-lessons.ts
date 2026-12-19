import { writtenForm } from './contrast.ts';
import type { Candidate } from './curation-pool.ts';
import type { RecordedEvent } from './record.ts';

export type Pair = [string, string];
export type ContrastQuiz = {
  id: string; prompt: string; answer: string; explanation: string;
  kind: 'choice'; choices: Pair; contrastPair: Pair; followUpTo: string;
  source: string; sourceIsEncounter: true;
};

export function asPair(forms: unknown): Pair | undefined {
  if (!Array.isArray(forms) || forms.length !== 2 || !forms.every(f => typeof f === 'string')) return;
  const [a, b] = forms.map(writtenForm);
  if (a !== b && [a, b].every(f => /^[\p{Script=Han}·…]+$/u.test(f))) return [a, b];
}

export function knowsPair(known: Pair[], forms: string[]) {
  const pair = asPair(forms);
  return !!pair && known.some(p => p.includes(pair[0]) && p.includes(pair[1]));
}

// Only learner activity in these members can anchor the lesson. In particular,
// neither occurrence in an untapped passage nor a tutor's proposed target counts.
export function contrastEncounter(pair: Pair, members: Candidate[], events: RecordedEvent[]) {
  const evidence = pair.map(form => {
    for (const member of members) {
      const lookup = member.lookups?.find(l => writtenForm(l.form) === form);
      if (lookup) return lookup.sentence || lookup.form;
      if (member.forms.some(f => writtenForm(f) === form) &&
          member.sources.some(s => s === 'reading-save' || s === 'explicit-save'))
        return member.readingSaves?.find(save => save.source)?.source?.sentence ?? form;
    }
    for (const event of events) {
      const { kind, context, text } = event;
      if (kind === 'chat' || kind === 'ask' || kind === 'annotation' || kind === 'externalLearningMoment' ||
          kind === 'addWord' || kind === 'answer' && context.kind === 'open') {
        if (text.includes(form)) return text;
      }
    }
  });
  const [first, second] = evidence;
  if (!first && !second) return;
  const forms: Pair = first ? pair : [pair[1], pair[0]];
  return { forms, encounter: [...new Set(evidence.filter(Boolean))].join('\n') };
}
