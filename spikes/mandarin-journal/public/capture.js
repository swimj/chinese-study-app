import { setComposerValue } from './composers.js';

const maxSourceBytes = 20 * 1024 * 1024;
const maxScreenshotBytes = 1024 * 1024;
const maxScreenshotSide = 1600;

export function attachmentUrl(id) {
  if (typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)) return '/api/attachments/' + id;
}

async function prepareScreenshot(file) {
  if (file.type && !file.type.startsWith('image/')) throw new Error('Choose an image for the screenshot.');
  if (file.size > maxSourceBytes) throw new Error('Choose an image under 20 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error('Could not open this image. Try a PNG or JPEG screenshot.');
    }
    const scale = Math.min(1, maxScreenshotSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not prepare the screenshot.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.8, 0.68, 0.55]) {
      const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (jpeg?.type === 'image/jpeg' && jpeg.size < maxScreenshotBytes) return jpeg;
    }
    throw new Error('Could not fit this screenshot under 1 MB. Try cropping it first.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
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

export function createCapture({ get, submit, canSubmit, ui, persist, refresh, openReading, uploadScreenshot }) {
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
  let pollTimer;
  let polling = false;
  let hasPendingProgress = false;

  setComposerValue(input, ui.wordDraft || '');
  setComposerValue(context, ui.wordContext || '');
  function hasScreenshot() {
    return Boolean(screenshot || ui.wordAttachmentId);
  }
  function imageMessage(message, failed = false) {
    imageStatus.textContent = message;
    imageStatus.dataset.error = String(failed);
  }
  function renderComposer() {
    const attached = hasScreenshot();
    const imageBusy = preparing || uploading;
    const eligible = !attached && offersContext(input.value);
    const takingNote = eligible && ui.wordStep === 'context';
    const retainingContext = attached && ui.wordStep === 'context';
    input.hidden = takingNote;
    context.hidden = !takingNote && !retainingContext;
    contextLabel.hidden = !retainingContext;
    context.setAttribute('aria-labelledby', retainingContext ? 'capture-context-label' : 'word-heading');
    if (retainingContext) context.removeAttribute('aria-describedby');
    else context.setAttribute('aria-describedby', 'word-back');
    back.hidden = !takingNote;
    const needsContextStep = eligible && !takingNote;
    next.hidden = !needsContextStep;
    send.hidden = needsContextStep;
    input.required = !attached;
    input.readOnly = context.readOnly = uploading;
    input.ariaLabel = attached ? 'Note or question about the screenshot' : 'A word, a link, or a sentence';
    input.placeholder = attached ? 'Note or question (optional)' : 'A word, a link, a sentence…';
    attach.ariaLabel = attach.title = attached ? 'Replace screenshot' : 'Attach screenshot';
    attach.ariaDisabled = remove.ariaDisabled = send.ariaDisabled = String(imageBusy);
    fileInput.disabled = imageBusy;
    preview.hidden = !attached;
    heading.textContent = takingNote ? 'Any context you want to add?' : 'Jot something down';
    if (takingNote) {
      back.textContent = '← ' + input.value.trim();
      back.ariaLabel = 'Edit original text · ' + input.value.trim();
    }
    sendLabel.textContent = !attached && isReadingLink(input.value) ? 'Import reading' : 'Send';
  }
  function activeField() {
    return context.hidden || hasScreenshot() ? input : context;
  }
  function editOriginal() {
    delete ui.wordStep;
    persist();
    renderComposer();
    input.focus();
  }
  back.onclick = editOriginal;
  attach.onclick = () => {
    if (!preparing && !uploading) fileInput.click();
  };
  remove.onclick = () => {
    if (preparing || uploading) return;
    setScreenshot();
    imageMessage('');
    persist();
    renderComposer();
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
    if (preparing || uploading) return;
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
      focusNote = form.matches(':focus-within') && document.activeElement !== context;
      setScreenshot(undefined, blob);
      if (context.value) ui.wordStep = 'context';
      persist();
      imageMessage('Screenshot attached.');
    } catch (err) {
      imageMessage(err.message || 'Could not prepare the screenshot.', true);
    } finally {
      preparing = false;
      renderComposer();
    }
    if (focusNote) input.focus();
  }
  form.oninput = () => {
    ui.wordDraft = input.value;
    ui.wordContext = context.value;
    persist();
    renderComposer();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (preparing || uploading) return;
    const text = input.value.trim();
    const attached = hasScreenshot();
    if (!attached && !text) return;
    if (!attached && context.hidden && offersContext(text)) {
      ui.wordStep = 'context';
      persist();
      renderComposer();
      context.focus();
      return;
    }
    if (!canSubmit()) return;
    if (attached && !ui.wordAttachmentId) uploadDraft();
    else sendCapture();
  };
  function sendCapture(focus = true) {
    const text = input.value.trim();
    const source = context.hidden ? '' : context.value.trim();
    const attachmentId = ui.wordAttachmentId;
    // The pending action owns this submission. A new draft stays independent.
    setDraft('', '');
    imageMessage('');
    if (focus) input.focus();
    submit({ type: 'capture', text, ...(source && { context: source }), ...(attachmentId && { attachmentId }) });
  }
  async function uploadDraft() {
    uploading = true;
    imageMessage('Uploading screenshot…');
    renderComposer();
    try {
      ui.wordAttachmentId = await uploadScreenshot(screenshot);
      persist();
    } catch (err) {
      imageMessage(err.message || 'Could not upload the screenshot. Try sending again.', true);
      return;
    } finally {
      uploading = false;
      renderComposer();
    }
    if (canSubmit()) sendCapture(form.matches(':focus-within'));
    else imageMessage('Screenshot ready. Send after the current request finishes.');
  }
  form.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (event.repeat) return;
      if (!hasScreenshot() && !context.hidden) editOriginal();
      else heading.focus();
    } else if (event.key === 'Enter' && (event.target === input || event.target === context)
        && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      if (!event.repeat) form.requestSubmit();
    }
  };
  function setScreenshot(id, blob) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = blob && URL.createObjectURL(blob);
    screenshot = blob;
    if (id) ui.wordAttachmentId = id;
    else delete ui.wordAttachmentId;
    const url = previewUrl || attachmentUrl(id);
    if (url) image.src = url;
    else image.removeAttribute('src');
  }
  function setDraft(text, source, id, blob) {
    setScreenshot(id, blob);
    setComposerValue(input, text);
    setComposerValue(context, source);
    ui.wordDraft = text;
    ui.wordContext = source;
    if (source && (hasScreenshot() || offersContext(text))) ui.wordStep = 'context';
    else delete ui.wordStep;
    persist();
    renderComposer();
  }
  if (ui.wordAttachmentId) setScreenshot(ui.wordAttachmentId);
  renderComposer();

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
        if (preparing || uploading) return;
        ui.captureHandoffs = ui.captureHandoffs.filter(other => other !== item);
        if (reading) openReading(item.text);
        else {
          if (input.value || context.value || hasScreenshot()) {
            remember({ type: 'draft', text: input.value, context: context.value, attachmentId: ui.wordAttachmentId }, screenshot);
          }
          setDraft(item.text, item.context || '', item.attachmentId, handoffImages.get(item));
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
    if (ui.captureHandoffs.some(other => other.type === item.type && other.text === item.text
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
  function restore(action) {
    const source = action.context || '';
    if (!input.value && !context.value && !hasScreenshot() && !preparing) {
      const focused = form.matches(':focus-within');
      setDraft(action.text, source, action.attachmentId);
      if (focused) activeField().focus();
    } else if (action.text !== input.value || source !== context.value || action.attachmentId !== ui.wordAttachmentId) {
      remember({ type: 'draft', text: action.text, context: source, attachmentId: action.attachmentId });
      persist();
      renderHandoffs();
    }
  }
  renderHandoffs();
  function schedule() {
    clearTimeout(pollTimer);
    if (hasPendingProgress && !polling) pollTimer = setTimeout(poll, error.hidden ? 1250 : 5000);
  }
  async function poll() {
    polling = true;
    try {
      if (canSubmit()) {
        await refresh();
        error.hidden = true;
      }
    } catch {
      error.textContent = 'Could not refresh journal progress. Trying again…';
      error.hidden = false;
    } finally {
      polling = false;
      schedule();
    }
  }
  function watch(words, saved = []) {
    hasPendingProgress = words.some(item => item.status === 'pending') || saved.some(item => item.triage?.status === 'pending');
    if (!hasPendingProgress) error.hidden = true;
    schedule();
  }
  return { activeField, hasAttachment: () => hasScreenshot() || preparing, offerReading, restore, watch };
}
