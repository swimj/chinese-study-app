import { readDraft, writeDraft } from './session.js';
import { createPhotoFocus } from './photo-focus.js';
import { createCaptureChoices } from './capture-choices.js';
import { setComposerValue } from './composers.js';
import { showScreenshot, attachmentUrl, prepareScreenshot } from './images.js';

export function replyTarget(state, message) {
  if (message?.role !== 'assistant') return;
  if (message.captureQuestionId && !message.captureResolved) {
    const submission = state.tutor.find(turn => turn.role === 'user' && turn.id === message.captureQuestionId);
    const original = submission?.captureOriginId
      ? state.tutor.find(turn => turn.id === submission.captureOriginId)
      : submission;
    return { captureQuestionId: message.captureQuestionId, label: original?.text || (original?.attachmentId ? 'your screenshot' : 'this question') };
  }
  const item = wordForTurn(state, message);
  if (item?.status === 'clarify') return { wordReplyTo: { intakeId: item.id, requestId: item.requestId }, label: item.text };
}
export function wordForTurn(state, message) {
  if (!message.wordIntakeId || message.role !== 'assistant') return;
  return state.wordIntakes.find(item => item.id === message.wordIntakeId && item.requestId === message.wordRequestId);
}

function isReadingLink(text) {
  return /^https?:\/\/\S+$/i.test(text.trim());
}
function offersContext(text) {
  return /\p{Script=Han}/u.test(text) && !isReadingLink(text);
}

