import { session } from './session.js';
import { setComposerValue, watchComposer } from './composers.js';
import { withIcon } from './icons.js';

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text, listener, className) {
  const control = node('button', text, className);
  control.type = 'button';
  control.onclick = listener;
  return control;
}

function lookup(state, ref) {
  if (typeof ref !== 'string') return null;
  const [documentId, paragraphId, annotationId, ...rest] = ref.split('/');
  const document = state?.reading?.documents.find((entry) => entry.id === documentId);
  if (!document || rest.length) return null;
  const annotation = annotationId === undefined
    ? undefined
    : state.reading.annotations.find(
        (entry) => entry.documentId === documentId && entry.paragraphId === paragraphId && entry.id === annotationId,
      );
  if (annotationId !== undefined && !annotation) return null;
  return { document, paragraphId, annotation };
}

export function readingLabel(state, referenceId) {
  return lookup(state, referenceId)?.document.title || '';
}

export function referenceForSource(state, source) {
  if (!source) return '';
  if (lookup(state, source)) return source;
  return state?.reading?.documents.find((entry) => source.includes(entry.title))?.id || '';
}

export function readingPreviewUrl(documentId, paragraphId = '') {
  return '/api/reading/' + encodeURIComponent(documentId) + '?preview=' + encodeURIComponent(paragraphId);
}

// A mark changes discovery, never whether an existing link can open the text.
export function readingVisibility(board) {
  const shelves = new Map();
  for (const key of board?.archivedGroups || []) shelves.set(key, 'archived');
  for (const key of board?.deletedGroups || []) shelves.set(key, 'deleted');
  return id => {
    const shelf = shelves.get('read:' + id) || 'visible';
    return { shelf, inHistory: shelf !== 'deleted' };
  };
}

export function importedDocument(document) {
  return Boolean(document.sourceUrl) || document.importMethod === 'pdf';
}

