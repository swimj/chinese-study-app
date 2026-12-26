// The browser and the journal must agree on which text owns each UTF-16
// offset. Pinyin disclosures and labels are outside the selectable text.
export function answerParts(text, { form, pinyin }) {
  const index = text.indexOf(form);
  const before = index < 0 ? '' : text.slice(0, index);
  let after = index < 0 ? ' · ' + text : text.slice(index + form.length);
  // Older explanations can already annotate the expected form. Preserve glosses in parentheses.
  const annotation = after.match(/^\s*[（(]([^）)]+)[）)]/u);
  const compact = value => value.normalize('NFC').toLowerCase().replace(/\s/gu, '');
  if (annotation && compact(annotation[1]) === compact(pinyin)) after = after.slice(annotation[0].length);
  return { before, after, prepend: index < 0 };
}

// Compare wording for display only. The stored verdict already settled credit.
export function feedbackParts(attempt, result) {
  const { card, answer, gradeSource } = attempt;
  if (result.outcome === 'revealed')
    return { feedback: result.feedback, hook: result.hook.status === 'ready' ? result.hook.text : undefined };
  if (card.kind === 'recall' && result.correct === true) {
    const wording = text => text.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
    const response = wording(answer) !== wording(card.answer) ? answer : undefined;
    const prefix = card.answer + '\n';
    const comment = gradeSource === 'tutor' && result.feedback !== card.answer
      ? result.feedback.startsWith(prefix) ? result.feedback.slice(prefix.length) : result.feedback
      : undefined;
    return { response, feedback: card.answer, comment };
  }
  // Older correct results stored the whole explanation in feedback.
  const feedback = result.correct === true && gradeSource !== 'tutor'
    ? card.kind === 'revision' ? answer : card.answer
    : result.feedback;
  return { feedback, response: result.correct !== true || answer !== feedback ? answer : undefined };
}
