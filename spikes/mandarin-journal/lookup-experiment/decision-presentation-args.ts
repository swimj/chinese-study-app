import { defaultPresentation, type DecisionPresentation } from './decision-questions.ts';

export const presentationFlags = {
  window: { type: 'string', default: defaultPresentation.window },
  format: { type: 'string', default: defaultPresentation.format },
} as const;

export function readPresentation(values: { window?: string; format?: string }): DecisionPresentation {
  const { window = defaultPresentation.window, format = defaultPresentation.format } = values;
  if (window !== 'paragraph' && window !== 'sentence' && window !== 'clause') {
    throw new Error('Expected --window paragraph, sentence or clause');
  }
  if (format !== 'fields' && format !== 'named' && format !== 'inline') {
    throw new Error('Expected --format fields, named or inline');
  }
  return { window, format };
}
