import { trackDisplay } from './display.js';
import { replyTarget } from './capture.js';

export function captureForReply(turns, index) {
  const turn = turns[index];
  if (turn.role !== 'assistant' || turn.kind === 'observation' || turn.lookingInto) return;
  const origin = turn.wordIntakeId
    ? turns.find(item => item.id === turn.wordIntakeId)
    : turns[index - 1];
  if (origin?.role === 'user' && origin.captureKind) return origin;
}

export function createTutorPreviews({ get, ui, persist, openExchange }) {
  const preview = get('tutor-preview');
  const announcement = get('tutor-announcement');
  const toggle = get('tutor-toggle');
  const questions = get('tutor-questions');
  const queue = [];
  let timer;
  let questionIds = [];
  let lastQuestion;

  function position() {
    if (preview.hidden) return;
    const form = get('word-form').getBoundingClientRect();
    const rail = get('chat-rail').getBoundingClientRect();
    const top = rail.bottom - toggle.offsetHeight - preview.offsetHeight - 12;
    announcement.classList.toggle('raised', form.bottom > top && form.top < rail.bottom);
  }
  window.addEventListener('scroll', position, { passive: true });
  window.visualViewport?.addEventListener('resize', position);

  function pause() {
    clearTimeout(timer);
    preview.classList.remove('fading');
  }
  function schedule() {
    pause();
    if (preview.hidden || preview.matches(':focus, :hover')) return;
    timer = setTimeout(() => {
      preview.classList.add('fading');
      timer = setTimeout(() => {
        queue.shift();
        showNext();
      }, 250);
    }, 7750);
  }
  preview.onfocus = preview.onpointerenter = pause;
  preview.onblur = preview.onpointerleave = schedule;
  preview.onclick = () => openExchange(queue[0].id);

  function showNext() {
    const turn = queue[0];
    preview.hidden = !turn;
    preview.firstElementChild.textContent = turn?.text || '';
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
  function render(state) {
    const turns = state.tutor;
    questionIds = turns.filter(turn => replyTarget(state, turn)).map(turn => turn.id).reverse();
    questions.hidden = !questionIds.length;
    questions.textContent = questionIds.length > 1 ? 'Next question' : 'View question';
    get('tutor-attention').hidden = !questionIds.length;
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
        queue.push(reply);
      }
      ui.waitingForTutor = pending;
      ui.newTutorQuestions = unread;
      persist();
      if (preview.hidden && queue.length) showNext();
    }
    toggle.classList.toggle('needs-reply', unread.length > 0);
  }
  return { track, render, opened };
}
