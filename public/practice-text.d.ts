import type { State } from '../src/journal.ts';

type Attempt = State['attempts'][number];
export function answerParts(text: string, reading: { form: string; pinyin: string }): {
  before: string; after: string; prepend: boolean;
};
export function feedbackParts(attempt: Attempt, result: Attempt['result']): {
  feedback: string; response?: string; comment?: string; hook?: string;
};
