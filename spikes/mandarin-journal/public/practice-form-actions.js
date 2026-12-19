// Every active card uses this footer, including lessons and cards with teaching beats.
export function appendPracticeFormActions(container, { card, skipItems, removalForms, answered }, submit) {
  if (!card.canDismissContrast && !skipItems.length && !removalForms.length) return;
  const actions = document.createElement('div');
  actions.className = 'practice-skip-actions';
  function actionButton(key, label, fields) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.className = 'text-button';
    button.dataset.mutation = '';
    button.setAttribute('aria-keyshortcuts', key);
    button.onclick = () => submit({ cardId: card.id, ...fields });
    return button;
  }
  function expression(form) {
    const word = document.createElement('span');
    word.lang = 'zh';
    word.textContent = form;
    return word;
  }
  if (card.canDismissContrast && !answered) {
    actions.append(
      actionButton('K', 'I already know this', { type: 'contrastFeedback', response: 'known' }),
      actionButton('S', 'Skip for today', { type: 'contrastFeedback', response: 'skip' }),
    );
  }
  for (const { form, attemptId } of skipItems) {
    const skip = actionButton('S', 'Skip for today', { type: 'skipForToday', attemptId, form });
    if (skipItems.length > 1 || (answered && removalForms.length > 1))
      skip.replaceChildren('Skip ', expression(form), ' for today');
    actions.append(skip);
  }

  const multiple = removalForms.length > 1;
  let removals = actions;
  if (multiple && !answered) {
    // Choosing a word may reveal a recall target. Keep the names folded until requested.
    removals = document.createElement('details');
    removals.className = 'practice-removal-choices';
    const summary = document.createElement('summary');
    summary.textContent = 'Not worth studying…';
    summary.setAttribute('aria-keyshortcuts', 'N');
    removals.append(summary);
    actions.append(removals);
  }
  for (const form of removalForms) {
    const remove = actionButton('N', 'Not worth studying', { type: 'withdrawAdmission', ...(form && { form }) });
    if (multiple || (form && card.kind === 'open')) remove.append(' · ', expression(form));
    removals.append(remove);
  }
  container.append(actions);
}
