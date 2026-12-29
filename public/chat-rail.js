import { sendOnEnter, setComposerValue, watchComposer } from './composers.js';
import { chatMessage, editPastes, restoreChatDraft } from './chat-drafts.js';
import { thumbnail } from './chat-images.js';
import { withIcon } from './icons.js';

export function createChatRail({ get, node, fitReader, ui, images, annotations, persist, readThread, sendAction, acceptState, setTutor, writeDraft, leaveLink }) {
  const shelf = get('quick-shelf');
  const newChat = get('new-quick-chat');
  const overflow = get('quick-overflow');
  const more = get('quick-overflow-toggle');
  const list = get('quick-overflow-list');
  const phone = window.matchMedia('(max-width: 760px)');
  const wide = window.matchMedia('(min-width: 70em)');
  const capacity = () => phone.matches ? 1 : wide.matches ? 3 : 2;
  const slots = new Map();
  const bar = get('chat-rail');
  const tutor = get('tutor');
  function fitWindowsAroundReader() {
    if (document.body.dataset.view !== 'read') return;
    const windows = [tutor, ...shelf.querySelectorAll('.quick-window:not([hidden])')];
    fitReader(phone.matches ? [] : windows.flatMap(panel => [...panel.getClientRects()]), bar.getBoundingClientRect().top);
  }
  const windowSizes = new ResizeObserver(fitWindowsAroundReader);
  // The reader can appear after the windows have already settled.
  for (const element of [bar, shelf, tutor, overflow, document.querySelector('.reader-passage')])
    windowSizes.observe(element);
  const openIds = () => ui.quickOpen || [];
  const queue = id => ui.quickPending?.[id] || [];
  const pending = id => queue(id)[0];
  // Close is terminal, even while a creation or send is still at the front.
  const closing = id => queue(id).at(-1)?.type === 'closeQuickChat';
  let state;
  let recent = new Map();
  let threadIndices = new Map();
  let focusedId;
  const awaitingCreation = id => pending(id)?.type === 'newThread' && !threadIndices.has(id);
  // An older tab may have composed outside the bar. Keep the draft in its
  // thread unless another device has since removed that empty thread.
  const offBarDraft = () => [...Object.keys(ui.chatDrafts || {}), ...images.threadIds()]
    .find(id => !recent.has(id) && !pending(id));

  function setDraft(id, value) {
    const slot = slots.get(id);
    if (slot?.field) setComposerValue(slot.field, value);
  }
  function expandOverflow(expand) {
    list.hidden = !expand;
    more.setAttribute('aria-expanded', String(expand));
  }
  more.onclick = () => expandOverflow(list.hidden);
  overflow.onkeydown = event => {
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      expandOverflow(false);
      more.focus();
    }
  };
  document.addEventListener('click', event => {
    if (!event.composedPath().includes(overflow)) expandOverflow(false);
  });
  overflow.addEventListener('focusout', event => {
    if (event.relatedTarget && !overflow.contains(event.relatedTarget)) expandOverflow(false);
  });
  function roomAccess() {
    const covered = phone.matches && (openIds().length > 0 || ui.tutorOpen);
    get('content').inert = Boolean(covered);
    get('room-actions').inert = Boolean(covered);
    document.body.classList.toggle('room-covered', Boolean(covered));
    get('tutor-back').ariaLabel = phone.matches ? 'Back' : document.body.dataset.view === 'home' ? 'Done' : 'Minimize question';
  }
  function showWindows() {
    const resume = Boolean(state && offBarDraft());
    newChat.classList.toggle('resume', resume);
    get('new-quick-label').textContent = resume ? 'Resume draft' : 'New chat';
    const open = openIds();
    const ranked = new Set([...open].reverse());
    if (recent.has(focusedId) || awaitingCreation(focusedId)) ranked.add(focusedId);
    for (const id of Object.keys(ui.quickPending || {}).reverse()) {
      if (awaitingCreation(id)) ranked.add(id);
    }
    for (const id of recent.keys()) ranked.add(id);
    for (const id of ranked) if (closing(id)) ranked.delete(id);
    const direct = new Set([...ranked].slice(0, capacity()));
    const count = ranked.size - direct.size;
    if (!count) expandOverflow(false);
    overflow.hidden = !count;
    more.textContent = '+' + count;
    more.ariaLabel = count + (count === 1 ? ' more chat' : ' more chats');
    // Keep neighboring windows and their composers in place as replies arrive.
    let previousRow = null;
    for (const id of ranked) {
      const slot = slots.get(id);
      if (!slot) continue;
      if (direct.has(id)) {
        if (slot.host.parentNode !== shelf) shelf.append(slot.host);
      } else {
        const next = previousRow ? previousRow.nextElementSibling : list.firstElementChild;
        if (next !== slot.host) list.insertBefore(slot.host, next);
        previousRow = slot.host;
      }
    }
    for (const slot of slots.values()) {
      if (!ranked.has(slot.id)) slot.host.remove();
      const expanded = open.includes(slot.id);
      slot.tab.setAttribute('aria-expanded', String(expanded));
      if (slot.panel) {
        // A narrower bar or a different window can fold this chat too.
        // Reload should restore the visible windows in that case.
        if (!expanded && !slot.panel.hidden) leaveLink(slot.id);
        slot.panel.hidden = !expanded;
        slot.minimize.ariaLabel = phone.matches ? 'Back' : 'Minimize ' + slot.tabLabel.textContent;
      }
    }
    roomAccess();
    fitWindowsAroundReader();
  }
  function open(slot, linked = false) {
    expandOverflow(false);
    if (phone.matches && ui.tutorOpen) setTutor(false);
    ui.quickOpen = [...openIds().filter(id => id !== slot.id), slot.id].slice(-capacity());
    focusedId = slot.id;
    ensureWindow(slot);
    persist();
    showWindows();
    if (linked) return;
    slot.field.focus({ preventScroll: true });
    if (!pending(slot.id)) refresh(slot);
  }
  function minimize(slot, focus = true) {
    focusedId = slot.id;
    ui.quickOpen = openIds().filter(id => id !== slot.id);
    persist();
    const returning = focus && leaveLink(slot.id, true);
    showWindows();
    if (focus && !returning) (shelf.contains(slot.host) ? slot.tab : more).focus({ preventScroll: true });
  }
  function tutorChanged(open) {
    if (open && phone.matches && openIds().length) {
      ui.quickOpen = [];
      persist();
    }
    showWindows();
  }
  function fitWindows() {
    ui.quickOpen = openIds().slice(-capacity());
    tutorChanged(Boolean(ui.tutorOpen));
    persist();
  }
  phone.addEventListener('change', fitWindows);
  wide.addEventListener('change', fitWindows);
  fitWindows();

  function line(role, text, attachmentId, threadId, messageId) {
    const el = node('p', undefined, 'quick-line ' + (role === 'user' ? 'from-you' : 'from-partner'));
    const words = node('span', text);
    if (messageId) el.dataset.messageId = messageId;
    if (messageId && text) annotations.message(words, messageId, threadId);
    el.append(node('strong', role === 'user' ? 'You' : 'Partner'), ' ', words);
    const image = role === 'user' && thumbnail(attachmentId);
    if (image) el.append(image);
    return el;
  }
  function follows(slot) {
    return slot.log.scrollHeight - slot.log.scrollTop - slot.log.clientHeight < 40;
  }
  function scrollToReply(slot) {
    if (!annotations.activeIn(slot.log)) slot.log.scrollTop = slot.log.scrollHeight;
  }
  function title(slot, name) {
    if (name === 'New chat' && !(slot.history?.lastTurnId || recent.get(slot.id)?.lastTurnId)) name = 'Untitled chat';
    slot.tabLabel.textContent = slot.tab.title = name;
    slot.tabClose.ariaLabel = 'Close ' + name;
    if (slot.panel) {
      slot.headingLabel.textContent = name;
      slot.field.ariaLabel = 'Message in ' + name;
      slot.windowClose.ariaLabel = slot.tabClose.ariaLabel;
      slot.minimize.ariaLabel = phone.matches ? 'Back' : 'Minimize ' + name;
    }
  }
  function canSend(slot) {
    const actions = queue(slot.id);
    if (actions.length) return actions.length === 1 && actions[0].type === 'newThread';
    return Boolean(slot.history);
  }
  function controls(slot) {
    slot.error.textContent = slot.problem || '';
    slot.retry.hidden = !(slot.problem && (pending(slot.id) || !slot.history));
    slot.notice.hidden = !slot.problem;
    slot.send.disabled = !canSend(slot);
  }
  function history(slot, detail) {
    if (slot.history && detail.revision < slot.history.revision) return;
    const follow = !slot.history || follows(slot);
    if (!slot.history || slot.history.lastTurnId !== detail.lastTurnId) {
      // Keep the selected nodes, native selection and keyboard opener intact
      // when a new turn lands. Committed turns are immutable.
      const previous = slot.history?.turns ?? [];
      if (!slot.history || !previous.every((turn, i) => turn.id === detail.turns[i]?.id)) slot.turns.replaceChildren();
      for (const turn of detail.turns.slice(slot.turns.childElementCount)) {
        slot.turns.append(line(turn.role, turn.text, turn.attachmentId, slot.id, turn.id));
      }
      annotations.render();
    }
    slot.history = detail;
    title(slot, detail.title);
    if (follow) scrollToReply(slot);
  }
  async function refresh(slot) {
    const request = ++slot.readRequest;
    try {
      const detail = await readThread(slot.id);
      if (request !== slot.readRequest) return;
      history(slot, detail);
      if (!slot.historyConflict) slot.problem = '';
    } catch (err) {
      if (request !== slot.readRequest) return;
      slot.history = null;
      slot.problem = err.message;
    } finally {
      controls(slot);
    }
  }
  function clearPending(slot) {
    const actions = queue(slot.id);
    actions.shift();
    if (!actions.length) delete ui.quickPending[slot.id];
    slot.preview.replaceChildren();
    images.refresh();
    persist();
  }
  function focusAfterClose(wasInOverflow) {
    const next = wasInOverflow && !list.hidden ? list.querySelector('.quick-tab') : shelf.querySelector('.quick-tab');
    (next || newChat).focus({ preventScroll: !wasInOverflow });
  }
  function dismiss(slot) {
    const wasInOverflow = list.contains(slot.host);
    enqueue(slot, { type: 'closeQuickChat', id: crypto.randomUUID(), threadId: slot.id });
    ui.quickOpen = openIds().filter(id => id !== slot.id);
    images.clear(slot.id);
    writeDraft(slot.id, ''); // Persists the close and the cleared draft together.
    showWindows();
    focusAfterClose(wasInOverflow);
    deliver(slot);
  }
  async function deliver(slot) {
    const action = pending(slot.id);
    if (!action || slot.sending) return;
    slot.sending = true;
    slot.readRequest++;
    slot.problem = '';
    slot.historyConflict = false;
    let incoming;
    const sending = queue(slot.id).find(action => action.type === 'chat');
    if (sending) {
      incoming = line('assistant', 'Replying…');
      const words = incoming.lastChild;
      words.className = 'turn-status';
      slot.preview.replaceChildren(line('user', sending.message, sending.attachmentId), incoming);
      scrollToReply(slot);
    }
    controls(slot);
    try {
      const updated = await sendAction(action, delta => {
        if (closing(slot.id)) return;
        const follow = follows(slot);
        const words = incoming.lastChild;
        if (words.className) { words.className = ''; words.textContent = ''; }
        words.append(document.createTextNode(delta));
        if (follow) scrollToReply(slot);
      });
      if (action.type === 'closeQuickChat') {
        clearPending(slot);
        acceptState(updated);
        return;
      }
      // The receipt may have arrived after another window's. The journal revision
      // orders full snapshots; the named read always belongs to this window.
      acceptState(updated);
      if (closing(slot.id)) {
        clearPending(slot);
        return;
      }
      // A replayed creation can already have been closed on another device.
      if (!state.threads.some(thread => thread.id === slot.id)) {
        clearPending(slot);
        render(state);
        return;
      }
      const detail = await readThread(slot.id);
      clearPending(slot);
      history(slot, detail);
      scrollToReply(slot);
    } catch (err) {
      if (action.type === 'chat' && (err.status === 400 || err.status === 409 || (err.status === 404 && action.attachmentId))) {
        clearPending(slot);
        // A rejected message is still recoverable in the conversation after the bar closes.
        images.restore(slot.id, action.attachmentId);
        restoreChatDraft(ui, slot.id, action, writeDraft);
        if (closing(slot.id)) return;
        slot.historyConflict = true;
        await refresh(slot);
      }
      slot.problem = err.message || 'Could not reach the journal.';
    } finally {
      slot.sending = false;
      controls(slot);
      const next = pending(slot.id);
      if (next && !slot.problem) deliver(slot);
      else if (next && closing(slot.id)) {
        // The hidden window has no Retry button. Replay the same request ID,
        // including any unfinished send that must land before the close.
        slot.retryDelay = Math.min((slot.retryDelay || 500) * 2, 30000);
        setTimeout(() => deliver(slot), slot.retryDelay);
      }
    }
  }
  function enqueue(slot, action) {
    ensureWindow(slot);
    ui.quickPending ??= {};
    const actions = ui.quickPending[slot.id] ??= [];
    actions.push(action);
  }
  function remember(slot, action) {
    enqueue(slot, action);
    persist();
    // A learner can send the first line while the new conversation is being created.
    if (slot.sending) {
      if (action.type === 'chat') slot.preview.replaceChildren(line('user', action.message, action.attachmentId));
      controls(slot);
    } else deliver(slot);
  }
  function makeSlot(id, name, colorIndex) {
    const host = node('div', undefined, 'quick-slot');
    host.dataset.color = String(colorIndex % 5);
    const tab = node('button', undefined, 'rail-button quick-tab');
    tab.type = 'button';
    tab.dataset.quickTab = id;
    const tabLabel = node('span', name);
    tab.append(tabLabel);
    withIcon(tab, 'chat');
    const row = node('div', undefined, 'quick-tab-row');
    const tabClose = node('button', '×', 'chat-dismiss');
    tabClose.type = 'button';
    row.append(tab, tabClose);
    host.append(row);
    const slot = { id, host, tab, tabLabel, tabClose, readRequest: 0 };
    slots.set(id, slot);
    tab.onclick = () => openIds().includes(id) ? minimize(slot) : open(slot);
    tabClose.onclick = () => dismiss(slot);
    title(slot, name);
    return slot;
  }
  // Contextual questions share the chat controls, but retain their
  // own request, lookup, draft and recovery semantics.
  enableResize({
    host: document.documentElement, panel: get('tutor'), field: get('tutor-draft'),
    log: get('tutor-messages'), minimize: get('tutor-back'),
  }, get('tutor').querySelector('header'), 'question');

  function enableResize(slot, head, kind = 'quick') {
    const { host, panel, field } = slot;
    const grip = node('span', undefined, 'quick-resize');
    grip.title = 'Drag to resize';
    const reset = node('button', '↺', 'quick-reset');
    reset.type = 'button';
    reset.ariaLabel = reset.title = 'Reset size';
    head.prepend(grip);
    slot.minimize.before(reset);

    // The slot survives minimizing and folding. Only override the axes the learner changed.
    let width = 0;
    let height = 0;
    let drag;
    function applySize(follow = follows(slot)) {
      host.style.setProperty('--' + kind + '-width', width ? width + 'px' : '');
      host.style.setProperty('--' + kind + '-height', height ? height + 'px' : '');
      reset.hidden = !width && !height;
      if (follow) scrollToReply(slot);
    }
    reset.hidden = true;
    reset.onclick = () => {
      width = height = 0;
      applySize();
      field.focus({ preventScroll: true });
    };
    grip.onpointerdown = event => {
      if (phone.matches || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      // Measure preferred widths before the shelf shares space. Starting from
      // a squeezed width would shrink the chat again on the first movement.
      const follow = follows(slot);
      host.style.flexShrink = '0';
      const start = panel.getBoundingClientRect();
      host.style.removeProperty('--' + kind + '-width');
      host.style.removeProperty('--' + kind + '-height');
      const standard = panel.getBoundingClientRect();
      host.style.removeProperty('flex-shrink');
      applySize(follow);
      drag = { start, standard, width, height, x: event.clientX, y: event.clientY };
    };
    grip.onpointermove = event => {
      if (!drag || !grip.hasPointerCapture(event.pointerId) || phone.matches) return;
      const dx = drag.x - event.clientX;
      const dy = drag.y - event.clientY;
      const w = drag.start.width + dx;
      const h = drag.start.height + dy;
      width = !dx ? drag.width : w > drag.standard.width ? w : 0;
      height = !dy ? drag.height : h > drag.standard.height ? h : 0;
      applySize();
    };
    grip.onlostpointercapture = () => { drag = null; };
  }
  // Folded chats need only their two buttons until the learner opens one.
  function ensureWindow(slot) {
    if (slot.panel) return;
    const { id, host, tab } = slot;
    const panel = node('section', undefined, 'quick-window');
    panel.id = 'quick-window-' + id;
    panel.dataset.quickWindow = id;
    windowSizes.observe(panel);
    panel.hidden = true;
    tab.setAttribute('aria-controls', panel.id);
    const head = node('header', undefined, 'chat-window-head');
    const heading = node('h2');
    const headingLabel = node('span');
    heading.append(headingLabel);
    heading.id = 'quick-title-' + id;
    panel.setAttribute('aria-labelledby', heading.id);
    withIcon(heading, 'chat');
    const minimizeButton = node('button', undefined, 'window-close');
    minimizeButton.type = 'button';
    minimizeButton.append(node('span', '← Back', 'back-label'));
    const windowClose = node('button', '×', 'chat-dismiss');
    windowClose.type = 'button';
    head.append(heading, minimizeButton, windowClose);

    const log = node('div', undefined, 'quick-log');
    const turns = node('div');
    turns.setAttribute('role', 'log');
    turns.ariaLabel = 'Chat messages';
    const preview = node('div');
    log.append(turns, preview);
    const notice = node('div', undefined, 'quick-error');
    const error = node('span');
    error.setAttribute('role', 'status');
    const retry = node('button', 'Retry');
    retry.type = 'button';
    notice.append(error, retry);
    const form = node('form', undefined, 'quick-composer');
    const field = node('textarea');
    field.rows = 1;
    field.maxLength = 1600;
    field.placeholder = '写点什么……';
    const send = node('button', 'Send');
    send.type = 'submit';
    form.append(field, send);
    panel.append(head, log, notice, form);
    host.prepend(panel);
    Object.assign(slot, { panel, headingLabel, minimize: minimizeButton, windowClose, log, turns, preview,
      field, send, notice, error, retry });
    enableResize(slot, head);
    title(slot, slot.tabLabel.textContent);
    minimizeButton.onclick = () => minimize(slot);
    windowClose.onclick = () => dismiss(slot);
    panel.addEventListener('focusin', () => {
      // Keep the window being used if a narrower bar folds one of its neighbors.
      const open = openIds();
      if (open.includes(id) && open.at(-1) !== id) {
        ui.quickOpen = [...open.filter(other => other !== id), id];
        focusedId = id;
        persist();
      }
    });
    panel.onkeydown = event => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault();
        minimize(slot);
      }
    };
    field.oninput = event => writeDraft(id, field.value, editPastes(ui, id, field.value, event));
    field.addEventListener('keydown', sendOnEnter);
    watchComposer(field);
    slot.unbind = images.bind(field, () => id, {
      // Once uploaded, the durable send queue can safely take a close behind it.
      onUpload(uploading) { slot.tabClose.disabled = windowClose.disabled = uploading; },
    });
    setDraft(id, ui.chatDrafts?.[id] || '');
    form.onsubmit = event => {
      event.preventDefault();
      const message = field.value.trim();
      if (!canSend(slot)) return;
      const source = slot.history?.title || 'New chat';
      const expectedLastTurnId = slot.history?.lastTurnId ?? null;
      images.send(id, message, attachmentId => {
        if (!canSend(slot) || field.value.trim() !== message) return;
        const draft = chatMessage(ui, id, field.value);
        images.clear(id);
        writeDraft(id, '');
        remember(slot, { id: crypto.randomUUID(), type: 'chat', target: 'thread', threadId: id,
          ...draft, attachmentId, source, expectedLastTurnId });
        images.refresh();
      });
    };
    retry.onclick = () => pending(id) ? deliver(slot) : refresh(slot);
    controls(slot);
  }
  newChat.onclick = () => {
    const draftId = offBarDraft();
    if (draftId && threadIndices.has(draftId)) {
      location.hash = 'chat/thread/' + encodeURIComponent(draftId);
      return;
    }
    const id = crypto.randomUUID();
    const slot = makeSlot(id, 'New chat', state.threads.length);
    if (draftId) {
      images.resume(draftId, id);
      writeDraft(id, ui.chatDrafts?.[draftId] || '', ui.chatPastes?.[draftId]);
      writeDraft(draftId, '');
    }
    remember(slot, { type: 'newThread', id, quick: true, title: 'New chat' });
    open(slot);
  };

  function render(updated) {
    state = updated;
    newChat.disabled = false;
    recent = new Map((state.quickChats || []).map(summary => [summary.id, summary]));
    threadIndices = new Map(state.threads.map((thread, index) => [thread.id, index]));
    // A saved open window may have been closed from a different device.
    const open = openIds().filter(id => !closing(id) && (recent.has(id) || awaitingCreation(id)));
    if (open.length !== openIds().length) { ui.quickOpen = open; persist(); }
    const wanted = new Set([...recent.keys(), ...Object.keys(ui.quickPending || {})]);
    let restoreFocus = false;
    let wasInOverflow = false;
    for (const [id, slot] of slots) {
      if (wanted.has(id)) continue;
      leaveLink(id);
      if (slot.host.contains(document.activeElement)) {
        restoreFocus = true;
        wasInOverflow = list.contains(slot.host);
      }
      slot.host.remove();
      slot.unbind?.();
      if (slot.panel) windowSizes.unobserve(slot.panel);
      slots.delete(id);
    }
    for (const id of wanted) {
      const summary = recent.get(id);
      const existing = slots.get(id);
      const slot = existing || makeSlot(id, summary?.title || 'New chat', threadIndices.get(id) ?? 0);
      if (summary) title(slot, summary.title);
      const changed = summary && summary.lastTurnId !== slot.seenTurnId;
      slot.seenTurnId = summary?.lastTurnId;
      if (pending(id) || open.includes(id)) ensureWindow(slot);
      if (pending(id)) {
        if (!existing) deliver(slot); // Reload during a send replays its original request ID.
      } else if (open.includes(id) && (!existing || changed)) refresh(slot);
    }
    showWindows();
    if (restoreFocus) focusAfterClose(wasInOverflow);
  }
  // Read this transcript even if a different chat is active on another
  // device. Resolve the target after layout, without scrolling the page.
  async function reveal(id, messageId, annotationId, current) {
    const slot = slots.get(id);
    if (!slot || closing(id)) return false;
    const detail = await readThread(id);
    if (!current() || slots.get(id) !== slot || closing(id)) return false;
    open(slot, true);
    history(slot, detail);
    controls(slot);
    const previous = slot.turns.querySelector('.linked');
    previous?.classList.remove('linked');
    previous?.removeAttribute('aria-current');
    if (!messageId) {
      scrollToReply(slot);
      slot.field.focus({ preventScroll: true });
      return true;
    }
    const target = [...slot.turns.children].find(line => line.dataset.messageId === messageId);
    if (!target) return false;
    target.classList.add('linked');
    target.setAttribute('aria-current', 'location');
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    slot.log.scrollTop += target.getBoundingClientRect().top - slot.log.getBoundingClientRect().top - 12;
    if (annotationId) return annotations.open(annotationId);
    return true;
  }
  function fold(id) {
    const slot = slots.get(id);
    if (slot && openIds().includes(id)) minimize(slot, false);
  }
  return { render, setDraft, tutorChanged, reveal, fold };
}
