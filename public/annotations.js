import { readDraft, writeDraft } from './session.js';
import { trackDisplay } from './display.js';
import { setComposerValue, watchComposer } from './composers.js';
import { passageLookups } from './reader-lookup.js';

const sourceSelector = '[data-annotation-surface][data-annotation-owner][data-annotation-block]';
const practiceLookupSpans = new WeakMap();

function lookupBounds(block, start, end) {
  const eligible = practiceLookupSpans.get(block);
  return eligible && (eligible.find(span => span.start <= start && end <= span.end) ?? null);
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(className, label) {
  const el = element('button', className, label);
  el.type = 'button';
  return el;
}

function singleBlock(surface) {
  return surface === 'practice' || surface === 'tutor';
}

// A Talk turn can be on the page twice. Keep the log that received the
// gesture on the view only. Both copies have the same persistent identity.
function inLog(anchor, block) {
  return anchor.surface === 'chat' ? { ...anchor, log: block.closest('[role="log"]') } : anchor;
}

function blocksOf({ surface, ownerId, log }) {
  const root = log || (surface === 'chat' ? document.getElementById('chat-history') : document);
  return [...root.querySelectorAll(sourceSelector)].filter(el =>
    el.dataset.annotationSurface === surface && el.dataset.annotationOwner === ownerId &&
    (surface !== 'practice' || el.getClientRects().length));
}

function sourceAt(node) {
  const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  return el?.closest(sourceSelector);
}

// Keep pinyin labels, disclosures and keyboard shortcuts out of the
// source text used for lookup context and UTF-16 offsets.
function sourceNodes(block) {
  if (block.childNodes.length === 1 && block.firstChild.nodeType === Node.TEXT_NODE) return [block.firstChild];
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    if (!walker.currentNode.parentElement.closest('[data-lookup-ignore]')) nodes.push(walker.currentNode);
  }
  return nodes;
}

function sourceText(block) {
  return sourceNodes(block).map(node => node.data).join('');
}

function selectedAnchor() {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const touched = [...document.querySelectorAll(sourceSelector)].filter(el =>
    el.getClientRects().length && range.intersectsNode(el));
  const first = touched[0], last = touched.at(-1);
  if (!first) return;
  const { annotationSurface: surface, annotationOwner: ownerId } = first.dataset;
  if (touched.some(el => el.dataset.annotationSurface !== surface || el.dataset.annotationOwner !== ownerId)) return;

  if (singleBlock(surface) && first !== last) return;
  if (surface === 'chat' && first.closest('[role="log"]') !== last.closest('[role="log"]')) return;

  // Browsers may place a line selection's endpoint on the paragraph itself.
  function offset(block, node, point) {
    if (node === block.parentElement) {
      const index = [...node.childNodes].indexOf(block);
      return point <= index ? 0 : sourceText(block).length;
    }
    if (sourceAt(node) !== block || node.parentElement?.closest('[data-lookup-ignore]')) return;
    const part = document.createRange();
    part.selectNodeContents(block);
    part.setEnd(node, point);
    if (!singleBlock(surface)) return part.toString().length;
    const included = part.cloneContents();
    included.querySelectorAll('[data-lookup-ignore]').forEach(control => control.remove());
    return included.textContent.length;
  }
  const startOffset = offset(first, range.startContainer, range.startOffset);
  const endOffset = offset(last, range.endContainer, range.endOffset);
  if (startOffset === undefined || endOffset === undefined) return;
  if (first === last && lookupBounds(first, startOffset, endOffset) === null) return;
  const quote = touched.map(el => sourceText(el).slice(el === first ? startOffset : 0, el === last ? endOffset : undefined)).join('\n');
  if (!quote.trim() || (singleBlock(surface) && !/\p{Script=Han}/u.test(quote))) return;
  return inLog({ surface, ownerId, startId: first.dataset.annotationBlock, endId: last.dataset.annotationBlock,
    startOffset, endOffset, quote }, first);
}

function sourceRanges(anchor) {
  const blocks = blocksOf(anchor);
  const first = blocks.findIndex(el => el.dataset.annotationBlock === anchor.startId);
  const last = blocks.findIndex(el => el.dataset.annotationBlock === anchor.endId);
  if (first < 0 || last < first) return [];
  const ranges = [];
  for (let i = first; i <= last; i++) {
    const nodes = sourceNodes(blocks[i]);
    const start = i === first ? anchor.startOffset : 0;
    const length = nodes.reduce((sum, node) => sum + node.length, 0);
    const end = i === last ? anchor.endOffset : length;
    if (start < 0 || end < start || end > length) return [];
    let offset = 0;
    for (const node of nodes) {
      if (offset < end && offset + node.length > start) {
        const range = document.createRange();
        range.setStart(node, Math.max(0, start - offset));
        range.setEnd(node, Math.min(node.length, end - offset));
        ranges.push(range);
      }
      offset += node.length;
    }
  }
  return ranges;
}

function anchorKey(anchor) {
  return JSON.stringify([anchor.surface, anchor.ownerId, anchor.startId, anchor.startOffset, anchor.endId, anchor.endOffset]);
}

function savedPassage(thread) {
  return thread?.capturedAt && !thread.messages.some(message => message.role === 'assistant');
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(value, hi));
}

export function afterLookupPaint(started, isVisible, report) {
  // Animation callbacks run before paint. Leave a rendering opportunity between
  // callbacks and confirm the same answer is still visible before reporting.
  if (!isVisible()) return;
  requestAnimationFrame(() => {
    if (!isVisible()) return;
    requestAnimationFrame(() => {
      if (isVisible()) report(Math.round(performance.now() - started));
    });
  });
}

