import { attachmentUrl, showScreenshot } from './images.js';
import { createPhotoSession } from './photo-session.js';

// A conversation lives on its saved photo. Leaving it releases only the view.
// Polling and action receipts both supply new turns through the normal Home state.
export function createPhotoExploration({ get, submit, current, canSubmit, onOpen }) {
  const panel = get('photo-session');
  const done = get('photo-done');
  const back = get('photo-back');
  const form = get('word-form');
  const status = get('photo-progress');
  const receipt = get('stash-receipt');
  let active;
  let busy = false;

  function close() {
    const { view, returnTo, url, heading } = active;
    active = undefined;
    view.destroy();
    if (url) URL.revokeObjectURL(url);
    form.hidden = receipt.hidden = false;
    get('word-heading').textContent = heading;
    status.hidden = true;
    status.replaceChildren();
    const target = typeof returnTo === 'function' ? returnTo() : returnTo;
    const control = target?.isConnected ? target : get('word-heading');
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: 'nearest' });
  }

  function open(id, returnTo, preview) {
    const item = current().saved.find(s => s.id === id);
    if (!item?.photo || active) return;
    onOpen();
    const image = preview?.image || document.createElement('img');
    image.alt = 'Saved photo';
    if (!preview) showScreenshot(image, attachmentUrl(item.attachmentId));
    const view = createPhotoSession({
      panel, done, back, onClose: close,
      onSend(text, focus) {
        if (!canSubmit()) return;
        const after = active.photo.turns.at(-1).id;
        submit({ type: 'photoReply', photoId: id, after, text, focus });
      },
      onLearn(turnId, linked) {
        if (canSubmit()) submit({ type: 'photoLink', photoId: id, turnId, linked });
      },
    });
    const heading = get('word-heading');
    active = { id, view, returnTo, url: preview?.url, heading: heading.textContent };
    heading.textContent = 'Stash anything';
    form.hidden = receipt.hidden = true;
    refresh(image);
    done.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'nearest' });
    if (item.photo.revisit && canSubmit()) submit({ type: 'photoSeen', photoId: id });
  }

  function setBusy(value) {
    busy = value;
    if (active) active.view.setBusy(busy || !!active.photo.pending || !!active.photo.failed);
  }

  function refresh(image) {
    if (!active) return;
    const item = current().saved.find(s => s.id === active.id);
    if (!item?.photo) return close();
    const { photo, attachmentId, id } = item;
    const first = photo.turns[0] || photo.pending || photo.failed;
    active.photo = photo;
    active.view.render({ id, attachmentId, note: first?.text, turns: photo.turns, waiting: photo.pending || photo.failed }, image);
    setBusy(busy);
    status.hidden = !photo.failed && !photo.pending;
    if (photo.failed) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.dataset.mutation = '';
      retry.className = 'photo-link';
      retry.textContent = 'Try again';
      retry.onclick = () => submit({ type: 'retryPhoto', photoId: id, requestId: photo.failed.id });
      status.replaceChildren('Photo saved. The tutor couldn’t reply. ', retry);
    } else if (photo.pending) {
      const label = document.createElement('span');
      label.className = 'sr';
      label.textContent = 'Photo saved. Waiting for the tutor.';
      status.replaceChildren('…', label);
    } else status.replaceChildren();
  }

  return { open, refresh, setBusy };
}
