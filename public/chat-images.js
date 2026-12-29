import { showScreenshot, showWhenVisible, attachmentUrl, prepareScreenshot } from './images.js';
import { withIcon } from './icons.js';

export function thumbnail(id) {
  const url = attachmentUrl(id);
  if (!url) return;
  const open = document.createElement('a');
  open.className = 'message-attachment';
  open.target = '_blank';
  open.rel = 'noopener';
  open.ariaLabel = 'Open screenshot in a new tab';
  const image = document.createElement('img');
  showWhenVisible(image, url, open);
  image.alt = 'Screenshot';
  open.append(image);
  return open;
}

// Talk and the quick window are two views of one draft. Keep local files in
// memory until Send. Only an uploaded ID can enter tab storage or a retry.
export function createChatImages({ ui, persist, uploadScreenshot }) {
  const drafts = new Map();
  const views = new Set();
  const refresh = () => views.forEach(render => render());
  const attached = id => drafts.has(id) || !!ui.draftImages?.[id];
  function clear(id) {
    const draft = drafts.get(id);
    if (draft?.url) URL.revokeObjectURL(draft.url);
    drafts.delete(id);
    if (ui.draftImages) delete ui.draftImages[id];
    refresh();
  }
  function restore(id, attachmentId) {
    if (!attachmentId) return;
    ui.draftImages ??= {};
    ui.draftImages[id] = attachmentId;
    refresh();
  }
  function threadIds() {
    return [...drafts.keys(), ...Object.keys(ui.draftImages || {})].filter(id => id !== 'tutor');
  }
  function resume(from, to) {
    const draft = drafts.get(from);
    if (draft) {
      drafts.delete(from);
      drafts.set(to, draft);
      draft.id = to;
      if (draft.uploading) {
        draft.uploading = false;
        draft.status = '';
      }
    }
    restore(to, ui.draftImages?.[from]);
    clear(from);
  }
  function pending(id) {
    return (id === 'tutor' && ui.tutorRetry?.attachmentId)
      || (ui.pending?.attachmentId && (ui.pending.type === 'tutor' ? 'tutor' : ui.pending.threadId) === id)
      || ui.quickPending?.[id]?.some(action => action.attachmentId);
  }
  function bind(field, key, { onAttach, onUpload } = {}) {
    const form = field.form;
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.hidden = true;
    const add = withIcon(document.createElement('button'), 'image');
    add.type = 'button';
    add.className = 'add-image';
    add.title = add.ariaLabel = 'Add image';
    const row = document.createElement('div');
    row.className = 'draft-image';
    const image = document.createElement('img');
    image.alt = 'Attached image';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.title = remove.ariaLabel = 'Remove image';
    remove.textContent = '×';
    const status = document.createElement('span');
    status.setAttribute('aria-live', 'polite');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Retry';
    retry.onclick = () => form.requestSubmit();
    row.append(image, remove, status, retry);
    form.prepend(row, picker);
    field.before(add);

    function render() {
      const id = key();
      const draft = drafts.get(id);
      const url = draft?.url || attachmentUrl(ui.draftImages?.[id]);
      field.required = !attached(id);
      onUpload?.(Boolean(draft?.uploading));
      add.hidden = attached(id);
      add.disabled = !id || Boolean(pending(id));
      image.hidden = !url;
      showScreenshot(image, url);
      remove.hidden = !attached(id);
      retry.hidden = !draft?.failed;
      const message = draft?.status || (url ? 'Image attached.' : '');
      if (status.textContent !== message) status.textContent = message;
      status.className = !draft?.status ? 'sr' : '';
      row.hidden = !message;
    }
    async function attach(id, files) {
      if (!id || !files.length || pending(id)) return;
      if (attached(id) || files.length !== 1) {
        status.className = '';
        status.textContent = 'Attach one image at a time.';
        row.hidden = false;
        return;
      }
      const draft = { id, status: 'Preparing image…' };
      drafts.set(id, draft);
      onAttach?.();
      refresh();
      try {
        const blob = await prepareScreenshot(files[0]);
        if (drafts.get(draft.id) !== draft) return;
        draft.blob = blob;
        draft.url = URL.createObjectURL(blob);
        draft.status = '';
        refresh();
      } catch (error) {
        if (drafts.get(draft.id) !== draft) return;
        clear(draft.id);
        if (key() === draft.id) {
          status.className = '';
          status.textContent = error.message;
          row.hidden = false;
        }
      }
    }
    add.onclick = () => {
      const id = key();
      picker.onchange = () => {
        attach(id, picker.files);
        picker.value = '';
        field.focus({ preventScroll: true });
      };
      picker.click();
    };
    field.addEventListener('paste', event => {
      const files = event.clipboardData?.files;
      if (!files?.length) return;
      event.preventDefault();
      attach(key(), files);
    });
    remove.onclick = () => {
      clear(key());
      persist();
      field.focus({ preventScroll: true });
    };
    views.add(render);
    render();
    return () => views.delete(render);
  }

  async function send(id, message, commit) {
    const draft = drafts.get(id);
    if (draft) {
      if (!draft.blob || draft.uploading) return;
      draft.uploading = true;
      draft.failed = false;
      draft.status = 'Uploading image…';
      refresh();
      let attachmentId;
      try {
        attachmentId = await uploadScreenshot(draft.blob);
      } catch {
        if (drafts.get(id) !== draft) return;
        draft.uploading = false;
        draft.failed = true;
        draft.status = 'Upload failed.';
        refresh();
        return;
      }
      if (drafts.get(id) !== draft) return; // removed or closed during upload
      clear(id);
      restore(id, attachmentId);
      persist();
    }
    const attachmentId = ui.draftImages?.[id];
    if (message || attachmentId) commit(attachmentId);
  }
  return { bind, refresh, attached, send, clear, restore, threadIds, resume };
}
