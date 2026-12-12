import { sendOnEnter, setComposerValue, watchComposer } from './composers.js';
import { withIcon } from './icons.js';

export function createChatRail({ get, node, ui, persist, readThread, sendAction, acceptState, setTutor, writeDraft }) {
  const shelf = get('quick-shelf');
  const newChat = get('new-quick-chat');
  const phone = window.matchMedia('(max-width: 760px)');
  const slots = new Map();
  const openIds = () => ui.quickOpen || [];
  const queue = id => ui.quickPending?.[id] || [];
  const pending = id => queue(id)[0];
  let state;

  function setDraft(id, value) {
    const slot = slots.get(id);
    if (slot) setComposerValue(slot.field, value);
  }
  function roomAccess(picking = document.body.classList.contains('picking-piece')) {
    const covered = phone.matches && (openIds().length > 0 || (ui.tutorOpen && !picking));
    get('content').inert = Boolean(covered);
    get('room-actions').inert = Boolean(covered);
    document.body.classList.toggle('room-covered', Boolean(covered));
    get('tutor-back').ariaLabel = phone.matches ? 'Back' : 'Minimize tutor';
  }
  function showWindows() {
    for (const slot of slots.values()) {
      const open = openIds().includes(slot.id);
      slot.panel.hidden = !open;
      slot.tab.setAttribute('aria-expanded', String(open));
      slot.close.ariaLabel = phone.matches ? 'Back' : 'Minimize ' + slot.heading.textContent;
    }
    roomAccess();
  }
  function showTab(slot) {
    const tab = slot.tab.getBoundingClientRect();
    const area = shelf.getBoundingClientRect();
    if (tab.left < area.left) shelf.scrollLeft += tab.left - area.left;
    else if (tab.right > area.right) shelf.scrollLeft += tab.right - area.right;
  }
  function open(slot) {
    if (phone.matches && ui.tutorOpen) setTutor(false);
    ui.quickOpen = [...(phone.matches ? [] : openIds().filter(id => id !== slot.id)), slot.id];
    persist();
    showWindows();
    showTab(slot);
    slot.field.focus({ preventScroll: true });
    if (!pending(slot.id)) refresh(slot);
  }
  function close(slot, focus = true) {
    ui.quickOpen = openIds().filter(id => id !== slot.id);
    persist();
    showWindows();
    if (focus) slot.tab.focus({ preventScroll: true });
  }
  function tutorChanged(open) {
    if (open && phone.matches && openIds().length) {
      ui.quickOpen = [];
      persist();
    }
    showWindows();
  }
  function fitWindows() {
    if (phone.matches && openIds().length > 1) ui.quickOpen = openIds().slice(-1);
    tutorChanged(Boolean(ui.tutorOpen));
    persist();
  }
  phone.addEventListener('change', fitWindows);
  fitWindows();

  function line(role, text) {
    const el = node('p', undefined, 'quick-line ' + (role === 'user' ? 'from-you' : 'from-partner'));
    el.append(node('strong', role === 'user' ? 'You' : 'Partner'), ' ', node('span', text));
    return el;
  }
  function follows(slot) {
    return slot.log.scrollHeight - slot.log.scrollTop - slot.log.clientHeight < 40;
  }
  function scrollToReply(slot) { slot.log.scrollTop = slot.log.scrollHeight; }
  function title(slot, name) {
    if (name === 'New chat' && !slot.history?.lastTurnId) name = 'Untitled chat';
    slot.headingLabel.textContent = slot.tabLabel.textContent = slot.tab.title = name;
    slot.field.ariaLabel = 'Message in ' + name;
    slot.close.ariaLabel = phone.matches ? 'Back' : 'Minimize ' + name;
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
    slot.talk.hidden = !slot.history;
  }
  function history(slot, detail) {
    if (slot.history && detail.revision < slot.history.revision) return;
    const follow = !slot.history || follows(slot);
    if (!slot.history || slot.history.lastTurnId !== detail.lastTurnId) {
      slot.turns.replaceChildren(...detail.turns.map(turn => line(turn.role, turn.text)));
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
    persist();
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
      slot.preview.replaceChildren(line('user', sending.message), incoming);
      scrollToReply(slot);
    }
    controls(slot);
    try {
      const updated = await sendAction(action, delta => {
        const follow = follows(slot);
        const words = incoming.lastChild;
        if (words.className) { words.className = ''; words.textContent = ''; }
        words.append(document.createTextNode(delta));
        if (follow) scrollToReply(slot);
      });
      // The receipt may have arrived after another window's. The journal revision
      // orders full snapshots; the named read always belongs to this window.
      acceptState(updated);
      const detail = await readThread(slot.id);
      clearPending(slot);
      history(slot, detail);
      scrollToReply(slot);
    } catch (err) {
      if (action.type === 'chat' && (err.status === 400 || err.status === 409)) {
        clearPending(slot);
        writeDraft(slot.id, [action.message, slot.field.value].filter(Boolean).join('\n'));
        slot.historyConflict = true;
        await refresh(slot);
      }
      slot.problem = err.message || 'Could not reach the journal.';
    } finally {
      slot.sending = false;
      controls(slot);
      if (!slot.problem && pending(slot.id)) deliver(slot);
    }
  }
  function remember(slot, action) {
    ui.quickPending ??= {};
    const actions = ui.quickPending[slot.id] ??= [];
    actions.push(action);
    persist();
    // A learner can send the first line while the new conversation is being created.
    if (slot.sending) {
      slot.preview.replaceChildren(line('user', action.message));
      controls(slot);
    } else deliver(slot);
  }
  function makeSlot(id, name, colorIndex) {
    const host = node('div', undefined, 'quick-slot');
    host.dataset.color = String(colorIndex % 5);
    const tab = node('button', undefined, 'rail-button quick-tab');
    tab.type = 'button';
    tab.dataset.quickTab = id;
    tab.setAttribute('aria-controls', 'quick-window-' + id);
    const tabLabel = node('span', name);
    tab.append(tabLabel);
    withIcon(tab, 'talk');

    const panel = node('section', undefined, 'quick-window');
    panel.id = 'quick-window-' + id;
    panel.dataset.quickWindow = id;
    const head = node('header', undefined, 'chat-window-head');
    const heading = node('h2');
    const headingLabel = node('span', name);
    heading.append(headingLabel);
    heading.id = 'quick-title-' + id;
    panel.setAttribute('aria-labelledby', heading.id);
    withIcon(heading, 'talk');
    const closeButton = node('button', undefined, 'window-close');
    closeButton.type = 'button';
    closeButton.append(node('span', '← Back', 'back-label'));
    head.append(heading, closeButton);

    const talk = node('a', 'Open in Talk ↗', 'quick-talk-link');
    talk.href = '#chat/thread/' + encodeURIComponent(id);
    talk.ariaLabel = 'Open in Talk';
    const log = node('div', undefined, 'quick-log');
    const turns = node('div');
    turns.setAttribute('role', 'log');
    turns.ariaLabel = 'Conversation';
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
    field.required = true;
    field.placeholder = '写点什么……';
    const send = node('button', 'Send');
    send.type = 'submit';
    form.append(field, send);
    panel.append(head, log, talk, notice, form);
    host.append(panel, tab);
    shelf.append(host);
    const slot = { id, host, panel, tab, tabLabel, heading, headingLabel, close: closeButton, talk, log, turns, preview,
      field, send, notice, error, retry, readRequest: 0 };
    slots.set(id, slot);
    title(slot, name);
    tab.onclick = () => panel.hidden ? open(slot) : close(slot);
    closeButton.onclick = () => close(slot);
    talk.onclick = event => {
      if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) close(slot, false);
    };
    panel.onkeydown = event => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault();
        close(slot);
      }
    };
    field.oninput = () => writeDraft(id, field.value);
    field.addEventListener('keydown', sendOnEnter);
    watchComposer(field);
    setDraft(id, ui.chatDrafts?.[id] || '');
    form.onsubmit = event => {
      event.preventDefault();
      const message = field.value.trim();
      if (!message || !canSend(slot)) return;
      writeDraft(id, '');
      remember(slot, { id: crypto.randomUUID(), type: 'chat', target: 'thread', threadId: id, message,
        source: slot.history?.title || 'New chat', expectedLastTurnId: slot.history?.lastTurnId ?? null });
    };
    retry.onclick = () => pending(id) ? deliver(slot) : refresh(slot);
    controls(slot);
    return slot;
  }
  newChat.onclick = () => {
    const id = crypto.randomUUID();
    const slot = makeSlot(id, 'New chat', state.threads.length);
    remember(slot, { type: 'newThread', id, quick: true, title: 'New chat' });
    open(slot);
  };

  function render(updated) {
    state = updated;
    newChat.disabled = false;
    // Keep open windows in place when a reply changes the ordering of recents.
    const recent = new Map((state.quickChats || []).map(summary => [summary.id, summary]));
    const wanted = new Set([...recent.keys()].reverse());
    for (const id of [...openIds(), ...Object.keys(ui.quickPending || {})]) wanted.add(id);
    for (const [id, slot] of slots) {
      if (!wanted.has(id)) { slot.host.remove(); slots.delete(id); }
    }
    for (const id of wanted) {
      const summary = recent.get(id) || state.threads.find(thread => thread.id === id);
      const existing = slots.get(id);
      const slot = existing || makeSlot(id, summary?.title || 'New chat', Math.max(0, state.threads.findIndex(t => t.id === id)));
      if (summary) title(slot, summary.title);
      const changed = recent.has(id) && summary.lastTurnId !== slot.seenTurnId;
      slot.seenTurnId = summary?.lastTurnId;
      if (pending(id)) {
        if (!existing) deliver(slot); // Reload during a send replays its original request ID.
      } else if (openIds().includes(id) && (!existing || changed)) refresh(slot);
    }
    showWindows();
  }
  return { render, setDraft, tutorChanged, roomAccess };
}
