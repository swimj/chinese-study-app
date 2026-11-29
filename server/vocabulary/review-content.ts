import type { VocabularyContent, VocabularyJson } from '../../src/domain/vocabulary-content.ts';
import { isSenseContentReconciliationPending } from '../db/sense-content-reconciliation-state.ts';

function object(value: VocabularyJson): Record<string, VocabularyJson> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function isContrast(content: VocabularyContent): boolean {
  return content.kind === 'exercise' && (content.exerciseType === 'contrast'
    || content.skill === 'contextual_selection' || object(content.assessment).responseMode === 'word_choice');
}

export function reviewContentUsable(wordId: string): boolean {
  return !isSenseContentReconciliationPending(wordId);
}
