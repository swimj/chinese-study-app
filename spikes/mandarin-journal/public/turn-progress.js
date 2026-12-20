import { attachmentUrl } from './capture.js';

// Practice shows the same small ellipsis for routine waits. The live region
// enclosing it still announces what the learner is waiting for.
export function practiceWait(label) {
  const mark = document.createElement('span');
  mark.className = 'practice-wait';
  const text = document.createElement('span');
  text.className = 'sr';
  text.textContent = label;
  mark.append(text);
  return mark;
}

// One foreground action at a time. Keep its temporary content beside the control
// that submitted it, outside the journal's committed conversation and practice data.
export function createTurnProgress({ get, retryPending }) {
  const box = document.createElement('div');
  box.className = 'turn-progress';
  const image = document.createElement('img');
  image.className = 'turn-attachment';
  image.alt = 'Submitted screenshot';
  const submitted = document.createElement('p');
  submitted.className = 'turn-submitted';
  const source = document.createElement('p');
  source.className = 'turn-source';
  const footer = document.createElement('div');
  footer.className = 'turn-progress-line';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'Retry';
  retry.dataset.turnRetry = '';
  retry.onclick = retryPending;
  footer.append(status, retry);
  box.append(image, submitted, source, footer);

  // Keep the same nodes through navigation, retry, and unrelated state renders.
  function show(container, { before = null, text = '', context = '', attachmentId, label }, { busy, error }) {
    const focusingRetry = document.activeElement === retry;
    if (box.parentElement !== container) container.insertBefore(box, before);
    const screenshot = attachmentUrl(attachmentId);
    image.hidden = !screenshot;
    if (screenshot && image.getAttribute('src') !== screenshot) image.src = screenshot;
    else if (!screenshot) image.removeAttribute('src');
    if (submitted.textContent !== text) submitted.textContent = text;
    submitted.hidden = !text;
    if (source.textContent !== context) source.textContent = context;
    source.hidden = !context;
    const message = busy ? label : error || 'The journal hasn’t confirmed this yet.';
    const waitingInPractice = busy && container.closest('.practice-paper') !== null;
    if (status.textContent !== message || Boolean(status.firstElementChild) !== waitingInPractice)
      status.replaceChildren(waitingInPractice ? practiceWait(message) : message);
    box.classList.toggle('turn-working', busy);
    retry.hidden = busy;
    if (focusingRetry && busy) {
      status.tabIndex = -1;
      status.focus({ preventScroll: true });
    }
  }

  function render(pending) {
    const { action, state } = pending;
    const practice = get('practice-body');
    const exercise = practice.querySelector('.exercise');
    // Leave the prompt and teaching visible. The submitted answer takes the
    // place of its editable control until the journal returns the result.
    const onCard = action?.cardId && action.cardId === state?.practice.card?.id;
    const answering = action?.type === 'answer' && onCard && !state.practice.result;
    const focusedInput = answering && exercise?.contains(document.activeElement) && !box.contains(document.activeElement);
    exercise?.classList.toggle('answer-submitted', Boolean(answering));
    switch (action?.type) {
      case 'capture': {
        const form = get('word-form');
        show(form.parentElement, {
          before: form, text: action.text, context: action.context, attachmentId: action.attachmentId, label: 'Sending…',
        }, pending);
        return;
      }
      case 'reflect':
        if (state && (!action.threadId || action.threadId === state.activeThreadId)) {
          show(get('chat-messages'), { label: 'Reflecting…' }, pending);
          return;
        }
        break;
      case 'answer':
        if (!onCard || !exercise) break;
        show(exercise, { text: answering ? action.answer : '', label: 'Checking your answer…' }, pending);
        if (focusedInput) {
          status.tabIndex = -1;
          status.focus({ preventScroll: true });
        }
        return;
      case 'practice':
        show(practice, { label: 'Preparing practice…' }, pending);
        return;
      case 'wrapPractice':
        show(practice, { label: 'Wrapping up…' }, pending);
        return;
      case 'undoAdmissionWithdrawal':
        show(practice, { label: 'Restoring to practice…' }, pending);
        return;
      case 'contrastFeedback':
        if (onCard) {
          show(practice, { label: action.response === 'known' ? 'Moving on…' : 'Skipping for today…' }, pending);
          return;
        }
        break;
      case 'withdrawAdmission':
      case 'skipForToday':
        if (onCard) {
          const label = action.type === 'withdrawAdmission' ? 'Removing from practice…' : 'Skipping for today…';
          show(practice, { label }, pending);
          return;
        }
        break;
      case 'skipExercise':
      case 'next':
        if (onCard) {
          const label = state.practice.session?.last ? 'Finishing the session…' : 'Getting the next exercise…';
          show(practice, { label }, pending);
          return;
        }
    }
    box.remove();
  }
  return { render };
}
