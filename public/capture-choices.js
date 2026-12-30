import { setComposerValue } from './composers.js';

const labels = {
  explain: 'What does this mean?',
  wording: 'Check my wording',
  understanding: 'Check my understanding',
  tone: 'What tone does this have?',
  read: 'Help me read this',
  sense: 'Help me make sense of this',
  keep: 'Just keep it',
  custom: 'Something else…',
};
const prompts = {
  understanding: 'What do you think it means?',
  tone: 'What happened just before this?',
  custom: 'What would you like to ask?',
};

function defaults(kind, text) {
  if (kind === 'photo') return ['read', 'sense'];
  return [/^[\p{Script=Han}]{1,4}$/u.test(text) ? 'explain' : 'wording', 'understanding'];
}

export function createCaptureChoices({ get, guide, getReply, onSelect, onDraft }) {
  const panel = get('stash-guide');
  const choices = get('stash-actions');
  const aside = get('stash-aside');
  const suggestion = get('stash-suggestion');
  const dash = aside.querySelector('.stash-dash');
  const follow = get('stash-follow');
  const field = get('stash-response');
  const confirm = get('stash-confirm');
  let pending;
  let revealTimer;
  let sealTimer;
  let selected;
  let offered;

  function stop() {
    pending = undefined;
    clearTimeout(revealTimer);
    clearTimeout(sealTimer);
    aside.classList.remove('drawing');
  }
  function close() {
    stop();
    selected = undefined;
    panel.hidden = true;
    follow.hidden = true;
    choices.hidden = false;
    aside.hidden = true;
  }
  function updateConfirm() {
    const empty = !field.value.trim();
    confirm.hidden = empty && selected === 'custom';
    confirm.textContent = empty && selected === 'understanding' ? 'Show meaning' : 'Ask';
  }
  function choose(intent, reply = getReply(intent), resume = false) {
    if (!prompts[intent]) {
      onSelect({ captureIntent: intent });
      return;
    }
    stop();
    selected = intent;
    choices.hidden = aside.hidden = true;
    follow.hidden = false;
    get('stash-prompt').textContent = prompts[intent];
    setComposerValue(field, reply);
    field.placeholder = intent === 'custom' ? 'Your question' : 'Optional';
    updateConfirm();
    if (resume) return;
    onDraft(intent, reply);
    field.focus();
  }
  field.oninput = () => {
    updateConfirm();
    onDraft(selected, field.value);
  };
  function confirmChoice() {
    if (!selected || confirm.hidden) return;
    const value = field.value.trim();
    if (selected === 'custom') onSelect({ captureIntent: selected, question: value });
    else onSelect({ captureIntent: selected, ...(value && { response: value }) });
  }
  suggestion.onclick = () => onSelect({ captureIntent: 'custom', question: suggestion.textContent });
  function show({ kind, text, attachmentId, focus }, restore) {
    close();
    const request = { kind, text, attachmentId, focus };
    pending = request;
    panel.hidden = false;
    choices.replaceChildren();
    suggestion.hidden = dash.hidden = true;
    function reveal(actions) {
      offered = actions;
      const focusFirst = get('word-form').contains(choices.ownerDocument.activeElement);
      for (const intent of [...actions, 'keep', 'custom']) {
        const button = choices.ownerDocument.createElement('button');
        button.type = 'button';
        button.textContent = labels[intent];
        button.dataset.intent = intent;
        button.onclick = () => choose(intent);
        choices.append(button);
      }
      if (focusFirst) choices.firstElementChild.focus();
    }
    if (restore) {
      reveal(restore.actions || defaults(kind, text));
      if (restore.suggestion) {
        aside.hidden = false;
        settle(restore.suggestion);
      }
      if (restore.intent) choose(restore.intent, restore.value, !!restore.actions);
      return;
    }
    function settle(question) {
      aside.classList.remove('drawing');
      dash.hidden = !!question;
      suggestion.hidden = !question;
      suggestion.textContent = question || '';
    }
    revealTimer = setTimeout(() => {
      reveal(defaults(kind, text));
      aside.hidden = false;
      aside.classList.add('drawing');
      sealTimer = setTimeout(() => settle(null), 950);
    }, 250);
    function finish(result) {
      if (pending !== request) return;
      stop();
      if (!choices.childElementCount) reveal(result?.actions || defaults(kind, text));
      aside.hidden = aside.hidden && !result?.suggestion;
      settle(result?.suggestion);
    }
    guide(request).then(finish, () => finish(null));
  }
  // Ignore late suggestions once the learner has chosen. Reopen these same
  // controls on retry after a reload without asking the guide again.
  function freeze() {
    stop();
    return { actions: offered, intent: selected, value: selected && field.value,
      suggestion: suggestion.hidden ? undefined : suggestion.textContent };
  }
  function target(intent) {
    if (selected) return confirm;
    if (intent === 'custom') return suggestion;
    return Array.from(choices.children).find(button => button.dataset.intent === intent);
  }
  function back() {
    if (!selected) return false;
    const intent = selected;
    selected = undefined;
    follow.hidden = true;
    choices.hidden = false;
    aside.hidden = suggestion.hidden;
    Array.from(choices.children).find(button => button.dataset.intent === intent)?.focus();
    return true;
  }
  return { show, close, back, freeze, target, confirmChoice, get open() { return !panel.hidden; } };
}
