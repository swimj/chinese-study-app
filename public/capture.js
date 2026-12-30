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

export function createCapture({ onExplore, get, submit, canSubmit, ui, persist, refresh, openReading, uploadScreenshot, guide, savedPieceHref }) {
  const form = get('word-form');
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
  let screenshot;
  let previewUrl;
  let preparing = false;
  let uploading = false;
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
  function ready() {
    if (home || preparing || uploading || photoPath) return false;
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
    const busy = preparing || uploading || !!photoPath;
    const picture = kind === 'photo' && attached;
    const free = kind === 'anything';
    const takingNote = free && !attached && ui.wordStep === 'context';
    const extra = !takingNote && (ui.wordStep === 'context' || ui.wordStep === 'extra' || (attached && context.value));
    const needsContext = free && !attached && !extra && !takingNote && offersContext(input.value);
    choices.hidden = !home;
    nav.hidden = home || picture;
    // Use the same header slot for Back while composing and Done after saving.
    if (!home && picture) {
      if (goBack.parentElement === nav) heading.after(goBack);
      if (attach.parentElement !== preview) preview.insertBefore(attach, remove);
    } else {
      if (goBack.parentElement !== nav) nav.prepend(goBack);
      if (attach.parentElement === preview) keep.before(attach);
    }
    goBack.disabled = switcher.disabled = busy;
    switcher.hidden = free;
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
    input.readOnly = context.readOnly = uploading || !!photoPath;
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
    if (preparing || uploading || photoPath || home) return;
    if (actions.open) {
      if (actions.back()) return;
      actions.close();
    } else if (!back.hidden) return editOriginal();
    else home = true;
    saveView();
    activeField().focus();
  }
  function select(nextKind) {
    if (preparing || uploading || photoPath) return;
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
    if (!preparing && !uploading && !photoPath) fileInput.click();
  };
  remove.onclick = () => {
    if (preparing || uploading || photoPath) return;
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
    if (preparing || uploading || photoPath) return;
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
      focusNote = form.contains(form.ownerDocument.activeElement) && form.ownerDocument.activeElement !== context;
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
    if (!ready()) return;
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
  function photoProgress(path) {
    photoPath = path;
    clearTimeout(waitTimer);
    delete form.dataset.waiting;
    form.setAttribute('aria-busy', String(!!path));
    if (path) waitTimer = setTimeout(() => { form.dataset.waiting = path; }, 220);
    imageStatus.classList.add('sr');
    imageStatus.textContent = path ? 'Saving photo…' : '';
    renderComposer();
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
      const saved = await submit({ type: 'capture', captureKind: 'photo', photoPath: path,
        attachmentId: ui.wordAttachmentId, text: input.value.trim(), ...(source && { context: source }),
        ...(ui.stashFocus && { focus: ui.stashFocus }) });
      // An unconfirmed submission owns the existing Retry control and this draft.
      if (!saved && !ui.pending && photoPath) photoProgress();
    } catch (err) {
      photoProgress();
      imageMessage(err.message || 'Could not save the photo. Try again.', true);
    }
  }
  function confirmCapture(details) {
    if (!ready()) return;
    if (!canSubmit()) {
      imageMessage('Please try again when the current request finishes.');
      return;
    }
    if (screenshot && !ui.wordAttachmentId) uploadDraft(() => sendCapture(details));
    else sendCapture(details);
  }
  function sendCapture(details) {
    const focused = form.contains(form.ownerDocument.activeElement);
    const text = input.value.trim();
    const source = context.hidden ? '' : context.value.trim();
    const attachmentId = ui.wordAttachmentId;
    const action = { type: 'capture', captureKind: kind, text, ...details,
      ...(source && { context: source }), ...(attachmentId && { attachmentId }),
      ...(ui.stashFocus && { focus: ui.stashFocus }) };
    setDraft({ text: '', captureKind: kind });
    if (kind === 'photo') home = true;
    saveView();
    imageMessage('');
    receipt.replaceChildren();
    if (focused) activeField().focus();
    submit(action);
  }
  async function uploadDraft(done) {
    uploading = true;
    imageMessage('Uploading screenshot…');
    renderComposer();
    try {
      ui.wordAttachmentId = await uploadScreenshot(screenshot);
      persist();
      imageMessage('Screenshot attached.');
    } catch (err) {
      imageMessage(err.message || 'Could not upload the screenshot. Try sending again.', true);
      return;
    } finally {
      uploading = false;
      renderComposer();
    }
    if (canSubmit()) done();
    else imageMessage('Screenshot ready. Send after the current request finishes.');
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
  if (kind === 'photo' && !hasScreenshot()) {
    delete ui.stashFocus;
    home = !input.value;
  }
  renderComposer();
  function kept(action, atHome) {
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
        onExplore(action.id, preview);
        return;
      }
      if (atHome) get('stash-photo').focus({ preventScroll: true });
    }
    const link = receipt.ownerDocument.createElement('a');
    link.href = savedPieceHref(action.id);
    link.textContent = action.photoPath === 'later' ? 'Saved for later in History ↗' : 'Saved ↗';
    receipt.replaceChildren(link);
  }

  // A late URL handoff or rejected submission can arrive after the learner
  // has moved on. Keep it reachable at home without replacing their new draft.
  let handoffs;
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
        if (preparing || uploading || photoPath) return;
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
  function restore(action, status) {
    if (action.photoPath && photoPath) {
      if (status === 404) {
        delete ui.wordAttachmentId;
        if (!screenshot) setScreenshot();
        persist();
      }
      photoProgress();
      return;
    }
    if (!hasDraft() && !preparing) {
      const focused = form.contains(form.ownerDocument.activeElement);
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
  function watch(words, saved = [], mode) {
    const pending = mode === 'live' && saved.findLast(item => item.dictionary?.pending)?.id;
    if (pending !== pendingWord) dictionaryPoll = 0;
    pendingWord = pending;
    hasPendingProgress = words.some(item => item.status === 'pending') || saved.some(item => item.triage?.status === 'pending' || item.photo?.pending);
    if (!hasPendingProgress) error.hidden = true;
    schedule();
  }
  return { activeField, kept, hasAttachment: () => hasScreenshot() || preparing, offerReading, restore, watch };
}
