import { sendOnEnter, setComposerValue, watchComposer } from './composers.js';
import { withIcon } from './icons.js';
import { attachmentUrl, showScreenshot } from './images.js';
import { createPhotoFocus } from './photo-focus.js';

function moveImage(from, to) {
  if (!from.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const end = to.getBoundingClientRect();
  if (!end.width) return;
  const offset = `translate(${from.left - end.left}px,${from.top - end.top}px) scale(${from.width / end.width})`;
  to.animate([{ transform: offset }, { transform: 'none' }], { duration: 210, easing: 'cubic-bezier(.2,.75,.2,1)' });
}

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

function button(text, cls, action) {
  const el = node('button', text, cls);
  el.type = 'button';
  el.onclick = action;
  return el;
}

function wordDetails(turn, answer, onLearn) {
  const { form, pinyin, meaning, example, translation } = turn.word;
  const at = turn.reply.indexOf(form);
  const term = button(form, 'photo-term', () => expand(details.hidden));
  term.lang = 'zh';
  answer.append(turn.reply.slice(0, at), term, turn.reply.slice(at + form.length));

  const details = node('div', '', 'photo-meaning');
  const title = node('p');
  const chinese = node('strong', form);
  chinese.lang = 'zh';
  title.append(chinese, pinyin + ' · ' + meaning);
  const sentence = node('p', example);
  sentence.lang = 'zh';
  let linked;
  const saved = node('span', 'Saved with ' + form + ' · ');
  const toggle = button('', 'photo-link', () => {
    if (toggle.ariaDisabled !== 'true') onLearn(turn.id, !linked);
  });
  const action = node('div');
  action.append(saved, toggle);
  details.append(title, sentence, node('p', translation), action);
  answer.after(details);
  function expand(open) {
    term.ariaExpanded = String(open);
    details.hidden = !open;
  }
  expand(Boolean(turn.linked));
  return (current, busy) => {
    if (linked !== Boolean(current.linked)) {
      linked = Boolean(current.linked);
      saved.hidden = !linked;
      toggle.textContent = linked ? 'Unlink' : 'Learn ' + form + ' with this photo';
    }
    // Keep focus on the same control while its label changes after saving.
    toggle.ariaDisabled = String(busy);
  };
}

// A session owns one saved image. The note and each committed turn stay in
// place across refreshes, including while a follow-up or word save is pending.
export function createPhotoSession({ panel, done, back, onSend, onLearn, onClose }) {
  panel.classList.add('photo-session');
  panel.innerHTML = `
    <div class="photo-conversation">
      <button class="photo-pencil" type="button" aria-label="Mark a detail in the photo" title="Mark a detail in the photo"></button>
      <div class="photo-thread">
        <div role="log" aria-label="Photo conversation"></div>
        <button type="button" class="photo-suggestion" hidden></button>
        <form class="photo-follow" hidden>
          <div class="photo-attachment" hidden>
            <button type="button" class="photo-preview" aria-label="Edit circled detail" title="Edit circled detail"></button>
            <button type="button" class="photo-remove" aria-label="Remove marked photo" title="Remove marked photo">×</button>
          </div>
          <textarea rows="1" maxlength="2000" aria-label="Follow up" placeholder="Follow up…"></textarea>
          <button type="submit" aria-label="Send follow-up" disabled>
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V4m-7 7 7-7 7 7"/></svg>
          </button>
        </form>
      </div>
    </div>
    <div class="photo-editor" hidden></div>`;
  const chat = panel.querySelector('.photo-conversation');
  const pencil = withIcon(chat.querySelector('.photo-pencil'), 'practice');
  const log = chat.querySelector('[role=log]');
  const suggestion = chat.querySelector('.photo-suggestion');
  const editor = panel.querySelector('.photo-editor');
  const follow = chat.querySelector('form');
  const attachment = follow.querySelector('.photo-attachment');
  const preview = follow.querySelector('.photo-preview');
  const remove = follow.querySelector('.photo-remove');
  const send = follow.querySelector('[type=submit]');
  const reply = follow.querySelector('textarea');
  watchComposer(reply);
  reply.onkeydown = sendOnEnter;
  reply.oninput = syncSend;
  done.textContent = 'Done';
  done.classList.add('photo-link');
  done.onclick = onClose;
  back.classList.add('photo-back');
  back.ariaLabel = back.title = 'Back to conversation';
  back.innerHTML = '<svg class="icon" viewBox="0 0 32 24" aria-hidden="true"><path d="M7 6l-5 6 5 6M2 12h10M12 4h18v13H20l-6 4v-4h-2M17 9h8m-8 4h5"/></svg>';
  back.hidden = true;

  let original;
  let attachmentId;
  let selection;
  let submitted;
  let busy = false;
  let turns = [];
  const updateWord = new Map();

  function copy() {
    const image = node('img');
    image.alt = original.alt;
    // Hosted URLs may still be awaiting the authenticated fetch on reopen.
    if (original.src) image.src = original.src;
    else showScreenshot(image, attachmentUrl(attachmentId));
    return image;
  }
  function showMark(target, focus) {
    target.replaceChildren(copy());
    createPhotoFocus(target).set(focus);
  }
  function syncSend() {
    send.disabled = busy || (!selection && !reply.value.trim());
    suggestion.hidden = !!selection || !suggestion.textContent;
  }
  function attach(value) {
    selection = value;
    attachment.hidden = !value;
    if (value) showMark(preview, value);
    else preview.replaceChildren();
    syncSend();
  }
  function edit(opener) {
    const start = opener.getBoundingClientRect();
    editor.replaceChildren(copy());
    const mark = createPhotoFocus(editor, undefined, { onAttach: finish });
    mark.set(selection);
    const frame = editor.querySelector('.photo-frame');
    const point = editor.querySelector('.photo-point');
    // Measure pointer positions against the fully expanded image.
    point.addEventListener('pointerdown', () => frame.getAnimations().forEach(animation => animation.finish()), { capture: true });
    function finish(value) {
      const source = frame.getBoundingClientRect();
      if (value) attach(value);
      back.hidden = editor.hidden = true;
      back.onclick = null;
      editor.replaceChildren();
      done.hidden = chat.hidden = false;
      const target = value ? preview : opener;
      target.focus({ preventScroll: true });
      (value ? follow : target).scrollIntoView({ block: 'nearest', behavior: 'instant' });
      moveImage(source, target.querySelector('.photo-frame') || target);
    }
    back.onclick = () => finish();
    done.hidden = chat.hidden = true;
    back.hidden = editor.hidden = false;
    point.focus({ preventScroll: true });
    editor.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    moveImage(start, frame);
  }
  pencil.onclick = () => edit(pencil);
  preview.onclick = () => edit(preview);
  remove.onclick = () => {
    attach();
    reply.focus({ preventScroll: true });
  };
  panel.onkeydown = done.onkeydown = back.onkeydown = event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.stopPropagation();
    if (editor.hidden) onClose();
    else back.click();
  };

  follow.onsubmit = event => {
    event.preventDefault();
    if (send.disabled) return;
    submitted = { text: reply.value.trim(), focus: selection };
    onSend(submitted.text, selection);
  };
  suggestion.onclick = () => {
    submitted = undefined;
    onSend(suggestion.textContent);
  };

  function appendTurn(turn, first) {
    if (!first) {
      const outgoing = node('div', '', 'photo-outgoing');
      if (turn.focus) {
        const view = button('', 'photo-marked', () => { view.ariaExpanded = String(view.ariaExpanded !== 'true'); });
        view.ariaExpanded = 'false';
        view.ariaLabel = 'View marked photo';
        showMark(view, turn.focus);
        outgoing.append(view);
      }
      if (turn.text) outgoing.append(node('p', turn.text, 'photo-note'));
      log.append(outgoing);
    }
    const answer = node('p');
    const seal = node('span', '师', 'tutor-seal');
    seal.ariaHidden = 'true';
    answer.append(seal, ' ');
    log.append(answer);
    if (turn.word && turn.reply.includes(turn.word.form))
      updateWord.set(turn.id, wordDetails(turn, answer, onLearn));
    else answer.append(turn.reply);
  }
  function setBusy(value) {
    busy = value;
    reply.readOnly = busy;
    suggestion.disabled = remove.disabled = preview.disabled = busy;
    pencil.disabled = busy || !turns.length;
    for (const turn of turns) updateWord.get(turn.id)?.(turn, busy);
    syncSend();
  }
  function render(photo, image) {
    if (!original) {
      original = image;
      attachmentId = photo.attachmentId;
      pencil.prepend(original);
      if (photo.note) log.append(node('p', photo.note, 'photo-note'));
      if (photo.turns.length && photo.waiting) {
        submitted = photo.waiting;
        setComposerValue(reply, submitted.text);
        attach(submitted.focus);
      }
      panel.hidden = done.hidden = false;
    }
    const more = photo.turns.slice(turns.length);
    for (const [index, turn] of more.entries()) appendTurn(turn, !turns.length && index === 0);
    turns = photo.turns.slice();
    follow.hidden = !turns.length;
    if (more.length) {
      suggestion.textContent = turns.at(-1).suggestion || '';
      // A retry can finish after the learner has already changed the draft.
      if (!image && submitted && submitted.text === reply.value.trim() && submitted.focus === selection &&
          more.some(turn => turn.text === submitted.text &&
            ['x', 'y', 'width', 'height'].every(key => turn.focus?.[key] === submitted.focus?.[key]))) {
        setComposerValue(reply, '');
        attach();
        submitted = undefined;
      }
      if (panel.contains(document.activeElement)) follow.scrollIntoView({ block: 'nearest' });
    }
    setBusy(busy);
  }
  function destroy() {
    panel.onkeydown = done.onkeydown = back.onkeydown = null;
    done.onclick = back.onclick = null;
    back.hidden = done.hidden = panel.hidden = true;
    panel.replaceChildren();
  }
  return { render, setBusy, destroy };
}