export function createCapture({ keepStashing, onExplore, get, submit, retryPending, holdPreview, canSubmit, ui, persist, refresh, openReading, uploadScreenshot, guide, savedPieceHref }) {
  const form = get('word-form');
  const document = form.ownerDocument;
  const input = get('word-text');
  const context = get('word-context');
  const contextLabel = get('capture-context-label');
  const heading = get('word-heading');
  const back = get('word-back');
  const next = get('word-next');
  const send = get('capture-submit');
  const sendLabel = get('capture-submit-label');
  const error = get('word-refresh-error');
  const fileInput = get('capture-file');
  const attach = get('capture-attach');
  const remove = get('capture-remove');
  const preview = get('capture-preview');
  const image = get('capture-image');
  const imageStatus = get('capture-image-status');
  const handoffImages = new WeakMap();
  let handoffs;
  // Keep the one current JPEG separate from the text saved on every keystroke.
  // Once sent, the action itself carries the uploaded attachment ID.
  const imageKey = document.body.dataset.uiKey + '.stash-image';
  let screenshot;
  let previewUrl;
  let preparing = false;
  let chosen;
  let photoPath = ui.pending?.photoPath;
  let waitTimer;
  let pollTimer;
  let polling = false;
  let hasPendingProgress = false;
  // A save can finish before its dictionary label arrives. Refresh quietly
  // while the check runs, without polling a failed background job forever.
  const dictionaryDelays = [2000, 5000, 12000];
  let pendingWord;
  let dictionaryPoll = 0;

  const choices = get('stash-choices');
  const switcher = get('stash-free');
  const nextSlot = get('stash-next');
  const more = get('keep-stashing');
  const waitStatus = get('stash-wait');
  const failure = get('stash-failure');
  const retry = failure.querySelector('button');
  const nav = get('stash-navigation');
  const goBack = get('stash-back');
  const addContext = get('stash-context');
  const keep = get('stash-keep');
  const receipt = get('stash-receipt');
  const fields = {
    photo: 'Note or question about the screenshot',
    anything: 'A word, a link, or a sentence',
    word: 'Mandarin word or expression',
    phrase: 'Phrase or line',
    question: 'Your question',
  };
  const actions = createCaptureChoices({
    get, guide, getReply: intent => ui.stashReply?.intent === intent ? ui.stashReply.value : '',
    onSelect: details => confirmCapture(details),
    onDraft(intent, value) {
      ui.stashReply = { intent, value };
      persist();
    },
  });
  const photo = createPhotoFocus(get('photo-focus'), value => {
    ui.stashFocus = value;
    actions.close();
    saveView();
  });
  let kind = ui.stashKind || 'anything';
  let home = ui.stashHome || !(ui.wordDraft || ui.wordAttachmentId || ui.wordContext || ui.stashReply?.value);
  setComposerValue(input, ui.wordDraft || '');
  setComposerValue(context, ui.wordContext || '');
  function saveView() {
    if (!chosen && !ui.pending) failure.hidden = true;
    ui.stashKind = kind;
    ui.stashHome = home;
    persist();
    renderComposer();
  }
  function draft() {
    return { type: 'draft', captureKind: kind, text: input.value, context: context.value,
      attachmentId: ui.wordAttachmentId, focus: ui.stashFocus, reply: ui.stashReply };
  }
  function hasDraft() {
    return Boolean(input.value || context.value || hasScreenshot() || ui.stashReply?.value);
  }
  function guided() {
    return kind === 'phrase';
  }
  function locked() {
    return Boolean(preparing || chosen || photoPath);
  }
  function ready() {
    if (home || preparing || photoPath) return false;
    if (kind === 'word') return input.value.trim().length <= 320 && /\p{Script=Han}/u.test(input.value);
    if (kind === 'photo') return hasScreenshot();
    return Boolean(input.value.trim() || hasScreenshot());
  }
  function hasScreenshot() {
    return Boolean(screenshot || ui.wordAttachmentId);
  }
  function imageMessage(message, failed = false) {
    imageStatus.textContent = message;
    imageStatus.classList.toggle('sr', message === 'Screenshot attached.');
    imageStatus.dataset.error = String(failed);
  }
  function renderComposer() {
    const attached = hasScreenshot();
    const busy = locked();
    const picture = kind === 'photo' && attached;
    const free = kind === 'anything';
    const takingNote = free && !attached && ui.wordStep === 'context';
    const extra = !takingNote && (ui.wordStep === 'context' || ui.wordStep === 'extra' || (attached && context.value));
    const needsContext = free && !attached && !extra && !takingNote && offersContext(input.value);
    choices.hidden = !home;
    nav.hidden = home || picture;
    // Use the same header slot for Back while composing and Done after saving.
    if (!home && picture) {
      if (goBack.parentElement === nav) {
        heading.after(nextSlot);
        nextSlot.prepend(goBack);
      }
      if (attach.parentElement !== preview) preview.insertBefore(attach, remove);
    } else {
      if (goBack.parentElement !== nav) {
        nav.append(nextSlot);
        nav.prepend(goBack);
      }
      if (attach.parentElement === preview) keep.before(attach);
    }
    goBack.disabled = switcher.disabled = busy;
    back.disabled = addContext.disabled = busy;
    get('stash-response').readOnly = !!chosen;
    if (handoffs) handoffs.inert = !!chosen;
    // A previous receipt must not look like confirmation of this entry.
    receipt.style.visibility = chosen ? 'hidden' : '';
    switcher.hidden = free || picture;
    get('stash-kind').textContent = get('stash-' + kind).textContent;
    get('photo-focus').inert = busy;
    input.hidden = home || takingNote;
    context.hidden = home || (!takingNote && !extra);
    contextLabel.hidden = home || !extra;
    context.setAttribute('aria-labelledby', extra ? 'capture-context-label' : 'word-heading');
    if (extra) context.removeAttribute('aria-describedby');
    else context.setAttribute('aria-describedby', 'word-back');
    form.dataset.kind = home ? '' : kind;
    heading.textContent = takingNote && !home ? 'Any context you want to add?' : 'Stash anything';
    context.placeholder = 'Optional';
    back.hidden = !takingNote;
    if (takingNote) {
      back.textContent = '← ' + input.value.trim();
      back.ariaLabel = 'Edit original text · ' + input.value.trim();
    }
    addContext.hidden = !['word', 'phrase'].includes(kind) || extra;
    input.required = !home && !attached && kind !== 'photo';
    input.readOnly = context.readOnly = !!chosen || !!photoPath;
    get('stash-word-hint').hidden = home || kind !== 'word' || !input.value.trim() || /\p{Script=Han}/u.test(input.value);
    input.maxLength = kind === 'word' ? 320 : 2048;
    input.ariaLabel = attached ? fields.photo : fields[kind];
    input.placeholder = picture ? 'Anything to add?' : attached || kind === 'photo' ? 'Note or question (optional)' : fields[kind] + '…';
    attach.hidden = !free && !attached && kind !== 'photo';
    attach.ariaLabel = attach.title = attached ? 'Replace screenshot' : 'Attach screenshot';
    attach.ariaDisabled = remove.ariaDisabled = String(busy);
    fileInput.disabled = busy;
    preview.hidden = home || !attached;
    send.parentElement.hidden = home || actions.open;
    next.hidden = !ready() || !needsContext;
    keep.hidden = !picture && (!ready() || !guided());
    keep.textContent = picture ? 'Come back to this' : 'Just keep it';
    keep.title = picture ? 'Save in History for the tutor to look at' : '';
    send.hidden = !picture && (!ready() || needsContext);
    if (picture) sendLabel.textContent = 'Explore this';
    else if (guided()) sendLabel.textContent = 'Tutor options';
    else if (kind === 'word') sendLabel.textContent = 'Save word';
    else sendLabel.textContent = free && !attached && isReadingLink(input.value) ? 'Import reading' : 'Send';
  }
  function activeField() {
    if (home) return get('stash-' + kind);
    return !input.hidden ? input : context;
  }
  function editOriginal() {
    delete ui.wordStep;
    saveView();
    input.focus();
  }
  function previous() {
    if (locked() || home) return;
    if (actions.open) {
      if (actions.back()) return;
      actions.close();
    } else if (!back.hidden) return editOriginal();
    else home = true;
    saveView();
    activeField().focus();
  }
  function select(nextKind) {
    if (locked()) return;
    if (kind !== nextKind && nextKind !== 'anything' && hasDraft()) {
      remember(draft(), screenshot);
      setDraft({ text: '', captureKind: nextKind });
      renderHandoffs();
    }
    const switchingToFree = kind !== nextKind && nextKind === 'anything';
    if (switchingToFree && ui.stashReply?.value) {
      const combined = [input.value, ui.stashReply.value].filter(Boolean).join('\n');
      if (combined.length <= 2048) {
        setComposerValue(input, combined);
        ui.wordDraft = combined;
      } else {
        remember(draft(), screenshot);
        renderHandoffs();
      }
      delete ui.stashReply;
    }
    if (switchingToFree) ui.wordStep = context.value ? 'extra' : undefined;
    kind = nextKind;
    home = false;
    actions.close();
    saveView();
    activeField().focus();
  }
  for (const name of Object.keys(fields)) {
    get('stash-' + name).onclick = () => {
      if (name === 'photo' && !hasScreenshot()) fileInput.click();
      else select(name);
    };
  }
  addContext.onclick = () => {
    ui.wordStep = 'context';
    saveView();
    context.focus();
  };
  switcher.onclick = () => select('anything');
  goBack.onclick = previous;
  back.onclick = editOriginal;
  keep.onclick = () => kind === 'photo' ? sendPhoto('later') : confirmCapture({ captureIntent: 'keep' });
  attach.onclick = () => {
    if (!locked()) fileInput.click();
  };
  remove.onclick = () => {
    if (locked()) return;
    actions.close();
    setScreenshot();
    if (kind === 'photo' && !input.value) home = true;
    imageMessage('');
    saveView();
    activeField().focus();
  };
  fileInput.onchange = () => {
    const files = Array.from(fileInput.files);
    fileInput.value = '';
    if (files.length) addScreenshot(files);
  };
  form.onpaste = event => {
    const files = Array.from(event.clipboardData.files);
    if (!files.length) return;
    event.preventDefault();
    addScreenshot(files);
  };
  form.ondragover = event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    form.classList.add('capture-dragover');
  };
  form.ondragleave = event => {
    if (!form.contains(event.relatedTarget)) form.classList.remove('capture-dragover');
  };
  form.ondrop = event => {
    const files = Array.from(event.dataTransfer.files);
    form.classList.remove('capture-dragover');
    if (!files.length) return;
    event.preventDefault();
    addScreenshot(files);
  };
  async function addScreenshot(files) {
    if (locked()) return;
    if (files.length !== 1) {
      imageMessage('Attach one screenshot at a time.', true);
      return;
    }
    preparing = true;
    imageMessage('Preparing screenshot…');
    renderComposer();
    let focusNote = false;
    try {
      const blob = await prepareScreenshot(files[0]);
      focusNote = form.contains(document.activeElement) && document.activeElement !== context;
      preparing = false;
      if (home && !hasScreenshot()) select('photo');
      if (home || kind !== 'anything') {
        kind = 'photo';
        home = false;
      }
      actions.close();
      setScreenshot(undefined, blob);
      if (context.value) ui.wordStep = 'context';
      saveView();
      imageMessage('Screenshot attached.');
    } catch (err) {
      imageMessage(err.message || 'Could not prepare the screenshot.', true);
    } finally {
      preparing = false;
      renderComposer();
    }
    if (focusNote) input.focus();
  }
  form.oninput = event => {
    if (![input, context].includes(event.target)) return;
    actions.close();
    ui.wordDraft = input.value;
    ui.wordContext = context.value;
    saveView();
  };
  function showGuide(restore) {
    actions.show({ kind, text: input.value.trim(), attachmentId: ui.wordAttachmentId, focus: ui.stashFocus }, restore);
    renderComposer();
  }
  form.onsubmit = event => {
    event.preventDefault();
    if (!ready() || chosen) return;
    if (actions.open) return actions.confirmChoice();
    if (kind === 'photo') return sendPhoto('explore');
    if (!next.hidden) {
      ui.wordStep = 'context';
      saveView();
      context.focus();
      return;
    }
    if (guided()) {
      input.focus();
      showGuide();
    } else confirmCapture({});
  };
  function progress(path) {
    clearTimeout(waitTimer);
    delete form.dataset.waiting;
    delete nextSlot.dataset.ready;
    if (chosen) delete chosen.dataset.waiting;
    waitStatus.textContent = '';
    form.setAttribute('aria-busy', String(!!path));
    if (chosen) holdPreview?.(!!path);
    if (path) waitTimer = setTimeout(() => {
      form.dataset.waiting = path;
      offerNext();
      if (!chosen) return;
      chosen.dataset.waiting = '';
      waitStatus.textContent = kind === 'word' ? 'Saving word…'
        : kind === 'question' ? 'Waiting for the tutor…' : 'Saving…';
    }, 220);
  }
  // Only a sent action has a receipt ID and an uploaded image to take
  // with it. The waiting cue can start earlier, during upload.
  function offerNext() {
    if (form.dataset.waiting && ui.pending?.type === 'capture') nextSlot.dataset.ready = '';
  }
  more.onclick = () => {
    if (!nextSlot.hasAttribute('data-ready') || !keepStashing()) return;
    if (photoPath) photoProgress();
    else release();
    setDraft({ text: '', captureKind: kind });
    home = true;
    imageMessage('');
    receipt.replaceChildren();
    saveView();
    setBusy(false, false);
    activeField().focus();
  };
  function photoProgress(path) {
    photoPath = path;
    progress(path);
    imageStatus.classList.add('sr');
    imageStatus.textContent = path ? 'Saving photo…' : '';
    renderComposer();
  }
  function lock(intent) {
    chosen = actions.open ? actions.target(intent) : intent === 'keep' ? keep : send;
    chosen.ariaDisabled = 'true';
    renderComposer();
  }
  function showFailure(message, again) {
    if (imageStatus.dataset.error === 'true') imageMessage('');
    if (failure.firstElementChild.textContent !== message) failure.firstElementChild.textContent = message;
    retry.onclick = again;
    retry.toggleAttribute('data-turn-retry', again === retryPending);
    if (failure.hidden) {
      failure.hidden = false;
      if (form.contains(document.activeElement)) failure.scrollIntoView({ block: 'nearest' });
    }
  }
  function setBusy(busy, waiting, pendingError) {
    // Retain keyboard focus on the chosen control. Its handlers guard repeat presses.
    for (const button of [send, keep, get('stash-confirm'), get('stash-suggestion'), ...get('stash-actions').children])
      button.disabled = (waiting || !!chosen) && button !== chosen;
    const action = ui.pending;
    if (action?.type !== 'capture') return;
    if (busy) offerNext();
    else delete nextSlot.dataset.ready;
    if (action.photoPath) {
      if (!busy) clearTimeout(waitTimer);
      return;
    }
    if (busy) {
      if (document.activeElement === retry) (chosen || activeField()).focus({ preventScroll: true });
      failure.hidden = true;
      // Upload and save share one timer, including the time before the cue appears.
      if (chosen && form.ariaBusy !== 'true') progress('send');
    } else if (pendingError) {
      progress();
      showFailure(pendingError, retryPending);
    }
  }
  function release() {
    progress();
    chosen.removeAttribute('aria-disabled');
    chosen = undefined;
    delete ui.stashPendingId;
    delete ui.stashGuide;
    renderComposer();
  }
  function confirmed(action) {
    // A tab from before in-place saves can already contain an unrelated draft.
    if (!ui.stashPendingId || action.id !== ui.stashPendingId) return;
    const focused = form.contains(document.activeElement);
    release();
    setDraft({ text: '', captureKind: kind });
    imageMessage('');
    receipt.replaceChildren();
    if (focused) activeField().focus({ preventScroll: true });
  }
  async function sendPhoto(path) {
    if (!ready()) return;
    if (!canSubmit()) return imageMessage('Please try again when the current request finishes.');
    photoProgress(path);
    try {
      if (!ui.wordAttachmentId) {
        ui.wordAttachmentId = await uploadScreenshot(screenshot);
        persist();
      }
      if (!canSubmit()) throw new Error('Photo ready. Try again when the current request finishes.');
      const source = !context.hidden && context.value.trim();
      await submit({ type: 'capture', captureKind: 'photo', photoPath: path,
        attachmentId: ui.wordAttachmentId, text: input.value.trim(), ...(source && { context: source }),
        ...(ui.stashFocus && { focus: ui.stashFocus }) });
    } catch (err) {
      photoProgress();
      imageMessage(err.message || 'Could not save the photo. Try again.', true);
    }
  }
  async function confirmCapture(details) {
    if (!ready() || chosen) return;
    if (!canSubmit()) return imageMessage('Please try again when the current request finishes.');
    if (actions.open) ui.stashGuide = actions.freeze();
    lock(details.captureIntent);
    if (document.activeElement === document.body || document.activeElement === retry) chosen.focus({ preventScroll: true });
    failure.hidden = true;
    progress('send');
    if (screenshot && !ui.wordAttachmentId) {
      try {
        ui.wordAttachmentId = await uploadScreenshot(screenshot);
        persist();
        if (!canSubmit()) throw new Error('Screenshot ready. Send after the current request finishes.');
      } catch (err) {
        release();
        showFailure(err.message || 'Could not upload the screenshot.', () => confirmCapture(details));
        return;
      }
    }
    const source = !context.hidden && context.value.trim();
    const attachmentId = ui.wordAttachmentId;
    return submit({ type: 'capture', captureKind: kind, text: input.value.trim(), ...details,
      ...(source && { context: source }), ...(attachmentId && { attachmentId }),
      ...(ui.stashFocus && { focus: ui.stashFocus }) });
  }
  form.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) previous();
    } else if (event.key === 'Enter' && event.target.tagName === 'TEXTAREA'
        && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      if (!event.repeat) form.requestSubmit();
    }
  };
  function setScreenshot(id, blob, focus) {
    ui.stashFocus = focus;
    photo.set(focus);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = blob && URL.createObjectURL(blob);
    if (!blob || screenshot !== blob) {
      try { writeDraft(imageKey, ''); } catch { /* Storage may be unavailable. */ }
      if (blob && !id) {
        const reader = new FileReader();
        reader.onload = () => {
          if (screenshot !== blob) return;
          try { writeDraft(imageKey, reader.result.split(',')[1]); } catch { /* Keep the in-memory draft. */ }
        };
        reader.readAsDataURL(blob);
      }
    }
    screenshot = blob;
    if (id) ui.wordAttachmentId = id;
    else delete ui.wordAttachmentId;
    const url = previewUrl || attachmentUrl(id);
    showScreenshot(image, url);
  }
  function setDraft(item, blob) {
    actions.close();
    const { text, context: source = '', attachmentId, focus, captureKind = 'anything' } = item;
    kind = captureKind;
    home = false;
    setScreenshot(attachmentId, blob, focus);
    setComposerValue(input, text);
    setComposerValue(context, source);
    ui.wordDraft = text;
    ui.wordContext = source;
    ui.stashReply = item.reply;
    if (source) ui.wordStep = kind === 'anything' && !offersContext(text) ? 'extra' : 'context';
    else delete ui.wordStep;
    saveView();
    if (item.question || item.response) {
      showGuide({ intent: item.captureIntent, value: item.question || item.response });
    }
  }
  if (ui.wordAttachmentId) setScreenshot(ui.wordAttachmentId, undefined, ui.stashFocus);
  else if (ui.stashKind) {
    try {
      const data = readDraft(imageKey);
      if (data) {
        const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
        screenshot = new Blob([bytes], { type: 'image/jpeg' });
        setScreenshot(undefined, screenshot, ui.stashFocus);
        home = ui.stashHome;
      }
    } catch { /* A missing image must not prevent restoring the text. */ }
  }
  if (kind === 'photo' && !hasScreenshot()) {
    delete ui.stashFocus;
    home = !input.value;
  }
  if (ui.stashPendingId && ui.pending?.id === ui.stashPendingId) {
    if (ui.stashGuide) showGuide(ui.stashGuide);
    lock(ui.pending.captureIntent);
  } else renderComposer();
  function kept(action, atHome, photoSession) {
    if (action.photoPath) {
      const explore = atHome && action.photoPath === 'explore' && !home && !form.hidden;
      // Transfer the decoded preview to the session. Its owner revokes the
      // object URL on Done, so saving never waits on a second image request.
      let preview;
      if (explore && previewUrl) {
        preview = { image: image.cloneNode(), url: previewUrl };
        preview.image.removeAttribute('id');
        previewUrl = undefined;
      }
      setDraft({ text: '', captureKind: 'photo' });
      home = true;
      photoProgress();
      saveView();
      receipt.replaceChildren();
      if (explore) {
        onExplore(photoSession, preview);
        return;
      }
      if (atHome) get('stash-photo').focus({ preventScroll: true });
    }
    const link = document.createElement('a');
    link.href = savedPieceHref(action.id);
    link.textContent = action.photoPath === 'later' ? 'Saved for later in History ↗' : 'Saved ↗';
    receipt.replaceChildren(link);
  }

  // A late URL handoff or rejected submission can arrive after the learner
  // has moved on. Keep it reachable at home without replacing their new draft.
  if (ui.captureHandoffs) {
    ui.captureHandoffs = ui.captureHandoffs.filter(item => item.text || item.context || item.attachmentId);
  }
  function renderHandoffs() {
    if (!ui.captureHandoffs?.length) {
      handoffs?.remove();
      return;
    }
    handoffs ??= document.createElement('div');
    handoffs.className = 'capture-handoffs';
    handoffs.inert = !!chosen;
    if (!handoffs.isConnected) form.before(handoffs);
    handoffs.replaceChildren();
    for (const item of ui.captureHandoffs) {
      const row = document.createElement('div');
      row.className = 'capture-handoff';
      const label = document.createElement('span');
      label.textContent = item.text || 'Screenshot';
      const open = document.createElement('button');
      open.type = 'button';
      const reading = item.type === 'reading';
      open.textContent = reading ? 'Import reading' : 'Use draft';
      open.setAttribute('aria-label', open.textContent + ' · ' + label.textContent);
      open.onclick = () => {
        if (locked()) return;
        ui.captureHandoffs = ui.captureHandoffs.filter(other => other !== item);
        if (reading) openReading(item.text);
        else {
          if (input.value || context.value || hasScreenshot()) {
            remember(draft(), screenshot);
          }
          setDraft(item, handoffImages.get(item));
          imageMessage(hasScreenshot() ? 'Screenshot attached.' : '');
          activeField().focus();
        }
        persist();
        renderHandoffs();
      };
      row.append(label, open);
      handoffs.append(row);
    }
  }
  function remember(item, blob) {
    ui.captureHandoffs ??= [];
    if (ui.captureHandoffs.some(other => other.type === item.type && other.captureKind === item.captureKind && JSON.stringify(other.focus) === JSON.stringify(item.focus)
      && JSON.stringify(other.reply) === JSON.stringify(item.reply) && other.text === item.text
      && other.context === item.context && other.attachmentId === item.attachmentId && handoffImages.get(other) === blob)) return;
    if (blob) handoffImages.set(item, blob);
    // A local image has no durable handle until upload. Persist its note only.
    ui.captureHandoffs.push(item);
  }
  function offerReading(action) {
    remember({ type: 'reading', text: action.text });
    persist();
    renderHandoffs();
  }
  function discardMissingUpload() {
    delete ui.wordAttachmentId;
    if (!screenshot) setScreenshot();
  }
  function restore(action, status) {
    if (ui.stashPendingId && action.id === ui.stashPendingId) {
      if (status === 404) discardMissingUpload();
      release();
      return;
    }
    if (action.photoPath && photoPath) {
      if (status === 404) discardMissingUpload();
      photoProgress();
      return;
    }
    if (!hasDraft() && !preparing) {
      const focused = form.contains(document.activeElement);
      setDraft(action);
      if (focused && !actions.open) activeField().focus();
    } else {
      remember({ ...action, type: 'draft' });
      persist();
      renderHandoffs();
    }
  }
  renderHandoffs();
  function schedule() {
    clearTimeout(pollTimer);
    if (polling) return;
    if (hasPendingProgress) pollTimer = setTimeout(poll, error.hidden ? 1250 : 5000);
    else if (pendingWord && dictionaryPoll < dictionaryDelays.length)
      pollTimer = setTimeout(poll, dictionaryDelays[dictionaryPoll]);
  }
  async function poll() {
    polling = true;
    try {
      if (canSubmit()) {
        if (!hasPendingProgress) dictionaryPoll++;
        await refresh();
        error.hidden = true;
      }
    } catch {
      if (!hasPendingProgress) return;
      error.textContent = 'Could not refresh journal progress. Trying again…';
      error.hidden = false;
    } finally {
      polling = false;
      schedule();
    }
  }
  function watch(pending, dictionaryWord) {
    if (dictionaryWord !== pendingWord) dictionaryPoll = 0;
    pendingWord = dictionaryWord;
    hasPendingProgress = pending;
    if (!hasPendingProgress) error.hidden = true;
    schedule();
  }
  return { activeField, setBusy, confirmed, kept, hasAttachment: () => hasScreenshot() || preparing, offerReading, restore, watch };
}