export function renderReadingFolio(folio, { kind, sourceUrl }) {
  folio.replaceChildren(kind);
  if (!sourceUrl) return;
  let url;
  try {
    url = new URL(sourceUrl);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  const source = folio.ownerDocument.createElement('a');
  source.textContent = url.hostname;
  source.href = url.href;
  source.target = '_blank';
  source.rel = 'noopener noreferrer';
  folio.append(' · ', source);
}

// Follow the paragraph crossing the upper third of the reading viewport.
export function paragraphAtScroll(scroller, rows, currentParagraphId) {
  if (scroller.scrollHeight <= scroller.clientHeight) return currentParagraphId;
  const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
  const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 3;
  let current = rows.keys().next().value;
  for (const [id, prose] of rows) {
    if (!atEnd && prose.getBoundingClientRect().top > line) break;
    current = id;
  }
  return current;
}

export function createReading({
  pendingPositions, persist, savePosition, resumeOnReload,
  host, importPanel, loadParagraphs, submit, canSubmit, getPending, retryPending, openImported, openAnnotation, refreshAnnotations,
}) {
  let state;
  let documentView;
  let documentRequest;
  let rows = new Map();
  let active = false;
  let busy = true;
  let retryTimer;
  let retryDelay = 1000;
  let sendingPosition = false;
  let positionTimer;
  let scrollIntent = 0;
  let currentParagraphId;
  let passageHash;
  let importRevision = 0;
  let preview;
  let pasteUrl;
  let extractingPdf = false;

  const library = withIcon(node('a', 'Library', 'reader-library'), 'read');
  library.href = '#library';
  const title = node('h1');
  title.lang = 'zh';
  title.tabIndex = -1;
  const folio = node('p', '', 'small folio');
  const pdfFile = node('input');
  pdfFile.type = 'file';
  pdfFile.accept = 'application/pdf,.pdf';
  pdfFile.hidden = true;
  const uploadPdf = button('Upload PDF', () => pdfFile.click(), 'text-button');
  const pdfStatus = node('p', '', 'notice');
  pdfStatus.setAttribute('role', 'status');
  pdfStatus.hidden = true;
  const pdfPages = node('progress');
  pdfPages.setAttribute('aria-label', 'PDF pages read');
  pdfPages.hidden = true;
  function pdfMessage(message) {
    pdfStatus.textContent = message;
    pdfStatus.hidden = !message;
    pdfPages.hidden = true;
  }
  pdfFile.onchange = async () => {
    const file = pdfFile.files[0];
    pdfFile.value = '';
    if (!file || !canSubmit()) return;
    resetImportFeedback();
    const revision = importRevision;
    extractingPdf = true;
    update();
    pdfMessage('Reading PDF…');
    try {
      const { readPdf } = await import('./pdf-import.js');
      const document = await readPdf(file, (count, total) => {
        if (revision !== importRevision) return;
        pdfPages.max = total;
        pdfPages.value = count;
        pdfPages.hidden = false;
      });
      if (revision !== importRevision) return;
      if (!canSubmit()) {
        pdfMessage('Finish the current action, then choose the PDF again.');
        return;
      }
      pdfMessage('');
      extractingPdf = false;
      await submit({ type: 'importPdf', ...document });
    } catch (err) {
      if (revision === importRevision) pdfMessage(err.message || 'Could not read this PDF.');
    } finally {
      if (revision === importRevision) {
        extractingPdf = false;
        update();
      }
    }
  };
  const importForm = node('form', undefined, 'reader-import');
  importForm.id = 'reader-import-form';
  const url = node('input');
  url.id = 'reader-url';
  url.type = 'url';
  url.required = true;
  url.maxLength = 2048;
  url.placeholder = 'https://…';
  url.autocomplete = session ? 'off' : 'url';
  const urlLabel = node('label', 'Reading URL');
  urlLabel.htmlFor = url.id;
  const importLine = node('div', undefined, 'intake-line');
  const importButton = node('button', 'Import reading', 'primary');
  importButton.dataset.mutation = '';
  const importError = node('p', '', 'notice');
  importError.hidden = true;
  importError.setAttribute('role', 'alert');
  importError.id = 'reader-url-error';
  url.setAttribute('aria-describedby', importError.id);
  const previewBox = node('div', undefined, 'reader-import-preview');
  previewBox.hidden = true;
  const previewTitle = node('strong');
  previewTitle.tabIndex = -1;
  const previewExcerpt = node('p');
  previewTitle.lang = previewExcerpt.lang = 'zh';
  const accept = button('Import this text', () => {
    if (canSubmit() && preview && url.value.trim() === preview.url) {
      submit({ type: 'importReading', url: preview.url, acceptPreview: preview.token });
    }
  }, 'primary');
  accept.dataset.mutation = '';
  previewBox.append(previewTitle, previewExcerpt, accept);
  const pasteToggle = button('Paste article text', () => openPaste(url.value.trim()), 'secondary');
  pasteToggle.hidden = true;
  const pasteBox = node('div', undefined, 'reader-import-paste');
  pasteBox.hidden = true;
  const pasteLabel = node('label', 'Article text');
  const pastedText = node('textarea');
  pastedText.id = 'reader-pasted-text';
  pasteLabel.htmlFor = pastedText.id;
  pastedText.rows = 1;
  watchComposer(pastedText);
  const pasteSave = node('button', 'Import pasted text', 'primary');
  pasteSave.type = 'submit';
  pasteSave.dataset.mutation = '';
  pasteBox.append(pasteLabel, pastedText, pasteSave);
  function openPaste(source) {
    if (pasteUrl !== source) setComposerValue(pastedText, '');
    pasteUrl = source;
    url.value = source;
    pasteBox.hidden = false;
    importButton.hidden = true;
    pasteToggle.hidden = true;
    previewBox.hidden = true;
    pastedText.required = true;
    pastedText.focus();
  }
  function resetImportFeedback() {
    importRevision++;
    extractingPdf = false;
    pdfMessage('');
    preview = undefined;
    pasteUrl = undefined;
    pasteBox.hidden = true;
    pasteToggle.hidden = true;
    setComposerValue(pastedText, '');
    pastedText.required = false;
    pastedText.setCustomValidity('');
    importButton.hidden = false;
    previewBox.hidden = true;
    importError.hidden = true;
    update();
  }
  importLine.append(url, importButton);
  importForm.append(urlLabel, importLine, importError, pasteToggle, previewBox, pasteBox);
  importForm.onsubmit = event => {
    event.preventDefault();
    if (!canSubmit()) return;
    if (!pasteBox.hidden && pasteUrl === url.value.trim()) {
      const text = pastedText.value.trim();
      if (!text || text.length > 120000) {
        pastedText.setCustomValidity(text ? 'Choose up to 120,000 characters to import.' : 'Paste the article text first.');
        pastedText.reportValidity();
        return;
      }
      submit({ type: 'importReading', url: pasteUrl, pastedText: text });
      return;
    }
    resetImportFeedback();
    submit({ type: 'importReading', url: url.value.trim() });
  };
  pastedText.oninput = () => {
    pastedText.setCustomValidity('');
    importRevision++;
  };
  url.oninput = resetImportFeedback;
  const pdfTools = node('div', undefined, 'home-import-pdf');
  pdfTools.append(uploadPdf, pdfFile, pdfStatus, pdfPages);
  const importProgress = node('div', undefined, 'reader-import-progress');
  const importStatus = node('span');
  importStatus.setAttribute('role', 'status');
  const retryImport = button('Retry', () => retryPending(), 'text-button');
  retryImport.dataset.turnRetry = '';
  importProgress.append(importStatus, retryImport);
  importProgress.hidden = true;
  importPanel.append(importForm, pdfTools, importProgress);

  const resume = withIcon(button('Go to bookmark', () => {
    focusPassage(state.reading.positions[documentView.id]);
  }), 'resume');
  resume.title = 'Go to saved place';
  const bookmarkButton = withIcon(button('Set bookmark', setBookmark), 'bookmark');
  bookmarkButton.title = 'Set bookmark at current paragraph';
  const bookmarkStatus = node('span', '', 'bookmark-status');
  bookmarkStatus.setAttribute('role', 'status');
  let feedbackTimer;
  const passage = node('div', undefined, 'passage reader-passage');
  const importWarning = node('p', '', 'notice');
  importWarning.hidden = true;
  const pasteHistorical = node('a', 'Paste article text', 'secondary');
  pasteHistorical.hidden = true;
  const progress = node('progress', undefined, 'reader-progress');
  progress.max = 1;
  progress.value = 0;
  progress.setAttribute('aria-label', 'Reading position');
  const scroller = node('div', undefined, 'reader-scroll');
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', 'Reading passage');
  const sheet = node('article', undefined, 'reader-sheet');
  sheet.append(folio, title, importWarning, pasteHistorical, passage);
  scroller.append(sheet);
  const returnControl = node('div', undefined, 'reader-return');
  const roomActions = node('div', undefined, 'room-toolbar');
  roomActions.id = 'room-actions';
  roomActions.setAttribute('role', 'group');
  roomActions.ariaLabel = 'Reading tools';
  // Let the real controls wrap at the available width before the passage arrives.
  roomActions.append(bookmarkButton, resume, bookmarkStatus);
  function showReadingTools(ready) {
    roomActions.style.visibility = ready ? '' : 'hidden';
    progress.hidden = !ready;
  }
  showReadingTools(false);
  const libraryLink = node('div', undefined, 'reader-index');
  const statusLabel = node('span', '', 'reader-disposition');
  libraryLink.append(library, statusLabel, progress);
  returnControl.append(libraryLink, roomActions);
  host.replaceChildren(returnControl, scroller);
  // Keep line breaks and the vertical reading position. Move the column only
  // as far as needed to clear a window, leaving room for the margin markers.
  function fitWindows(windows, barTop) {
    const width = passage.getBoundingClientRect().width;
    const center = scroller.clientWidth / 2;
    const tools = window.getComputedStyle(returnControl).position === 'absolute' ? returnControl.getBoundingClientRect().right : 0;
    const gap = parseFloat(window.getComputedStyle(host).fontSize);
    const left = center - width / 2;
    const right = center + width / 2 + 2.5 * gap;
    let shift = 0;
    let bottom = 0;
    for (const panel of windows) {
      const overlap = right - panel.left;
      if (overlap <= 0 || panel.right <= left - shift) continue;
      if (left - overlap >= tools + gap) shift = Math.max(shift, overlap);
      else bottom = Math.max(bottom, barTop - panel.top);
    }
    sheet.style.right = shift + 'px';
    scroller.style.marginBottom = bottom + 'px';
  }

  function updateProgress() {
    if (!active) return;
    const distance = scroller.scrollHeight - scroller.clientHeight;
    progress.value = distance > 0 ? Math.max(0, Math.min(1, scroller.scrollTop / distance)) : 1;
  }
  const resize = new ResizeObserver(updateProgress);
  resize.observe(scroller);
  resize.observe(sheet);

  function buildParagraph(documentId, paragraph) {
    const section = node('div', undefined, 'reader-paragraph');
    const prose = node(paragraph.kind === 'heading' ? 'h2' : 'p', undefined, 'reader-prose');
    prose.lang = 'zh';
    prose.tabIndex = -1;
    const source = node('span', paragraph.text, 'reader-text');
    source.dataset.annotationSurface = 'read';
    source.dataset.annotationOwner = documentId;
    source.dataset.annotationBlock = paragraph.id;
    prose.append(source);
    section.append(prose);
    rows.set(paragraph.id, prose);

    return section;
  }

  function mount(nextDocument) {
    if (documentView?.id === nextDocument.id) return;
    documentView = nextDocument;
    currentParagraphId = nextDocument.paragraphs[0].id;
    rows = new Map();
    title.textContent = nextDocument.title;
    renderReadingFolio(folio, nextDocument);
    importWarning.textContent = nextDocument.importWarning || '';
    importWarning.hidden = !nextDocument.importWarning;
    pasteHistorical.hidden = !nextDocument.canPaste;
    if (nextDocument.canPaste) pasteHistorical.href = '#home/import/' + encodeURIComponent(nextDocument.id);
    passage.replaceChildren(...nextDocument.paragraphs.map((paragraph) => buildParagraph(nextDocument.id, paragraph)));
  }

  function update() {
    if (!state?.reading) return;
    const { action, busy: sending, error } = getPending();
    const importing = action?.type === 'importPdf' || action?.type === 'importReading';
    importProgress.hidden = !importing;
    retryImport.hidden = !importing || sending;
    let status = '';
    if (importing) {
      if (!sending) status = error || 'Import interrupted.';
      else if (action.type === 'importPdf') status = 'Saving “' + action.title + '”…';
      else if (action.pastedText !== undefined || action.acceptPreview) status = 'Saving reading…';
      else status = 'Opening reading…';
      if (action.type === 'importReading' && action.url !== url.value.trim()) status += ' ' + action.url;
    }
    if (importStatus.textContent !== status) importStatus.textContent = status;
    const blocked = busy || Boolean(action) || extractingPdf;
    importButton.disabled = blocked;
    uploadPdf.disabled = blocked;
    accept.disabled = blocked;
    pasteToggle.disabled = blocked;
    pasteSave.disabled = blocked;

    if (!documentView) return;
    const { shelf } = readingVisibility(state.board)(documentView.id);
    statusLabel.textContent = shelf === 'archived' ? 'Archived' : shelf === 'deleted' ? 'Deleted' : '';
    resume.disabled = !state.reading.positions[documentView.id];
    bookmarkButton.setAttribute('aria-disabled', String(!canSubmit()));
  }

  function focusPassage(paragraphId) {
    const prose = rows.get(paragraphId);
    if (!prose) return;
    currentParagraphId = paragraphId;
    scrollIntent = 0;
    prose.focus({ preventScroll: true });
    prose.scrollIntoView({ block: 'start' });
  }

  async function enter(reference) {
    documentRequest?.abort();
    active = true;
    passageHash = undefined;
    scrollIntent = 0;
    const source = lookup(state, reference);
    scroller.hidden = !source;
    bookmarkStatus.textContent = '';
    if (!source) {
      showReadingTools(false);
      documentView = undefined;
      passage.replaceChildren();
      flushPosition();
      return false;
    }
    if (documentView?.id !== source.document.id) {
      documentView = undefined;
      rows.clear();
      showReadingTools(false);
      title.textContent = source.document.title;
      renderReadingFolio(folio, source.document);
      importWarning.hidden = pasteHistorical.hidden = true;
      passage.replaceChildren(node('p', 'Loading reading…', 'small'));
      const controller = new AbortController();
      documentRequest = controller;
      const hash = location.hash;
      try {
        const paragraphs = await loadParagraphs(source.document.id, controller.signal);
        if (controller.signal.aborted || location.hash !== hash) return;
        mount({ ...source.document, paragraphs });
      } catch (err) {
        if (controller.signal.aborted || location.hash !== hash) return;
        passage.replaceChildren();
        throw err;
      } finally {
        if (documentRequest === controller) documentRequest = undefined;
      }
    }
    if (source.paragraphId !== undefined && !rows.has(source.paragraphId)) {
      showReadingTools(false);
      scroller.hidden = true;
      return false;
    }
    showReadingTools(true);
    update();
    refreshAnnotations();
    const bookmark = bookmarkFor(documentView);
    const firstParagraphId = documentView.paragraphs[0].id;
    const position = rows.has(bookmark) ? bookmark : firstParagraphId;
    const paragraphId = source.paragraphId || position;
    if (source.paragraphId) passageHash = location.hash;
    currentParagraphId = paragraphId;
    scroller.scrollTop = 0;
    if (source.paragraphId || paragraphId !== firstParagraphId) focusPassage(paragraphId);
    else title.focus({ preventScroll: true });
    updateProgress();
    if (source.annotation) openAnnotation(source.annotation.id);
    // A visit at an unchanged bookmark still refreshes the tutor's recent readings.
    // Sending the first paragraph lets the server keep a newer bookmark from another tab.
    queuePosition(firstParagraphId, 0, true);
    return true;
  }

  function paragraphIndex(doc, id) {
    return doc.paragraphs.findIndex(p => p.id === id);
  }

  function bookmarkFor(doc) {
    let bookmark = state.reading.positions[doc.id];
    const { action } = getPending();
    for (const entry of action?.setBookmark ? [action, ...pendingPositions] : pendingPositions) {
      if (entry?.documentId !== doc.id) continue;
      if (entry.setBookmark || paragraphIndex(doc, entry.paragraphId) > paragraphIndex(doc, bookmark)) {
        bookmark = entry.paragraphId;
      }
    }
    return bookmark;
  }

  async function flushPosition() {
    if (sendingPosition || retryTimer || !pendingPositions.length || !canSubmit()) return;
    sendingPosition = true;
    const position = pendingPositions[0];
    try {
      if (position.setBookmark) {
        // Hand ownership (including retries) to the foreground action.
        pendingPositions.shift();
        await submit({ type: 'readingPosition', ...position });
      } else {
        // Keep the same request at the front through failures and reloads.
        position.id ??= crypto.randomUUID();
        persist();
        const result = await savePosition({ type: 'readingPosition', ...position });
        // A concurrent journal write can conflict once. A persistently
        // unavailable passage must not strand later bookmarks.
        if (result === 'retry' || (result === 'conflict' && retryDelay === 1000)) {
          retryTimer = setTimeout(retryPosition, retryDelay);
          retryDelay = Math.min(60_000, retryDelay * 2);
          return;
        }
        retryDelay = 1000;
        pendingPositions.shift();
        persist();
      }
    } finally {
      sendingPosition = false;
    }
    if (positionTimer === undefined) flushPosition();
  }

  function retryPosition() {
    window.clearTimeout(retryTimer);
    retryTimer = undefined;
    flushPosition();
  }
  window.addEventListener('online', retryPosition);

  function queuePosition(paragraphId, delay, opening = false) {
    const index = paragraphIndex(documentView, paragraphId);
    if (!opening && index <= paragraphIndex(documentView, bookmarkFor(documentView))) return;
    const last = pendingPositions.at(-1);
    if (last?.documentId === documentView.id && !last.setBookmark && !last.id) {
      if (index > paragraphIndex(documentView, last.paragraphId)) last.paragraphId = paragraphId;
    } else pendingPositions.push({ documentId: documentView.id, paragraphId });
    // The tab can recover queued progress before the server acknowledges it.
    // Only retire the link we entered, never a visit or a new navigation.
    if (!opening && location.hash === passageHash) resumeOnReload(documentView.id);
    persist();
    window.clearTimeout(positionTimer);
    if (!delay || index === documentView.paragraphs.length - 1) {
      positionTimer = undefined;
      flushPosition();
      return;
    }
    positionTimer = window.setTimeout(() => {
      positionTimer = undefined;
      flushPosition();
    }, delay);
  }

  function setBookmark() {
    if (!active || !documentView || !canSubmit()) return;
    const paragraphId = paragraphAtScroll(scroller, rows, currentParagraphId);
    // Send any furthest paragraph (including completion) before moving the bookmark back.
    window.clearTimeout(positionTimer);
    positionTimer = undefined;
    pendingPositions.push({ documentId: documentView.id, paragraphId, setBookmark: true, bookmarkOrigin: location.hash });
    persist();
    retryPosition();
  }

  function trackPosition(event) {
    if (!active || !(event.target instanceof Element)) return;
    if (event.target.closest('#tutor, input, textarea, select, [contenteditable]')) return;
    if (event.type === 'keydown' && event.key === ' ' && event.target.closest('button, a')) return;
    scrollIntent = performance.now() + 1500;
    // A short reading can fit on screen, so a forward gesture at its end produces no scroll event.
    if (documentView && scroller.scrollHeight <= scroller.clientHeight &&
        ((event.type === 'wheel' && event.deltaY > 0) ||
         (event.type === 'keydown' && ['End', 'PageDown', 'ArrowDown', ' '].includes(event.key)))) {
      currentParagraphId = documentView.paragraphs.at(-1).id;
      queuePosition(currentParagraphId, 0);
    }
  }

  scroller.addEventListener('wheel', trackPosition, { passive: true });
  scroller.addEventListener('touchmove', trackPosition, { passive: true });
  scroller.addEventListener('keydown', (event) => {
    if (['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End', ' '].includes(event.key)) trackPosition(event);
  });
  scroller.addEventListener('pointerdown', event => {
    if (event.target === scroller) trackPosition(event);
  });
  scroller.addEventListener('scroll', () => {
    updateProgress();
    if (!active || performance.now() > scrollIntent || !documentView) return;
    currentParagraphId = paragraphAtScroll(scroller, rows, currentParagraphId);
    queuePosition(currentParagraphId, 550);
  }, { passive: true });

  return {
    fitWindows,
    render(nextState) {
      state = nextState;
      if (!state.reading) return;
      update();
    },
    openImport(prefill, repairId, startImport = false) {
      if (!importPanel.open) importPanel.showModal();
      const repair = repairId && lookup(state, repairId)?.document;
      if (repair?.canPaste) openPaste(repair.sourceUrl);
      else {
        const { action } = getPending();
        if (prefill && prefill !== url.value) {
          resetImportFeedback();
          url.value = prefill;
        } else if (action?.type === 'importReading' && !url.value) {
          url.value = action.url;
          if (action.pastedText !== undefined) {
            openPaste(action.url);
            setComposerValue(pastedText, action.pastedText);
          }
        }
        (preview ? previewTitle : pasteBox.hidden ? url : pastedText).focus();
        if (startImport && pasteBox.hidden && !preview && importError.hidden) importForm.requestSubmit();
      }
    },
    closeImport() {
      if (importPanel.open) importPanel.close();
      if (extractingPdf) {
        importRevision++;
        extractingPdf = false;
        pdfMessage('');
        update();
      }
    },
    pdfMessage,
    trackImport(action) {
      const revision = importRevision;
      return () => importPanel.open && revision === importRevision &&
        (action.type === 'importPdf' || (url.value.trim() === action.url &&
          (action.pastedText === undefined || pastedText.value.trim() === action.pastedText)));
    },
    importError(submittedUrl, message, candidate, canPaste, submittedText) {
      if (submittedText !== undefined) {
        openPaste(submittedUrl);
        setComposerValue(pastedText, submittedText);
        importError.textContent = message;
        importError.hidden = false;
        return;
      }
      resetImportFeedback();
      pasteToggle.hidden = !canPaste;
      url.value = submittedUrl;
      importError.textContent = message;
      importError.hidden = false;
      if (candidate) {
        preview = { url: submittedUrl, token: candidate.token };
        previewTitle.textContent = candidate.title;
        previewExcerpt.textContent = candidate.excerpt;
        previewBox.hidden = false;
        previewTitle.focus();
      }
    },
    imported(documentId) {
      resetImportFeedback();
      url.value = '';
      openImported(documentId);
    },
    documentId: () => documentView?.id,
    currentPosition: () => documentView && !scroller.hidden && rows.has(currentParagraphId)
      ? { documentId: documentView.id, paragraphId: currentParagraphId } : undefined,
    tutorContext(reference) {
      const target = lookup(state, reference);
      if (!target) return { source: 'Reading', title: 'Reading' };
      // The document link is usable while its paragraphs are still crossing the wire.
      const { document, paragraphId } = target;
      if (documentView?.id !== document.id) return { source: document.title, title: document.title, referenceId: document.id };
      if (paragraphId !== undefined && !rows.has(paragraphId)) return { source: 'Reading', title: 'Reading' };
      const paragraph = documentView.paragraphs.find(p => p.id === currentParagraphId);
      return {
        source: (document.title + '\n' + paragraph.text).slice(0, 12000),
        title: document.title, referenceId: document.id + '/' + paragraph.id,
      };
    },
    bookmarkSaved() {
      clearTimeout(feedbackTimer);
      bookmarkStatus.textContent = 'Bookmark set';
      feedbackTimer = setTimeout(() => { bookmarkStatus.textContent = ''; }, 1600);
    },
    enter,
    leave() {
      documentRequest?.abort();
      showReadingTools(false);
      active = false;
      scrollIntent = 0;
      window.clearTimeout(positionTimer);
      positionTimer = undefined;
      flushPosition();
    },
    setBusy(value) {
      busy = value;
      update();
      if (!busy && positionTimer === undefined) flushPosition();
    },
  };
}

// Reading questions share the Tutor window. Keep margin IDs out of Tutor's
// message lookup path and link the quote back to the original discussion.
export function readingTurns(state, documentId) {
  const threads = new Map(state.annotationThreads.map(thread => [thread.id, thread]));
  return (state.readingQuestions?.[documentId] || []).flatMap(location => {
    if ('tutorIndex' in location) {
      const index = location.tutorIndex;
      return [state.tutor[index], state.tutor[index + 1]];
    }
    const { annotationId, index } = location;
    const { anchor, messages } = threads.get(annotationId);
    const reference = { kind: 'annotation', id: annotationId, label: anchor.quote };
    return [
      { role: 'user', text: messages[index].text, reference },
      { role: 'assistant', text: messages[index + 1].text, annotationId, index: index + 1 },
    ];
  });
}
