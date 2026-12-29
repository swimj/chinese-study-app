// Hosted private modules load from blob URLs, which have no relative base.
const root = import.meta.url.startsWith('blob:') ? location.origin : import.meta.url;
const { operatorModule, journalRequest, session } = await import(new URL('./session.js', root));
const [{ sendOnEnter }, { withIcon }, { devNoteQueue }] = await Promise.all([
  import(new URL('./composers.js', root)), import(new URL('./icons.js', root)), operatorModule('dev-notes-queue.js'),
]);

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
    const messages = log.querySelectorAll('.message-text, [data-preview]:not(.turn-status), .quick-line > span:not(.turn-status):not(.an-rail)');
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
const renderer = operatorModule('html2canvas.js').then(module => module.default).catch(() => undefined);
// On text screens the browser can paint the journal's existing CSS in one
// SVG image, without an iframe load, stylesheet refetches or per-node style
// reconstruction. Use an inert document so cloning never loads remote images.
async function drawViewport(width, height, scale) {
  const doc = document.implementation.createHTMLDocument();
  const root = doc.importNode(document.documentElement, true);
  const style = doc.createElement('style');
  // The outer SVG becomes :root. Keep all root selectors and theme variables
  // on the inner HTML element, with the same specificity as in the journal.
  root.dataset.journalRoot = '';
  style.textContent = Array.from(document.styleSheets, sheet =>
    Array.from(sheet.cssRules, rule => rule.cssText).join('\n')).join('\n').replaceAll(':root', '[data-journal-root]');
  root.querySelector('head').replaceChildren(style);
  const fields = document.querySelectorAll('input, textarea');
  root.querySelectorAll('input, textarea').forEach((copy, i) => {
    const field = fields[i];
    if (field instanceof HTMLTextAreaElement) copy.textContent = field.value;
    else if (field.type !== 'file') copy.setAttribute('value', field.value);
  });
  const logs = document.querySelectorAll('#tutor-messages, #chat-messages, .quick-log');
  root.querySelectorAll('#tutor-messages, #chat-messages, .quick-log').forEach((copy, i) => {
    const offset = logs[i].scrollTop;
    if (offset) for (const child of copy.children) child.style.translate = '0 -' + offset + 'px';
  });
  for (const el of root.querySelectorAll('script, [data-html2canvas-ignore], [data-page][hidden]')) el.remove();

  const markup = new XMLSerializer().serializeToString(root);
  const fontSize = getComputedStyle(document.documentElement).fontSize;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-size="${fontSize}">
    <foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(height * scale);
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function encode(canvas, signal) {
  for (const quality of [0.88, 0.7, 0.5]) {
    signal.throwIfAborted();
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (jpeg?.type === 'image/jpeg' && jpeg.size <= 1024 * 1024) return jpeg;
  }
}

async function screenshot(render, signal) {
  const width = innerWidth, height = innerHeight;
  const scale = Math.min(1, 1600 / Math.max(width, height));
  // SVG images can't load external resources or reproduce document scrolling.
  if (!scrollX && !scrollY && !Array.from(document.querySelectorAll('img, canvas, video')).some(el => el.checkVisibility())) {
    try {
      return await encode(await drawViewport(width, height, scale), signal);
    } catch {
      // Some browsers block export of a canvas containing an SVG foreignObject.
    }
  }
  if (!render || signal.aborted) return;
  const canvas = await render(document.documentElement, {
    x: scrollX, y: scrollY, width, height, scale, logging: false, signal,
    ignoreElements: el => el.hidden ||
      (el instanceof HTMLImageElement && /^https?:/.test(el.src) && new URL(el.src).origin !== location.origin),
  });
  return encode(canvas, signal);
}

function startCapture(render) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]);
  const capture = { controller, deadline: Date.now() + 4000, done: false };
  capture.promise = screenshot(render, signal).catch(() => undefined).then(jpeg => {
    capture.done = true;
    if (!signal.aborted) capture.jpeg = jpeg;
    return capture.jpeg;
  });
  return capture;
}

export async function mountDevNotes(currentView) {
  const enqueue = devNoteQueue(session && journalRequest);
  const render = await renderer;
  if (session?.signal.aborted) return;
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
  let context, capture;

  function open() {
    if (panel.open) return;
    context = snapshot(currentView());
    // Render while the developer types, but upload only on Save.
    capture = startCapture(render);
    error.textContent = '';
    form.reset();
    panel.showModal();
  }
  function close() {
    context = capture = undefined;
    field.value = '';
    panel.close();
  }
  function discard() {
    capture.controller.abort();
    close();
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
    if (!save.disabled) discard();
  };
  cancel.onclick = discard;
  field.onkeydown = sendOnEnter;
  form.onsubmit = async event => {
    event.preventDefault();
    const text = field.value.trim();
    if (!text || save.disabled) return;
    save.disabled = cancel.disabled = field.readOnly = true;
    save.textContent = 'Saving…';
    error.textContent = '';
    try {
      await enqueue(text, context, capture);
      close();
    } catch {
      error.textContent = session ? 'Save unconfirmed. Try saving this note again.' :
        'Could not save on this device. Check browser storage and try again.';
    } finally {
      save.disabled = cancel.disabled = field.readOnly = false;
      save.textContent = 'Save ↵';
      if (panel.open) field.focus();
    }
  };
}
