import { trackDisplay } from './display.js';
import { replyTarget, wordForTurn } from './capture.js';

export function captureForReply(turns, index) {
  const turn = turns[index];
  if (turn.role !== 'assistant' || turn.kind === 'observation' || turn.lookingInto) return;
  const origin = turn.wordIntakeId
    ? turns.find(item => item.id === turn.wordIntakeId)
    : turns[index - 1];
  if (origin?.role === 'user' && origin.captureKind) return origin;
}

export function createTutorPreviews({ get, ui, persist, openExchange, wordSwitch }) {
  const bubble = get('tutor-bubble');
  const preview = get('tutor-preview');
  const announcement = get('tutor-announcement');
  const toggle = get('tutor-toggle');
  const questions = get('tutor-questions');
  const queue = [];
  let timer;
  let held = false;
  let expired = false;
  let state;
  let turns;
  let shown;
  let questionIds = [];
  let foregroundQuestion = false;
  let lastQuestion;

  function position() {
    if (bubble.hidden || announcement.parentElement.id === 'home-reply') return;
    const form = get('word-form').getBoundingClientRect();
    const rail = get('chat-rail').getBoundingClientRect();
    const top = rail.bottom - toggle.offsetHeight - bubble.offsetHeight - 12;
    announcement.classList.toggle('raised', form.bottom > top && form.top < rail.bottom);
  }
  window.addEventListener('scroll', position, { passive: true });
  window.visualViewport?.addEventListener('resize', position);

  function pause() {
    clearTimeout(timer);
    expired = false;
    bubble.classList.remove('fading');
  }
  // Expiring a previous inline answer can move everything below Stash.
  // Keep its original deadline and advance the queue when the save finishes.
  function holdInline(waiting) {
    held = waiting && announcement.parentElement.id === 'home-reply';
    if (held) bubble.classList.remove('fading');
    else if (expired) advance();
  }
  function advance() {
    if (held) {
      expired = true;
      return;
    }
    queue.shift();
    showNext();
  }
  function schedule() {
    pause();
    if (bubble.hidden || bubble.matches(':focus-within, :hover')) return;
    timer = setTimeout(() => {
      if (!held) bubble.classList.add('fading');
      timer = setTimeout(advance, 250);
    }, 7750);
  }
  bubble.addEventListener('focusin', pause);
  bubble.addEventListener('focusout', schedule);
  bubble.onpointerenter = pause;
  bubble.onpointerleave = schedule;
  preview.onclick = () => openExchange(queue[0]);

  function showNext() {
    // A correction can arrive while a preview is on screen or waiting in line.
    const turn = queue.length && turns.find(turn => turn.id === queue[0]);
    const item = turn && wordForTurn(state, turn);
    const stamp = JSON.stringify([turn?.id, turn?.text, item?.switchTo]);
    if (stamp === shown) return;
    shown = stamp;
    bubble.hidden = !turn;
    preview.firstElementChild.textContent = turn?.text || '';
    preview.nextElementSibling?.remove();
    if (item?.switchTo) preview.after(wordSwitch(item, () => preview));
    if (turn) trackDisplay(preview.firstElementChild, { kind: 'tutor', id: turn.id });
    position();
    schedule();
  }
  function opened() {
    queue.length = 0;
    showNext();
    toggle.classList.remove('needs-reply');
    if (ui.newTutorQuestions?.length) {
      delete ui.newTutorQuestions;
      persist();
    }
  }
  questions.onclick = () => {
    lastQuestion = questionIds[(questionIds.indexOf(lastQuestion) + 1) % questionIds.length];
    openExchange(lastQuestion);
  };

  function track(result) {
    if (!['word', 'tutor'].includes(result.kind)) return;
    ui.waitingForTutor ??= [];
    if (!ui.waitingForTutor.includes(result.id)) ui.waitingForTutor.push(result.id);
  }
  function render(updated, conversation, inHistory) {
    state = updated;
    turns = conversation;
    const waiting = turns.filter(turn => replyTarget(state, turn));
    questionIds = waiting.map(turn => turn.id).reverse();
    // Keep all questions reachable inside Tutor. A background clarification
    // already has a row in History and must not add a control above the draft.
    foregroundQuestion = waiting.some(turn => !inHistory(turn.captureQuestionId || turn.wordIntakeId));
    questions.hidden = !questionIds.length;
    questions.textContent = questionIds.length > 1 ? 'Next question' : 'View question';
    function needsAttention(turn) {
      if (questionIds.includes(turn.id)) return true;
      return !turn.captureQuestionId && !turn.wordIntakeId && /[?？]\s*$/u.test(turn.text);
    }
    const unread = (ui.newTutorQuestions || []).filter(id => {
      const turn = turns.find(item => item.id === id);
      return turn && needsAttention(turn);
    });
    if (ui.waitingForTutor?.length || unread.length !== (ui.newTutorQuestions?.length ?? 0)) {
      const pending = [];
      for (const id of ui.waitingForTutor || []) {
        const index = turns.findIndex(turn => turn.role === 'user' && turn.id === id);
        if (index < 0) continue;
        const word = state.wordIntakes.find(item => item.id === id);
        if (word?.status === 'pending') {
          pending.push(id);
          continue;
        }
        const reply = word
          ? turns.find(turn => turn.role === 'assistant' && turn.wordRequestId === word.requestId)
          : turns[index + 1];
        if (!reply || reply.role !== 'assistant' || !reply.id || ui.tutorOpen) continue;
        if (needsAttention(reply)) unread.push(reply.id);
        queue.push(reply.id);
      }
      ui.waitingForTutor = pending;
      ui.newTutorQuestions = unread;
      persist();
    }
    showNext();
    toggle.classList.toggle('needs-reply', unread.length > 0);
  }
  return { track, render, opened, holdInline, hasForegroundQuestion: () => foregroundQuestion };
}