export function createAnnotations({ submit, getState, practiceVisit, askPractice, askTutor, allQuestions, canSubmit, getPending, retryPending, onViewChange, lookupPassage, flagLookup, reportLookupShown }) {
  const toolbar = element('div', 'an-quote-action');
  toolbar.hidden = true;
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', 'Passage actions');
  const dictionary = element('div', 'an-dictionary');
  const termLine = element('div', 'an-term-line');
  const spelling = element('span', 'an-term');
  spelling.lang = 'zh';
  const pronunciation = element('span', 'an-pronunciation');
  const gloss = element('p', 'an-gloss');
  gloss.id = 'reader-gloss';
  gloss.setAttribute('aria-live', 'polite');
  const chunks = element('p', 'an-chunks');
  chunks.lang = 'zh';
  const check = button('an-lookup-action', 'Check in context');
  const flag = button('an-lookup-action', 'Something seems off');
  const feedbackError = element('span', 'an-feedback-error');
  feedbackError.setAttribute('role', 'status');
  const closeLookup = button('an-close-lookup', '×');
  closeLookup.setAttribute('aria-label', 'Close lookup');
  closeLookup.setAttribute('aria-keyshortcuts', 'Escape');
  closeLookup.title = 'Close lookup (Esc)';
  termLine.append(spelling, pronunciation, closeLookup);
  dictionary.append(termLine, gloss, chunks, check, flag, feedbackError);
  const quickActions = element('div', 'an-quick-actions');
  const capture = button('an-capture', 'Save');
  const compose = button('an-compose', 'Ask');
  const withNote = button('an-with-note', 'Add note');
  const inspect = button('an-inspect', 'Look up');
  quickActions.append(capture, withNote, compose, inspect);
  toolbar.append(dictionary, quickActions);
  const confirmation = element('span', 'an-confirmation');
  confirmation.setAttribute('role', 'status');
  const panel = element('section', 'an-panel');
  panel.hidden = true;
  panel.id = 'annotation-panel';
  panel.tabIndex = -1;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Margin note');
  const head = element('div', 'an-head');
  const quote = element('blockquote', 'an-quote');
  const dismiss = button('an-close', '×');
  dismiss.setAttribute('aria-label', 'Close margin note');
  head.append(quote, dismiss);
  const chooser = element('select', 'an-chooser');
  chooser.setAttribute('aria-label', 'Notes on this passage');
  const messages = element('div', 'an-messages');
  messages.setAttribute('role', 'log');
  messages.setAttribute('aria-label', 'Margin discussion');
  const progress = element('div', 'an-progress');
  const progressText = element('span', 'an-progress-text');
  progressText.setAttribute('role', 'status');
  const retry = button('an-retry', 'Retry');
  retry.dataset.turnRetry = '';
  retry.onclick = () => retryPending();
  progress.append(progressText, retry);
  const form = element('form', 'an-form');
  const input = element('textarea', 'an-input');
  input.rows = 1;
  watchComposer(input);
  input.maxLength = 1600;
  const actions = element('div', 'an-actions');
  const save = button('an-save', 'Save note');
  const ask = button('an-ask', 'Ask tutor');
  save.type = ask.type = 'submit';
  actions.append(save, ask);
  const all = button('an-all-questions', 'All questions ↗');
  all.onclick = () => {
    const opener = current.trigger;
    close();
    allQuestions(opener);
  };
  actions.prepend(all);
  form.append(input, actions);
  const savedActions = element('div', 'an-actions');
  const appendNote = button('an-ask', 'Add note');
  const discuss = button('an-ask', 'Ask');
  savedActions.append(appendNote, discuss);
  panel.append(head, chooser, messages, progress, savedActions, form);
  document.body.append(toolbar, panel, confirmation);

  const savedThreads = () => getState()?.annotationThreads || [];
  function pendingAsk() {
    const { action } = getPending();
    return action?.type === 'annotationPost' && action.askTutor ? action : undefined;
  }
  // A first question gets a margin marker immediately. The journal uses its
  // action ID as the permanent thread ID, so reopening works through completion.
  function sources() {
    const threads = savedThreads();
    const action = pendingAsk();
    if (!action?.anchor || threads.some(thread => thread.id === action.id)) return threads;
    return [...threads, { id: action.id, anchor: action.anchor, messages: [] }];
  }
  const draftKey = 'mandarin-journal.annotation-drafts.v1';
  let drafts;
  try { drafts = new Map(JSON.parse(readDraft(draftKey) || '[]')); }
  catch { drafts = new Map(); }
  function setDraft(key, value) {
    if (value) drafts.set(key, value);
    else drafts.delete(key);
    try { writeDraft(draftKey, JSON.stringify([...drafts])); }
    catch { /* In-memory drafts remain available. */ }
  }
  let current, candidate, lookup, lookupTrigger, inFlight, hoverTimer, frame, confirmationTimer;
  let practiceFocus;
  let lookupPresentation = 0;
  let visibilityVersion = 0;
  // Background time would include frame throttling instead of reader latency.
  document.addEventListener('visibilitychange', () => { visibilityVersion++; });
  const controls = new Map();
  const practiceNoteKey = ({ cardId, visit, part, start, end, quote }) =>
    JSON.stringify(['practice', cardId, visit, part, start, end, quote]);
  const messageNoteKey = ({ source, start, end, quote }) =>
    JSON.stringify([source.kind, source.threadId, source.messageId, start, end, quote]);
  const keyFor = view => view.anchor.surface === 'practice' ? practiceNoteKey(practiceSelectionFor(view.anchor))
    : view.mode === 'capture' && view.anchor.surface !== 'read' ? messageNoteKey(messageSelectionFor(view.anchor))
    : (view.mode === 'capture' ? 'capture:' : '') + (view.id || anchorKey(view.anchor));
  const groupFor = (anchor) => sources().filter(t =>
    t.anchor.surface === anchor.surface && t.anchor.ownerId === anchor.ownerId && t.anchor.startId === anchor.startId);
  const startBlock = (anchor) => blocksOf(anchor).find(el => el.dataset.annotationBlock === anchor.startId);

  const threadAt = anchor => sources().find(thread => anchorKey(thread.anchor) === anchorKey(anchor));

  function practiceSelectionFor(anchor) {
    return { cardId: anchor.ownerId, visit: anchor.visit, part: anchor.startId, text: anchor.text,
      start: anchor.startOffset, end: anchor.endOffset, quote: anchor.quote };
  }

  function messageSource({ surface, ownerId, startId }) {
    return { kind: surface, ...(surface === 'chat' && { threadId: ownerId }), messageId: startId };
  }

  function messageSelectionFor(anchor) {
    return { source: messageSource(anchor), start: anchor.startOffset, end: anchor.endOffset, quote: anchor.quote };
  }

  function savedSelection(anchor) {
    if (anchor.surface === 'read') return;
    if (anchor.surface === 'practice') return savedPractice(anchor);
    const { saved, board } = getState();
    const { source, start, end } = messageSelectionFor(anchor);
    return saved.find(({ id, message }) => message && message.source.kind === source.kind &&
      message.source.threadId === source.threadId && message.source.messageId === source.messageId &&
      message.start === start && message.end === end &&
      !board.deletedPieces.some(piece => piece.kind === 'saved' && piece.pieceId === id));
  }

  function savedPractice(anchor) {
    const { saved, board } = getState();
    return saved.find(({ id, practice, source }) => practice &&
      practice.visitId === anchor.visitId && practice.cardId === anchor.ownerId && practice.part === anchor.startId &&
      practice.start === anchor.startOffset && practice.end === anchor.endOffset && source === anchor.text &&
      !board.deletedPieces.some(piece => piece.kind === 'saved' && piece.pieceId === id));
  }

  function updateCapture() {
    const saved = candidate && (candidate.surface === 'read' ? threadAt(candidate)?.capturedAt : savedSelection(candidate));
    capture.textContent = saved ? 'Saved' : 'Save';
    withNote.textContent = saved ? 'Add note' : 'Save with note';
    capture.disabled = Boolean(saved) || !canSubmit();
  }

  function updateButtons() {
    const disabled = !input.value.trim() || !!inFlight || !canSubmit();
    save.disabled = ask.disabled = disabled;
    input.readOnly = Boolean(inFlight && current && inFlight === keyFor(current));
    form.setAttribute('aria-busy', String(input.readOnly));
  }

  function paintLookup() {
    if (!window.CSS?.highlights || !window.Highlight) return;
    CSS.highlights.set('journal-lookup', new Highlight(...(lookup && candidate ? sourceRanges(candidate) : [])));
  }

  let rangesByBlock = new WeakMap();
  function paint() {
    rangesByBlock = new WeakMap();
    const notes = [];
    const saves = [];
    const logs = document.querySelectorAll('#chat-history, .quick-log [role="log"]');
    for (const thread of sources()) {
      const { anchor } = thread;
      const ranges = anchor.surface === 'chat'
        ? [...logs].flatMap(log => sourceRanges({ ...anchor, log })) : sourceRanges(anchor);
      for (const range of ranges) {
        const block = range.startContainer.parentElement;
        if (!rangesByBlock.has(block)) rangesByBlock.set(block, []);
        rangesByBlock.get(block).push({range, thread});
        (savedPassage(thread) ? saves : notes).push(range);
      }
    }
    if (!window.CSS?.highlights || !window.Highlight) return;
    CSS.highlights.set('journal-note', new Highlight(...notes));
    CSS.highlights.set('journal-saved', new Highlight(...saves));
    CSS.highlights.set('journal-open-note', new Highlight(...(current ? sourceRanges(current.anchor) : [])));
  }

  function clearCandidate() {
    toolbar.hidden = true;
    candidate = undefined;
    lookupTrigger = undefined;
    if (lookup) {
      lookup = undefined;
      paintLookup();
    }
  }

  function close(restore = false) {
    clearTimeout(hoverTimer);
    const returnTo = lookupTrigger && !lookupTrigger.isConnected && candidate
      ? startBlock(candidate)?.parentElement.querySelector('.an-shortcut') : lookupTrigger;
    clearCandidate();
    if (restore) returnTo?.focus({ preventScroll: true });
    confirmation.textContent = '';
    const active = current;
    current = undefined;
    panel.hidden = true;
    onViewChange();
    for (const { marker } of controls.values()) marker.setAttribute('aria-expanded', 'false');
    if (active) {
      paint();
      if (restore) {
        const block = startBlock(active.anchor);
        const fallback = controls.get(block);
        const target = active.trigger?.isConnected && active.trigger !== toolbar ? active.trigger
          : active.id ? fallback?.marker : fallback?.shortcut || block?.parentElement.querySelector('.an-shortcut');
        target?.focus({ preventScroll: true });
      }
    }
  }

  function dismissPopover() {
    if (candidate) window.getSelection()?.removeAllRanges();
    close(true);
  }
  closeLookup.onclick = dismissPopover;

  function position() {
    const view = window.visualViewport;
    const source = candidate || current?.anchor;
    const reader = source?.surface === 'read' && startBlock(source)?.closest('.reader-scroll')?.getBoundingClientRect();
    const viewportLeft = view?.offsetLeft || 0;
    const viewportTop = view?.offsetTop || 0;
    const left = Math.max(viewportLeft, reader ? reader.left : viewportLeft) + 8;
    const top = Math.max(viewportTop, reader ? reader.top : viewportTop) + 8;
    const right = Math.min(viewportLeft + (view?.width || innerWidth), reader ? reader.right : Infinity) - 8;
    const bottom = Math.min(viewportTop + (view?.height || innerHeight), reader ? reader.bottom : Infinity) - 8;
    if (candidate) {
      const log = startBlock(candidate)?.closest('#tutor-messages, .quick-log')?.getBoundingClientRect();
      const visibleTop = log ? Math.max(top, log.top) : top;
      const visibleBottom = log ? Math.min(bottom, log.bottom) : bottom;
      const rect = sourceRanges(candidate).flatMap(range => [...range.getClientRects()])
        .find(r => r.bottom > visibleTop && r.top < visibleBottom);
      if (!rect) { clearCandidate(); return; }
      toolbar.hidden = false;
      toolbar.style.maxHeight = Math.max(0, bottom - top) + 'px';
      toolbar.style.maxWidth = 'min(19rem, ' + (right - left) + 'px)';
      toolbar.style.left = clamp(rect.left, left, right - toolbar.offsetWidth) + 'px';
      toolbar.style.top = clamp(rect.top - toolbar.offsetHeight - 5 >= top ? rect.top - toolbar.offsetHeight - 5 : rect.bottom + 5, top, bottom - toolbar.offsetHeight) + 'px';
    }
    if (panel.hidden || !current) return;
    const block = startBlock(current.anchor);
    if (!block?.getClientRects().length) { close(); return; }
    const row = block.parentElement.getBoundingClientRect();
    const marker = current.id && controls.get(block)?.marker;
    const rect = marker && !marker.hidden ? marker.getBoundingClientRect()
      : sourceRanges(current.anchor)[0]?.getClientRects()[0] || block.getBoundingClientRect();
    panel.style.width = Math.min(352, right - left) + 'px';
    panel.style.maxHeight = bottom - top + 'px';
    const width = panel.offsetWidth, height = panel.offsetHeight;
    // A docked tutor may occupy the otherwise empty margin beside the source.
    const tutor = document.querySelector('.layout.with-tutor #tutor')?.getBoundingClientRect();
    const freeRight = tutor && tutor.left >= row.right && tutor.top < bottom && tutor.bottom > top
      ? Math.min(right, tutor.left - 6) : right;
    let x = marker && rect.left >= row.right ? rect.right - width : rect.left;
    let y = rect.bottom + 7;
    const afterRow = Math.max(row.right, rect.right) + 5;
    const beforeRow = Math.min(row.left, rect.left) - 5 - width;
    if (afterRow + width <= freeRight) { x = afterRow; y = rect.top - 4; }
    else if (beforeRow >= left) { x = beforeRow; y = rect.top - 4; }
    else if (y + height > bottom && rect.top - 9 - height >= top) y = rect.top - 9 - height;
    panel.style.left = clamp(x, left, freeRight - width) + 'px';
    panel.style.top = clamp(y, top, bottom - height) + 'px';
  }

  function schedulePosition() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = undefined; position(); });
  }

  function displayThread() {
    const action = pendingAsk();
    if (current.mode !== 'capture' && !current.id && action?.anchor && anchorKey(action.anchor) === anchorKey(current.anchor)) {
      current.id = action.id;
    }
    const thread = sources().find(t => t.id === current.id);
    const waiting = action && current.id === (action.annotationId || action.id)
      && !thread?.messages.some(m => m.id === action.id);
    const { action: pending, busy, error } = getPending();
    // A full-screen chat can cover the page's retry notice.
    const interruptedSave = !busy && error && pending?.type === 'captureMessage' &&
      current.mode === 'capture' && keyFor(current) === messageNoteKey(pending.selection);
    quote.textContent = current.anchor.quote;
    const group = thread ? groupFor(thread.anchor) : [];
    chooser.hidden = group.length < 2;
    if (!chooser.hidden) {
      chooser.replaceChildren();
      if (group.some(savedPassage)) {
        for (const [label, items] of [
          ['Saved passages', group.filter(savedPassage)],
          ['Margin notes', group.filter(t => !savedPassage(t))],
        ]) {
          if (!items.length) continue;
          const section = document.createElement('optgroup');
          section.label = label;
          section.append(...items.map(t => new Option(t.anchor.quote, t.id)));
          chooser.append(section);
        }
      } else {
        chooser.append(...group.map((t, index) => new Option((index + 1) + ' · ' + t.anchor.quote, t.id)));
      }
      chooser.value = current.id;
    }
    const note = current.mode === 'capture' && savedSelection(current.anchor)?.detail;
    const turns = note ? [{ role: 'user', text: note }] : thread?.messages || [];
    const entries = waiting ? [...turns, { role: 'user', text: action.message }] : turns;
    const threadKey = current.id || anchorKey(current.anchor);
    const atEnd = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 24;
    const changedThread = messages.dataset.thread !== threadKey;
    if (changedThread) {
      messages.replaceChildren();
      messages.dataset.thread = threadKey;
    }
    // Preserve the echoed question when it becomes a saved message. Only the
    // tutor's new reply should be announced on completion.
    entries.forEach((m, index) => {
      const stamp = JSON.stringify([m.role, m.text]);
      const previous = messages.children[index];
      if (previous?.dataset.entry === stamp) return;
      const row = element('div', 'an-entry');
      row.dataset.entry = stamp;
      row.append(element('span', 'an-author', m.role === 'assistant' ? 'Tutor' : 'You'), element('p', 'an-text', m.text));
      if (m.role === 'assistant') trackDisplay(row.lastElementChild, { kind: 'annotation', id: thread.id, index: index + (thread.firstMessageIndex || 0) });
      if (previous) previous.replaceWith(row);
      else messages.append(row);
    });
    while (messages.children.length > entries.length) messages.lastElementChild.remove();
    messages.hidden = !entries.length;
    if (changedThread || atEnd) messages.scrollTop = messages.scrollHeight;
    progress.hidden = !waiting && !interruptedSave;
    const status = interruptedSave ? error : waiting ? (busy ? 'Tutor is replying…' : error || 'Reply interrupted.') : '';
    if (progressText.textContent !== status) progressText.textContent = status;
    retry.hidden = progress.hidden || busy;
    onViewChange();
    const capturing = current.mode === 'capture';
    const compact = current.mode === 'inspect' && !waiting && savedPassage(thread);
    form.hidden = Boolean(compact);
    savedActions.hidden = !compact;
    const discussing = !capturing && (current.mode === 'ask' || Boolean(thread?.messages.some(m => m.role === 'assistant')));
    all.hidden = !discussing || current.anchor.surface !== 'read';
    save.hidden = discussing;
    form.classList.toggle('an-asking', discussing);
    ask.hidden = capturing;
    panel.classList.toggle('an-saved-passage', Boolean(compact));
    panel.setAttribute('aria-label', compact ? 'Saved passage' : capturing ? 'Save with a note' : discussing ? 'Margin discussion' : 'Margin note');
    input.placeholder = capturing ? 'Add a note…' : discussing ? 'Ask about this passage…'
      : thread ? 'Reply in the margin…' : 'Add a note or ask your tutor…';
    input.setAttribute('aria-label', capturing ? 'Note for this save' : discussing ? 'Ask about the quoted text'
      : thread ? 'Reply to this note' : 'Note about the quoted text');
    save.textContent = capturing ? 'Save note' : thread ? 'Reply' : 'Save note';
    updateButtons();
  }

  function show(anchor, id, trigger, mode = 'edit') {
    const block = startBlock(anchor);
    if (!block?.getClientRects().length) return false;
    clearTimeout(hoverTimer);
    clearCandidate();
    current = { anchor, id, trigger, preview: mode === 'hover', mode };
    const key = keyFor(current);
    if (id && anchor.surface === 'read' && !drafts.has(key)) {
      // A save can give an unfinished question a thread ID, or vice versa.
      const beforeSave = keyFor({ anchor, mode });
      if (drafts.has(beforeSave)) {
        setDraft(key, drafts.get(beforeSave));
        setDraft(beforeSave, '');
      }
    }
    setComposerValue(input, drafts.get(key) || '');
    panel.hidden = false;
    displayThread();
    for (const [el, { marker }] of controls) marker.setAttribute('aria-expanded', String(Boolean(id && el === block)));
    paint();
    position();
    if (mode === 'edit' || mode === 'ask' || mode === 'capture') input.focus({ preventScroll: true });
    if (mode === 'inspect') panel.focus({ preventScroll: true });
    return true;
  }

  function open(id, log) {
    const thread = sources().find(t => t.id === id);
    if (!thread) return false;
    const anchor = { ...thread.anchor, log };
    const block = startBlock(anchor);
    if (!block?.getClientRects().length) return false;
    block.scrollIntoView({ block: 'nearest' });
    return show(anchor, id, controls.get(block)?.marker, 'inspect');
  }

  function openBlock(block) {
    const { annotationSurface: surface, annotationOwner: ownerId, annotationBlock: blockId } = block.dataset;
    const quote = block.textContent;
    if (!quote.trim()) return false;
    const anchor = { surface, ownerId, startId: blockId, endId: blockId, startOffset: 0, endOffset: quote.length, quote };
    return show(inLog(anchor, block), undefined, document.activeElement);
  }

  function updateLookupActions() {
    const quickAnswer = lookup?.answer && lookup.route !== 'context';
    check.hidden = !quickAnswer;
    check.disabled = !lookup?.canCheckContext;
    check.setAttribute('aria-disabled', String(check.disabled || Boolean(lookup?.checkingFrom)));
    check.textContent = lookup?.checkingFrom ? 'Checking…'
      : check.disabled ? 'Check in context (unavailable)' : 'Check in context';
    flag.hidden = !lookup?.answer || lookup.route !== 'context';
    flag.disabled = Boolean(lookup?.flagged || lookup?.flagPending);
    flag.textContent = lookup?.flagged ? 'Flagged as off' : 'Something seems off';
    feedbackError.textContent = lookup?.feedbackError || '';
  }

  flag.onclick = async () => {
    const entry = lookup;
    if (!entry?.id || flag.hidden || flag.disabled) return;
    entry.flagPending = true;
    entry.feedbackError = '';
    updateLookupActions();
    try {
      await flagLookup(entry.id);
      entry.flagged = true;
    } catch {
      entry.feedbackError = 'Couldn’t record feedback. Try again.';
    } finally {
      entry.flagPending = false;
      if (lookup === entry) { updateLookupActions(); position(); }
    }
  };

  function focusLookupAction() {
    const action = [capture, withNote, compose, inspect, closeLookup].find(el => !el.hidden && !el.disabled);
    action?.focus({ preventScroll: true });
  }

  // Talk also allows a margin quote across speakers or in another language.
  // There is no single Chinese occurrence to look up or save in that case.
  function quoteOnly(anchor) {
    return anchor.surface === 'chat' && (anchor.startId !== anchor.endId || !/\p{Script=Han}/u.test(anchor.quote));
  }

  function offer(anchor, entry, trigger) {
    confirmation.textContent = '';
    lookupPresentation++;
    const previousFocus = toolbar.contains(document.activeElement) ? document.activeElement : null;
    candidate = anchor;
    lookup = entry;
    lookupTrigger = trigger;
    if (anchor.surface === 'chat' || anchor.surface === 'tutor') {
      lookupTrigger = trigger?.classList.contains('an-shortcut') ? trigger
        : startBlock(anchor)?.parentElement.querySelector('.an-shortcut');
    }
    if (anchor.surface === 'practice') {
      const block = startBlock(anchor);
      Object.assign(anchor, practiceVisit(), { text: sourceText(block) });
      if (!trigger?.classList.contains('an-shortcut')) {
        const focused = document.activeElement;
        const opener = focused?.closest('[data-page="practice"]') ? focused : practiceFocus;
        lookupTrigger = opener?.isConnected ? opener : block.querySelector('.an-shortcut');
      }
    }
    const quote = quoteOnly(anchor);
    toolbar.removeAttribute('aria-describedby');
    dictionary.hidden = !entry;
    capture.hidden = withNote.hidden = quote;
    const retry = entry?.error || entry?.route === 'unavailable';
    inspect.hidden = quote || Boolean(entry && !retry);
    inspect.textContent = retry ? 'Retry lookup' : 'Look up';
    compose.textContent = quote ? 'Quote' : 'Ask';
    toolbar.classList.toggle('has-gloss', Boolean(entry));
    if (entry) {
      spelling.replaceChildren();
      const chars = [...anchor.quote];
      if (anchor.startId === anchor.endId && entry.answer && chars.length > 1 && chars.length <= 8) {
        let start = anchor.startOffset;
        for (const glyph of chars) {
          const piece = { ...anchor, startOffset: start, endOffset: start + glyph.length, quote: glyph };
          if (/\p{Script=Han}/u.test(glyph)) {
            const narrow = button('an-character', glyph);
            narrow.setAttribute('aria-label', 'Look up ' + glyph);
            narrow.onclick = event => startLookup(event, piece, 'selection', trigger, entry.checkingFrom || entry);
            spelling.append(narrow);
          } else spelling.append(glyph);
          start = piece.endOffset;
        }
      } else spelling.textContent = anchor.quote;
      if (entry.whole) {
        const whole = entry.whole;
        const widen = button('an-whole', '↩ ' + whole.anchor.quote);
        widen.setAttribute('aria-label', 'Back to ' + whole.anchor.quote);
        widen.onclick = () => {
          offer(whole.anchor, whole, trigger);
          spelling.querySelector('button')?.focus({ preventScroll: true });
        };
        spelling.append(widen);
      }
      pronunciation.textContent = entry.answer?.pinyin || '';
      gloss.textContent = entry.answer?.gloss || entry.error || (entry.pending ? 'Looking up…' : 'No gloss available.');
      chunks.textContent = entry.answer?.chunks?.join(' / ') || '';
      chunks.hidden = !chunks.textContent;
      toolbar.setAttribute('aria-describedby', gloss.id);
    }
    updateLookupActions();
    updateCapture();
    toolbar.hidden = false;
    paintLookup();
    position();
    if (previousFocus && (!previousFocus.isConnected || previousFocus.hidden)) {
      const whole = spelling.querySelector('.an-whole');
      if (whole) whole.focus({ preventScroll: true });
      else focusLookupAction();
    }
  }

  // The displayed quote can expand after a tap. Keep its original gesture for retries.
  function startLookup(event, original, kind, trigger, whole) {
    const block = startBlock(original);
    if (!block) return;
    const bounds = lookupBounds(block, original.startOffset, original.endOffset);
    if (bounds === null) return;
    const { surface, ownerId, startId, endId } = original;
    let source;
    if (surface === 'read') {
      source = { documentId: ownerId, blockId: startId, ...(startId !== endId && { endBlockId: endId }) };
    } else {
      const location = surface === 'practice' ? { kind: surface, cardId: ownerId, part: startId, ...(bounds && { bounds }) }
        : messageSource(original);
      source = { source: location, text: sourceText(block) };
    }
    requestLookup(event, { anchor: original, original, kind, whole, pending: true }, trigger, {
      ...source, kind, start: original.startOffset, end: original.endOffset,
    });
  }

  check.onclick = event => {
    if (check.hidden || check.disabled || lookup.checkingFrom) return;
    requestLookup(event, { ...lookup, checkingFrom: lookup, feedbackError: '' }, lookupTrigger,
      { previousDecisionId: lookup.id });
  };

  async function requestLookup(event, entry, trigger, request) {
    const now = performance.now();
    const started = event.timeStamp >= 0 && event.timeStamp <= now ? event.timeStamp : now;
    const initialVisibility = document.visibilityState === 'visible' ? visibilityVersion : -1;
    const block = startBlock(entry.original);
    if (!block) return;
    offer(entry.anchor, entry, trigger);
    // A tutor turn's buttons can change while the request is running. Resolve
    // the same message and text again before applying its returned offsets.
    const text = sourceText(block);
    let result;
    try {
      result = await lookupPassage(request);
    } catch {
      if (entry.checkingFrom) entry.feedbackError = 'Couldn’t check this passage. Try again.';
      else entry.error = 'Couldn’t look up this passage.';
    }
    if (lookup !== entry) return;
    const currentBlock = startBlock(entry.original);
    if (!currentBlock || sourceText(currentBlock) !== text) { clearCandidate(); return; }
    let answeredId;
    if (result) {
      if (entry.kind === 'tap') {
        const quote = text.slice(result.start, result.end);
        entry.anchor = { ...entry.original, startOffset: result.start, endOffset: result.end, quote };
      }
      entry.id = result.id;
      entry.route = result.route;
      entry.canCheckContext = result.canCheckContext;
      entry.answer = result.answer;
      if (result.answer?.gloss) answeredId = result.id;
    }
    entry.pending = false;
    entry.checkingFrom = undefined;
    offer(entry.anchor, entry, trigger);
    if (entry.whenReady && lookup === entry) {
      const action = entry.whenReady;
      delete entry.whenReady;
      action();
    }
    if (!answeredId) return;
    const presentation = lookupPresentation;
    afterLookupPaint(started, () => {
      if (lookup !== entry || lookupPresentation !== presentation || !currentBlock.isConnected || toolbar.hidden ||
          visibilityVersion !== initialVisibility || document.visibilityState !== 'visible' ||
          gloss.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false) return false;
      const box = toolbar.getBoundingClientRect();
      const answer = gloss.getBoundingClientRect();
      return Math.max(box.top, answer.top) < Math.min(box.bottom, answer.bottom) &&
        Math.max(box.left, answer.left) < Math.min(box.right, answer.right);
    }, clientMs => reportLookupShown(answeredId, clientMs));
  }

  inspect.onclick = event => {
    if (!candidate) return;
    startLookup(event, lookup?.original || candidate, lookup?.kind || 'selection',
      lookupTrigger || startBlock(candidate)?.parentElement, lookup?.whole);
    if (document.activeElement === inspect || document.activeElement === document.body) {
      focusLookupAction();
    }
  };

  // pointerdown dismisses the old box before click resolves the tapped glyph.
  let dismissedRange;
  function pointAt(block, event) {
    const previous = dismissedRange;
    dismissedRange = undefined;
    if (event.button !== 0 || !window.getSelection()?.isCollapsed) return;
    // A caret is a boundary. Check the glyph on both sides so either half of a
    // character points at that character, including at a wrapped line ending.
    const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    const range = !caret && document.caretRangeFromPoint?.(event.clientX, event.clientY);
    const node = caret?.offsetNode || range?.startContainer;
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const nodes = sourceNodes(block);
    const index = nodes.indexOf(node);
    if (index < 0) return;
    const before = nodes.slice(0, index).reduce((sum, text) => sum + text.length, 0);
    const offset = caret?.offset ?? range.startOffset;
    for (let startOffset of [offset, offset - 1]) {
      if (startOffset < 0 || startOffset >= node.length) continue;
      if (/[\uDC00-\uDFFF]/u.test(node.data[startOffset])) startOffset--;
      const quote = String.fromCodePoint(node.data.codePointAt(startOffset));
      if (!/\p{Script=Han}/u.test(quote)) continue;
      const hit = document.createRange();
      hit.setStart(node, startOffset);
      hit.setEnd(node, startOffset + quote.length);
      const within = [...hit.getClientRects()].some(r => event.clientX >= r.left && event.clientX <= r.right &&
        event.clientY >= r.top && event.clientY <= r.bottom);
      if (!within) continue;
      if (previous?.startContainer === node && startOffset >= previous.startOffset && startOffset < previous.endOffset) return;
      const { annotationSurface: surface, annotationOwner: ownerId, annotationBlock: blockId } = block.dataset;
      const anchor = { surface, ownerId, startId: blockId, endId: blockId,
        startOffset: before + startOffset, endOffset: before + startOffset + quote.length, quote };
      startLookup(event, inLog(anchor, block), 'tap', block.parentElement);
      return;
    }
  }

  function releasePreview() {
    clearTimeout(hoverTimer);
    if (current?.preview) hoverTimer = setTimeout(() => { if (current?.preview) close(); }, 260);
  }

  function attachLookup(block, rail) {
    const { annotationSurface: surface, annotationOwner: owner, annotationBlock: id } = block.dataset;
    block.onclick = event => {
      if (!event.target.closest('[data-lookup-ignore]')) pointAt(block, event);
    };
    const text = sourceText(block);
    const entries = surface === 'read' ? passageLookups(owner, id, text) : [];
    const glyphs = [...text.matchAll(/\p{Script=Han}/gu)].filter(glyph =>
      lookupBounds(block, glyph.index, glyph.index + glyph[0].length) !== null);
    const first = glyphs[0];
    if (!first) return;
    // One keyboard control can reach every Han character in the visible text.
    const targets = entries.length ? entries.map(e => e.anchor) : [{ startOffset: first.index, quote: first[0] }];
    for (const target of targets) {
      const key = button('an-shortcut', 'Look up ' + target.quote);
      key.setAttribute('aria-description', 'Use the left and right arrows to choose a character.');
      key.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
      let index = glyphs.findIndex(hit => hit.index === target.startOffset);
      key.onkeydown = event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        event.stopPropagation();
        index = clamp(index + (event.key === 'ArrowRight' ? 1 : -1), 0, glyphs.length - 1);
        key.textContent = 'Look up ' + glyphs[index][0];
        if (window.CSS?.highlights && window.Highlight) {
          const { index: startOffset, 0: quote } = glyphs[index];
          const ranges = sourceRanges(inLog({ surface, ownerId: owner, startId: id, endId: id,
            startOffset, endOffset: startOffset + quote.length }, block));
          CSS.highlights.set('journal-lookup-cursor', new Highlight(...ranges));
        }
      };
      key.onblur = () => window.CSS?.highlights?.delete('journal-lookup-cursor');
      key.onclick = event => {
        close();
        const { index: startOffset, 0: quote } = glyphs[index];
        startLookup(event, inLog({ surface, ownerId: owner, startId: id, endId: id, startOffset,
          endOffset: startOffset + quote.length, quote }, block), 'tap', key);
        focusLookupAction();
      };
      rail.append(key);
    }
  }

  function attachSingleBlock(block, surface, ownerId, blockId) {
    if (!/\p{Script=Han}/u.test(sourceText(block))) return block;
    Object.assign(block.dataset, { annotationSurface: surface, annotationOwner: ownerId, annotationBlock: blockId });
    const rail = element('span', 'an-rail');
    rail.dataset.lookupIgnore = '';
    attachLookup(block, rail);
    // Keep a message's text independent of the keyboard control, as in Talk.
    if (surface === 'tutor') {
      block.parentElement.classList.add('an-host');
      block.after(rail);
    } else block.append(rail);
    return block;
  }

  function practicePart(block, card, part) {
    if (card.lookupParts && !card.lookupParts.includes(part)) return block;
    if (card.kind === 'refresh' && part === 'prompt' && !card.refreshChoice && card.refreshTargetRanges?.length) {
      const eligible = [];
      let start = 0;
      for (const target of card.refreshTargetRanges) {
        if (start < target.start) eligible.push({ start, end: target.start });
        start = target.end;
      }
      const end = sourceText(block).length;
      if (start < end) eligible.push({ start, end });
      practiceLookupSpans.set(block, eligible);
    }
    return attachSingleBlock(block, 'practice', card.id, part);
  }

  function message(block, messageId, threadId) {
    if (!threadId) return attachSingleBlock(block, 'tutor', 'tutor', messageId);
    // Chat also has whole-message quotes and margin markers, even on English turns.
    Object.assign(block.dataset, { annotationSurface: 'chat', annotationOwner: threadId, annotationBlock: messageId });
    return block;
  }

  function attach(block) {
    const rail = element('span', 'an-rail');
    block.parentElement.classList.add('an-host');
    const { annotationSurface: surface, annotationOwner: owner, annotationBlock: id } = block.dataset;
    const shortcut = button('an-shortcut', 'Quote ' + (surface === 'read' ? 'paragraph' : 'message'));
    shortcut.onclick = () => openBlock(block);
    const marker = button('an-marker');
    marker.hidden = true;
    marker.setAttribute('aria-haspopup', 'dialog');
    marker.setAttribute('aria-controls', panel.id);
    marker.setAttribute('aria-expanded', 'false');
    const icon = element('span', 'an-glyph');
    icon.setAttribute('aria-hidden', 'true');
    const count = element('span', 'an-count');
    count.setAttribute('aria-hidden', 'true');
    marker.append(icon, count);
    function showGroup(mode) {
      const group = groupFor({ surface, ownerId: owner, startId: id });
      const thread = group.find(t => t.id === current?.id) || group[0];
      if (thread) show(inLog(thread.anchor, block), thread.id, marker, mode);
    }
    marker.onclick = () => {
      if (current?.trigger === marker && !current.preview) { close(true); return; }
      showGroup('inspect');
    };
    attachLookup(block, rail);
    marker.onpointerenter = e => {
      clearTimeout(hoverTimer);
      if (surface !== 'read' && e.pointerType === 'mouse' && (!current || current.preview))
        hoverTimer = setTimeout(() => showGroup('hover'), 160);
    };
    marker.onpointerleave = releasePreview;
    rail.append(shortcut, marker);
    block.after(rail);
    return { rail, marker, shortcut, count };
  }

  function render() {
    for (const [block, { rail }] of controls) {
      if (!block.isConnected || rail.previousElementSibling !== block) { rail.remove(); controls.delete(block); }
    }
    for (const block of document.querySelectorAll(sourceSelector)) {
      if (singleBlock(block.dataset.annotationSurface)) continue;
      if (!controls.has(block)) controls.set(block, attach(block));
      const { marker, count } = controls.get(block);
      const group = groupFor({ surface: block.dataset.annotationSurface, ownerId: block.dataset.annotationOwner, startId: block.dataset.annotationBlock });
      marker.hidden = !group.length;
      count.textContent = group.length > 1 ? String(group.length) : '';
      if (group.length) {
        const onlySaved = group.every(savedPassage);
        marker.classList.toggle('an-bookmark', onlySaved);
        const label = onlySaved ? 'saved passage' : 'note';
        marker.setAttribute('aria-label', group.length === 1 ? 'Open ' + label + ' on “' + group[0].anchor.quote + '”' :
          'Open ' + group.length + (onlySaved ? ' saved passages' : ' margin items'));
        marker.setAttribute('aria-expanded', String(Boolean(current?.id && group.some(t => t.id === current.id) && block === startBlock(current.anchor))));
      }
    }
    if (current) {
      if (!startBlock(current.anchor)?.getClientRects().length) close();
      else displayThread();
    }
    updateCapture();
    paint();
    if (lookup) paintLookup();
    schedulePosition();
  }

  toolbar.onpointerdown = e => e.preventDefault();
  function openCandidate(mode) {
    if (!candidate) return;
    const anchor = candidate;
    const trigger = lookupTrigger || startBlock(anchor)?.parentElement.querySelector('.an-shortcut');
    const thread = (anchor.surface === 'read' || mode === 'ask') && threadAt(anchor);
    window.getSelection()?.removeAllRanges();
    if (anchor.surface === 'practice' && mode === 'ask') {
      clearCandidate();
      askPractice(practiceSelectionFor(anchor), trigger);
      return;
    }
    if (anchor.surface === 'tutor' && mode === 'ask') {
      clearCandidate();
      askTutor(messageSelectionFor(anchor), trigger);
      return;
    }
    show(anchor, thread?.id, trigger, mode);
  }
  function chooseAction(action) {
    // A tap can expand from one character to a word. A quick Enter on
    // Save should keep the same word the lookup is about to show.
    if (lookup?.kind === 'tap' && lookup.pending && !lookup.checkingFrom)
      lookup.whenReady = action;
    else action();
  }
  compose.onclick = () => chooseAction(() => openCandidate(quoteOnly(candidate) ? 'edit' : 'ask'));
  withNote.onclick = () => chooseAction(() => openCandidate('capture'));
  appendNote.onclick = () => show(current.anchor, current.id, current.trigger, 'capture');
  discuss.onclick = () => show(current.anchor, current.id, current.trigger, 'ask');
  function captureAction(anchor, note) {
    if (anchor.surface === 'read') return { type: 'captureReading', anchor, note };
    if (anchor.surface === 'practice') return { type: 'capturePractice', selection: practiceSelectionFor(anchor), note };
    return { type: 'captureMessage', selection: messageSelectionFor(anchor), note };
  }
  function confirmSaved(rect) {
    clearTimeout(confirmationTimer);
    confirmation.style.left = rect.left + 'px';
    confirmation.style.top = rect.top + 'px';
    confirmation.textContent = 'Saved';
    confirmationTimer = setTimeout(() => { confirmation.textContent = ''; }, 1100);
  }
  // Receipt recovery after a lost reply also commits the note. Leave any
  // newer draft at this location alone.
  function selectionNoteSaved({ type, selection, note }) {
    const key = type === 'capturePractice' ? practiceNoteKey(selection) : messageNoteKey(selection);
    if (drafts.get(key)?.trim() === note) setDraft(key, '');
    if (!current || keyFor(current) !== key || input.value.trim() !== note) return;
    const rect = panel.getBoundingClientRect();
    close(true);
    confirmSaved(rect);
  }
  async function confirmPassageAction() {
    if (!candidate || capture.disabled) return;
    const anchor = candidate;
    const activeLookup = lookup;
    const target = lookupTrigger || startBlock(anchor)?.parentElement;
    const rect = toolbar.getBoundingClientRect();
    const keyboard = toolbar.contains(document.activeElement);
    if (!await submit(captureAction(anchor))) return;
    if (!candidate || lookup !== activeLookup || anchorKey(candidate) !== anchorKey(anchor)) return;
    window.getSelection()?.removeAllRanges();
    clearCandidate();
    if (keyboard || anchor.surface === 'practice') target?.focus({ preventScroll: true });
    confirmSaved(rect);
  }
  capture.onclick = () => chooseAction(confirmPassageAction);
  dismiss.onclick = () => close(true);
  panel.onpointerenter = () => clearTimeout(hoverTimer);
  panel.onpointerleave = releasePreview;
  panel.onpointerdown = panel.onfocusin = () => { if (current) current.preview = false; };
  chooser.onchange = () => open(chooser.value, current.anchor.log);
  input.oninput = () => { if (current) setDraft(keyFor(current), input.value); updateButtons(); };
  input.onkeydown = e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing && e.keyCode !== 229 && !save.disabled) {
      e.preventDefault();
      form.requestSubmit(save.hidden ? ask : save);
    }
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (!current || !input.value.trim() || inFlight || !canSubmit()) return;
    const view = current;
    const key = keyFor(view);
    const askTutor = e.submitter === ask;
    const { log, ...anchor } = view.anchor;
    const source = view.id ? { annotationId: view.id } : { anchor };
    const message = input.value.trim();
    const action = view.mode === 'capture' ? captureAction(view.anchor, message)
      : { type: 'annotationPost', ...source, message, askTutor };
    if (askTutor) {
      // The pending action owns this question. A follow-up draft belongs to
      // the new thread ID, which is also used by its margin marker.
      setComposerValue(input, '');
      setDraft(key, '');
      input.focus({ preventScroll: true });
      await submit(action);
      return;
    }
    const existing = new Set(sources().map(t => t.id));
    inFlight = key;
    updateButtons();
    try {
      if (!await submit(action) || action.type === 'capturePractice' || action.type === 'captureMessage') return;
      setDraft(key, '');
      if (current !== view) return;
      const id = view.id || sources().find(t => !existing.has(t.id) && anchorKey(t.anchor) === anchorKey(view.anchor))?.id;
      if (id) view.id = id;
      view.trigger = controls.get(startBlock(view.anchor))?.marker;
      close(true);
    } finally { inFlight = undefined; updateButtons(); }
  };

  // Hover the actual quoted words as well as the margin marker; a drag remains a native selection.
  document.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || event.buttons || (current && !current.preview) || candidate) return;
    if (panel.contains(event.target) || event.target.closest('.an-rail')) return;
    const block = sourceAt(event.target);
    if (block?.dataset.annotationSurface === 'read') return;
    const hits = rangesByBlock.get(block) || [];
    const hit = hits.find(({range}) => [...range.getClientRects()].some(rect =>
      event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom));
    if (!hit) { releasePreview(); return; }
    clearTimeout(hoverTimer);
    const anchor = inLog(hit.thread.anchor, block);
    if (current?.id !== hit.thread.id || current.anchor.log !== anchor.log) hoverTimer = setTimeout(() =>
      show(anchor, hit.thread.id, controls.get(startBlock(anchor))?.marker, 'hover'), 220);
  });

  document.addEventListener('selectionchange', () => {
    if (toolbar.contains(document.activeElement)) return;
    const next = selectedAnchor();
    if (next && candidate && next.log === candidate.log && anchorKey(next) === anchorKey(candidate)) return;
    if (!next) { if (!lookup) clearCandidate(); return; }
    if (current) close();
    offer(next);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing && (current || candidate)) {
      e.preventDefault();
      e.stopPropagation(); // The enclosing chat would minimize on the same keystroke.
      dismissPopover();
    } else if (candidate && !toolbar.hidden && e.key === 'Tab' && !e.shiftKey && !toolbar.contains(document.activeElement)) {
      e.preventDefault();
      const character = lookup && spelling.querySelector('button');
      if (character) character.focus({ preventScroll: true });
      else focusLookupAction();
    }
  }, true);
  document.addEventListener('pointerdown', e => {
    dismissedRange = undefined;
    if (panel.contains(e.target) || e.target.closest('.an-rail') || toolbar.contains(e.target)) return;
    const block = sourceAt(e.target);
    practiceFocus = block?.dataset.annotationSurface === 'practice' &&
      document.activeElement?.closest('[data-page="practice"]') ? document.activeElement : undefined;
    if (lookup && block && e.isPrimary && e.button === 0) {
      dismissedRange = sourceRanges(lookup.anchor).find(range => sourceAt(range.startContainer) === block);
    }
    close();
  });
  document.addEventListener('focusin', e => {
    if (candidate && toolbar.contains(e.relatedTarget) && !toolbar.contains(e.target) && e.target !== lookupTrigger) {
      clearCandidate();
    }
    if (current && !current.preview && !panel.contains(e.target) && !e.target.closest('.an-rail')) close();
  });
  new ResizeObserver(schedulePosition).observe(panel);
  window.addEventListener('resize', schedulePosition);
  window.addEventListener('scroll', schedulePosition, true);
  window.visualViewport?.addEventListener('resize', schedulePosition);
  window.visualViewport?.addEventListener('scroll', schedulePosition);
  function restore(action) {
    const id = action.annotationId || action.id;
    const key = action.annotationId || anchorKey(action.anchor);
    const draft = [action.message, drafts.get(id)].filter(Boolean).join('\n');
    if (key !== id) setDraft(id, '');
    setDraft(key, draft);
    if (current?.id === id && current.mode !== 'capture') {
      current.id = action.annotationId;
      setComposerValue(input, draft);
    }
  }
  function practiceOpen() {
    return candidate?.surface === 'practice' || current?.anchor.surface === 'practice';
  }
  function activeIn(log) {
    const anchor = candidate || current?.anchor;
    return Boolean(anchor && log.contains(startBlock(anchor)));
  }
  return { render, close, open, restore, practicePart, practiceOpen, selectionNoteSaved, message, activeIn };
}
