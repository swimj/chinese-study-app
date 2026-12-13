import { sendOnEnter } from './composers.js';
import { withIcon } from './icons.js';

function practiceSnapshot(practice, attempt, screen) {
  if (!practice) return;
  if (screen === 'attempt') {
    if (attempt) return { cardId: attempt.card.id, kind: attempt.card.kind, attemptId: attempt.id, step: 'feedback' };
    return;
  }
  const { card, result, pendingRecall } = practice;
  if (!card) return { step: practice.done ? 'summary' : 'waiting' };
  const current = { cardId: card.id, kind: card.kind };
  if (document.querySelector('#practice-body .teaching-next')) {
    return { ...current, step: 'teaching', beat: document.querySelectorAll('#practice-body .beat').length };
  }
  if (result) return { ...current, step: 'feedback' };
  if (pendingRecall) return { ...current, step: 'grading' };
  if (card.kind === 'refresh') return { ...current, step: card.refreshChoice || 'choose refresh' };
  if (card.kind === 'read' && !card.readRevealed) return { ...current, step: 'recall' };
  return { ...current, step: 'answer' };
}

function visibleTurns() {
  const turns = [];
  for (const log of document.querySelectorAll('#chat-messages, #tutor-messages, .quick-log')) {
    if (!log.checkVisibility()) continue;
    const bounds = log.getBoundingClientRect();
    const bottom = Math.min(bounds.bottom, document.getElementById('new-quick-chat').getBoundingClientRect().top);
    const channel = log.id === 'tutor-messages' ? 'tutor' : log.id ? 'chat' : 'quick chat';
    const messages = log.querySelectorAll('.message-text, [data-preview]:not(.turn-status), .quick-line > span:not(.turn-status)');
    const recent = [];
    for (let i = messages.length - 1; i >= 0 && recent.length < 3; i--) {
      const item = messages[i];
      const rect = item.getBoundingClientRect();
      if (!rect.height || rect.bottom <= Math.max(0, bounds.top) || rect.top >= bottom) continue;
      const role = item.closest('.out, .from-you') ? 'user' : 'assistant';
      recent.unshift({ channel, role, text: item.innerText.slice(0, 400) });
    }
    turns.push(...recent);
  }
  return turns.slice(-6);
}

function snapshot({ room, screen, revision, practiceRevision, reading, practice, attempt }) {
  return {
    room, screen: screen?.slice(0, 80), revision, practiceRevision, reading,
    practice: practiceSnapshot(practice, attempt, screen),
    turns: visibleTurns(), capturedAt: new Date().toISOString(),
    viewport: { width: innerWidth, height: innerHeight },
  };
}

// Clone before the dialog takes focus and dismisses transient UI like pinyin.
const renderer = import('/html2canvas.js').then(module => module.default).catch(() => undefined);
async function screenshot(render, signal) {
  if (!render) return;
  const canvas = await render(document.documentElement, {
    x: scrollX, y: scrollY, width: innerWidth, height: innerHeight,
    scale: Math.min(1, 1600 / Math.max(innerWidth, innerHeight)),
    logging: false, signal,
    // Do not fetch remote scrapbook thumbnails again for a developer note.
    ignoreElements: el => el instanceof HTMLImageElement && /^https?:/.test(el.src) && new URL(el.src).origin !== location.origin,
  });
  for (const quality of [0.88, 0.7, 0.5]) {
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (jpeg?.type === 'image/jpeg' && jpeg.size <= 1024 * 1024) return jpeg;
  }
}

async function upload(image) {
  const jpeg = await image;
  if (!jpeg) return;
  const response = await fetch('/api/dev-notes/screenshots', {
    method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: jpeg,
    mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) return;
  const { attachmentId } = await response.json();
  if (typeof attachmentId === 'string' && /^[a-f0-9]{64}$/.test(attachmentId)) return attachmentId;
}

export async function mountDevNotes(currentView) {
  const render = await renderer;
  const bubble = withIcon(document.createElement('button'), 'practice');
  bubble.id = 'dev-note-bubble';
  bubble.append('Dev');
  bubble.title = 'Add developer note (Ctrl+Shift+Y)';
  bubble.ariaLabel = 'Add developer note';
  bubble.setAttribute('aria-keyshortcuts', 'Control+Shift+Y');
  bubble.setAttribute('aria-haspopup', 'dialog');
  const panel = document.createElement('dialog');
  panel.id = 'dev-note';
  panel.ariaLabel = 'Developer note';
  panel.innerHTML = `
    <form>
      <label for="dev-note-text">Developer note</label>
      <textarea id="dev-note-text" rows="3" maxlength="4000" required autofocus autocomplete="off"></textarea>
      <div role="alert"></div>
      <footer>
        <button type="button">Cancel <kbd>Esc</kbd></button>
        <button type="submit">Save ↵</button>
      </footer>
    </form>`;
  bubble.dataset.html2canvasIgnore = panel.dataset.html2canvasIgnore = '';
  document.body.append(bubble, panel);
  const form = panel.querySelector('form');
  const field = form.querySelector('textarea');
  const error = form.querySelector('[role=alert]');
  const cancel = form.querySelector('[type=button]');
  const save = form.querySelector('[type=submit]');
  let context, image, controller;

  function open() {
    if (panel.open) return;
    context = snapshot(currentView());
    // Render while the developer types, but upload only on Save.
    controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]);
    image = screenshot(render, signal).catch(() => undefined);
    error.textContent = '';
    form.reset();
    panel.showModal();
  }
  function close() {
    controller.abort();
    context = image = undefined;
    field.value = '';
    panel.close();
  }
  // Let the dialog remember the previous control even on a mouse click.
  bubble.onmousedown = event => event.preventDefault();
  bubble.onclick = open;
  window.addEventListener('keydown', event => {
    if (event.code !== 'KeyY' || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey ||
        event.isComposing || matchMedia('(max-width: 760px)').matches) return;
    event.preventDefault();
    if (!event.repeat) open();
  });
  panel.onkeydown = event => event.stopPropagation();
  panel.oncancel = event => {
    event.preventDefault();
    if (!save.disabled) close();
  };
  cancel.onclick = close;
  field.onkeydown = sendOnEnter;
  form.onsubmit = async event => {
    event.preventDefault();
    const text = field.value.trim();
    if (!text || save.disabled) return;
    save.disabled = cancel.disabled = field.readOnly = true;
    save.textContent = 'Saving…';
    error.textContent = '';
    try {
      const attachmentId = await upload(image).catch(() => undefined);
      const response = await fetch('/api/dev-notes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, mode: 'same-origin', redirect: 'error',
        body: JSON.stringify({ text, context, attachmentId }),
      });
      if (!response.ok) throw new Error();
      close();
    } catch {
      error.textContent = 'Could not save. Check developer mode and try again.';
      field.focus();
    } finally {
      save.disabled = cancel.disabled = field.readOnly = false;
      save.textContent = 'Save ↵';
    }
  };
}
