import { historyView } from '../../test/history-view.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Window } from 'happy-dom';
import { initialReading } from '../reading/reading.ts';

const noteId = 'external-note';
const wordId = 'saved-word';
const noteHref = '#home/save/saved%3A' + noteId;
const legacyHref = '#scrapbook/piece/saved%3A' + noteId;
const detail = '“我刚才再去了。”\n\n又 came up in our chat.\n\nChatGPT feedback · Use 又 for an action that already happened.';

async function until(check) {
  for (let i = 0; i < 160; i++) {
    const result = check();
    if (result) return result;
    await delay(20);
  }
  assert.fail('Journal UI did not reach the expected state at ' + location.hash);
}

test('the saved note updates in place through retry and links its destinations and original wording', async t => {
  const window = new Window({ url: 'http://localhost/' + legacyHref, settings: { disableCSSFileLoading: true } });
  const { document } = window;
  const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
  document.write(html);
  const globals = {
    window, document, location: window.location, history: window.history, sessionStorage: window.sessionStorage,
    matchMedia: window.matchMedia.bind(window), requestAnimationFrame: window.requestAnimationFrame.bind(window),
    setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    ResizeObserver: window.ResizeObserver, CSS: window.CSS, Event: window.Event, Node: window.Node, NodeFilter: window.NodeFilter,
    Option: function (text, value) {
      const option = document.createElement('option');
      option.text = text;
      option.value = value;
      return option;
    },
  };
  const card = { id: 'card', externalNoteId: noteId, kind: 'open', format: 'express', prompt: 'Tell a friend what happened again.' };
  const note = { id: noteId, kind: 'Note', title: 'Repeat visits', source: 'External tutor · ChatGPT', detail, triage: { status: 'pending' } };
  const state = {
    mode: 'demo', settings: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, notice: '',
    activeThreadId: 'first', threads: [{ id: 'first', title: 'Conversation' }], chat: [], tutor: [],
    activity: [], annotationThreads: [], reflections: [],
    board: { deletedPieces: [] }, reading: initialReading(), saved: [note], wordIntakes: [],
    practice: { mode: 'Daily mix', card, result: null, done: false },
    // Public state resolves the note ID for historical cards as well as newly prepared ones.
    attempts: [
      { id: 'correction', card: { ...card, id: 'recall', kind: 'recall', format: undefined, correction: { eventId: noteId } },
        answer: '我刚才又去了。', result: { correct: null, feedback: '' } },
      { id: 'word', card: { ...card, id: 'word-recall', kind: 'recall', format: undefined, savedWordId: wordId },
        answer: '又', result: { correct: null, feedback: '' } },
    ],
  };
  state.reading.documents = [];
  state.reading.recentIds = [];
  const actions = [];
  globals.fetch = async (path, options) => {
    if (path === '/api/practice') return Response.json({ ...state, observations: [] });
    if (path.startsWith('/api/practice/attempt?')) {
      const id = new URL(path, window.location.href).searchParams.get('attemptId');
      const attempt = state.attempts.find(a => a.id === id);
      assert.ok(attempt);
      return { ok: true, json: async () => ({ revision: 0, attempt }) };
    }
    if (path === '/api/action') {
      const action = JSON.parse(options.body);
      actions.push(action);
      if (action.type === 'retryExternalTriage') note.triage = { status: 'pending' };
      if (action.type === 'retryWord') state.wordIntakes.find(item => item.id === action.intakeId).status = 'pending';
    }
    return Response.json(historyView(state, path));
  };
  const savedGlobals = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => {
    for (const [key, descriptor] of Object.entries(savedGlobals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
    return window.happyDOM.close();
  });

  await import('../../public/app.js');
  const cardFor = id => document.querySelector('[data-save-key="saved:' + id + '"]');
  const noteCard = () => cardFor(noteId);
  const outcome = () => noteCard()?.querySelector('.external-triage');
  await until(() => outcome()?.textContent.includes('Checking where this note fits'));
  assert.equal(noteCard().querySelector('.external-quote').textContent, detail);
  note.triage = { status: 'failed' };
  const retry = await until(() => outcome()?.querySelector('button:not(:disabled)'));
  assert.equal(window.location.hash, noteHref);
  assert.ok(document.activeElement.matches('.history-entry[aria-expanded="true"]'));
  assert.equal(retry.textContent, 'Retry note review');
  retry.focus();
  retry.click();
  await until(() => outcome()?.textContent.includes('Checking where this note fits'));
  assert.ok(document.activeElement === outcome());
  assert.deepEqual(actions.map(({ type, noteId }) => ({ type, noteId })), [{ type: 'retryExternalTriage', noteId }]);

  note.triage = {
    status: 'done', words: [{ form: '又', intakeId: 'intake' }], corrections: ['再 → 又'], material: true,
    reason: 'There is a word and a contrast worth revisiting.',
  };
  state.saved.push({ id: wordId, kind: 'Word', title: '又', word: { meaning: 'again' } });
  state.wordIntakes.push({ id: 'intake', requestId: 'request', externalNoteId: noteId, status: 'ready', savedIds: [wordId] });
  state.tutor.push({ role: 'assistant', wordIntakeId: 'intake', wordRequestId: 'request', text: 'Again.' });
  await until(() => outcome()?.querySelector('ul'));
  assert.equal(noteCard().querySelector('.external-quote').textContent, detail);
  assert.deepEqual([...outcome().querySelectorAll('li')].map(li => li.textContent), ['Word intake · 又', 'Noticed correction · 再 → 又', 'Practice material']);
  assert.ok(document.activeElement === outcome());
  assert.equal(outcome().querySelector('p').textContent, note.triage.reason);
  assert.equal(outcome().querySelector('a').hash, '#home/save/saved%3A' + wordId);
  assert.equal(document.querySelector('#tutor-history a').hash, noteHref);
  outcome().querySelector('a').click();
  const back = await until(() => cardFor(wordId)?.querySelector('a'));
  assert.equal(back.hash, noteHref);
  back.click();
  await until(noteCard);
  assert.equal(document.querySelector('.history-preview .external-quote').textContent, detail);
  assert.equal(document.querySelector('.history-preview a').hash, '#home/save/saved%3A' + wordId);
  const ids = [...document.querySelectorAll('[id]')].map(el => el.id);
  assert.equal(ids.length, new Set(ids).size);

  for (const [route, selector] of [
    ['#practice', '#practice-body'], ['#practice/attempt/correction', '#attempt-detail'], ['#practice/attempt/word', '#attempt-detail'],
  ]) {
    const previous = document.querySelector('#attempt-detail [aria-controls="practice-note"]');
    window.location.hash = route;
    const opener = await until(() => {
      const button = document.querySelector(selector + ' [aria-controls="practice-note"]');
      return document.body.dataset.view === 'practice' && button !== previous && button;
    });
    assert.equal(opener.textContent, 'Original tutor note');
    opener.click();
    const dialog = document.querySelector('#practice-note');
    await until(() => dialog.open);
    assert.deepEqual([...dialog.querySelector('.practice-note-body').children].map(el => el.textContent),
      [note.source, note.title, detail]);
    dialog.querySelector('button').click();
    assert.equal(dialog.open, false);
    assert.equal(window.location.hash, route);
  }

  assert.equal(actions.length, 1);

  async function revisitNote() {
    // Leaving practice refreshes the full journal, including edits from another tab.
    window.location.hash = '#practice/attempt/word';
    await until(() => document.body.dataset.view === 'practice' && document.querySelector('#attempt-detail'));
    window.location.hash = noteHref;
    await until(() => document.body.dataset.view === 'home' && noteCard());
  }
  for (const material of [false, true]) {
    note.triage = { status: 'done', words: [], corrections: [], material, reason: 'A place for this moment.' };
    await revisitNote();
    await until(() => outcome()?.querySelector('li')?.textContent === (material ? 'Practice material' : 'Saved note'));
    assert.equal(outcome().querySelectorAll('li').length, 1);
  }

  const intake = state.wordIntakes[0];
  Object.assign(intake, { text: '行', status: 'pending', savedIds: [] });
  note.triage = { status: 'done', words: [{ form: '行', intakeId: intake.id }], corrections: [],
    material: false, reason: 'The learner asked about 行.' };
  await revisitNote();
  await until(() => outcome()?.textContent.includes('Preparing…'));

  intake.status = 'failed';
  const retryIntake = await until(() => outcome()?.querySelector('button'));
  assert.equal(retryIntake.textContent, 'Retry word intake');
  retryIntake.click();
  await until(() => outcome()?.textContent.includes('Preparing…'));
  assert.equal(actions.at(-1).type, 'retryWord');
  assert.equal(actions.at(-1).intakeId, intake.id);

  Object.assign(intake, { status: 'clarify', question: 'Which sense of 行?' });
  state.wordIntakes.push({ id: 'other-intake', requestId: 'other-request', text: '场', status: 'clarify' });
  state.tutor.push(
    { role: 'assistant', wordIntakeId: intake.id, wordRequestId: intake.requestId, text: 'Which sense of 行?' },
    { role: 'assistant', wordIntakeId: 'other-intake', wordRequestId: 'other-request', text: 'Which sense of 场?' },
  );
  const reply = await until(() => [...outcome().querySelectorAll('a')].find(a => a.textContent === 'Reply to tutor'));
  assert.equal(reply.hash, '#home/words/intake');
  reply.click();
  const draft = document.getElementById('tutor-draft');
  await until(() => draft.placeholder === 'Reply about 行…');
  draft.value = '银行和行业。';
  document.getElementById('tutor-form').dispatchEvent(new Event('submit', { cancelable: true }));
  await until(() => actions.at(-1)?.type === 'tutor');
  assert.deepEqual(actions.at(-1).wordReplyTo, { intakeId: intake.id, requestId: intake.requestId });

  const secondNoteId = 'second-note';
  const bankId = 'word-bank';
  const industryId = 'word-industry';
  Object.assign(intake, { status: 'ready', savedIds: [bankId, industryId] });
  state.wordIntakes.push(
    { id: 'same-note', requestId: 'another-request', status: 'ready', savedIds: [bankId], externalNoteId: noteId },
    { id: 'second-note-intake', requestId: 'second-note-request', status: 'ready', savedIds: [bankId], externalNoteId: secondNoteId },
  );
  state.saved.push(
    { ...note, id: secondNoteId },
    { id: bankId, kind: 'Word', title: '银行', word: { meaning: 'bank' } },
    { id: industryId, kind: 'Word', title: '行业', word: { meaning: 'industry' } },
  );
  await revisitNote();
  const forward = () => [...outcome().querySelectorAll('a')];
  async function backToNotes() {
    forward()[0].click();
    const bank = await until(() => cardFor(bankId));
    return [...bank.querySelectorAll('a')];
  }
  await until(() => forward().some(a => a.textContent === '银行'));
  assert.deepEqual(forward().map(a => a.textContent), ['银行', '行业']);
  const links = await backToNotes();
  assert.deepEqual(links.map(a => a.hash), [noteHref, '#home/save/saved%3A' + secondNoteId]);
  assert.deepEqual(links.map(a => a.textContent), ['Repeat visits (1) ↗', 'Repeat visits (2) ↗']);

  state.board.deletedPieces.push({ kind: 'saved', pieceId: secondNoteId }, { kind: 'saved', pieceId: industryId });
  await revisitNote();
  assert.deepEqual(forward().map(a => a.textContent), ['银行']);
  assert.deepEqual((await backToNotes()).map(a => a.textContent), ['Original tutor note ↗']);
});
