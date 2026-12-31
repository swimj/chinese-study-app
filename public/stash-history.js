import { session } from './session.js';
import { attachmentUrl, showScreenshot } from './images.js';

// The shade belongs to this tab. Expiry changes only the styling, even if
// the learner is typing or reading an expanded row when the timer fires.
function createArrivals(ui, persist, get) {
  const deadlines = ui.stashArrivals ??= {};
  const targets = new WeakMap();
  let timer;

  function paint(row) {
    const recent = targets.get(row).some(id => deadlines[id] > Date.now());
    row.classList.toggle('stash-new', recent);
    if (recent) row.setAttribute('aria-description', 'New stash result');
    else row.removeAttribute('aria-description');
  }

  function refresh() {
    clearTimeout(timer);
    const now = Date.now();
    let next = Infinity;
    for (const [id, until] of Object.entries(deadlines)) {
      if (until <= now) delete deadlines[id];
      else next = Math.min(next, until);
    }
    for (const row of get('home-history').querySelectorAll('.history-entry, .history-stash, .photo-resume')) {
      if (targets.has(row)) paint(row);
    }
    if (next < Infinity) timer = setTimeout(refresh, next - now);
    persist();
  }
  session?.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  if (Object.keys(deadlines).length) refresh();

  function arrived(id) {
    deadlines[id] = Date.now() + 4 * 60 * 60 * 1000;
    refresh();
  }
  function mark(row, ids) {
    if (!targets.has(row)) row.addEventListener('click', () => {
      if (!row.classList.contains('stash-new')) return;
      for (const id of targets.get(row)) delete deadlines[id];
      refresh();
    });
    targets.set(row, ids);
    paint(row);
  }
  return { arrived, mark };
}

// Only entries explicitly set aside belong here. The current draft and
// ordinary foreground Retry stay with their original owners.
export function createStashHistory({ get, node, button, ui, persist, sendAction, accept, committed, openReading, visibility }) {
  const list = get('history-stashes');
  const status = get('stash-arrival');
  const rows = new Map();
  const records = ui.stashes ??= [];
  const interrupted = [...records];
  const arrivals = createArrivals(ui, persist, get);
  const answers = new Set(Object.keys(ui.stashArrivals));

  function remove(record) {
    const index = records.indexOf(record);
    if (index < 0) return;
    records.splice(index, 1);
    rows.get(record)?.remove();
    rows.delete(record);
    visibility();
    persist();
  }

  function show(record, checking = false) {
    const { action, failed, reading } = record;
    let row = rows.get(record);
    if (!row) {
      row = node('div', undefined, 'history-stash');
      row.tabIndex = -1;
      rows.set(record, row);
      list.prepend(row);
    }
    if (row.contains(document.activeElement)) row.focus({ preventScroll: true });
    row.classList.toggle('not-saved', !!failed);
    const label = checking ? 'Checking…' : failed ? 'Not saved' : reading ? 'Link' :
      action.captureKind === 'question' ? 'Asking…' : 'Saving…';
    const body = node('div');
    if (action.attachmentId) {
      const image = node('img', undefined, 'history-thumbnail');
      image.alt = 'Attached photo';
      showScreenshot(image, attachmentUrl(action.attachmentId) + '?thumbnail');
      body.append(image);
    }
    body.append(node('div', action.text || 'Photo', 'entry-text'));
    for (const text of [action.context, action.question, action.response]) {
      if (text) body.append(node('div', text, 'stash-detail'));
    }
    if (failed) {
      body.append(button('Retry', () => retry(record)), button('Edit', () => edit(record, body)));
    } else if (reading) {
      arrivals.mark(row, [action.id]);
      body.append(button('Import reading', () => {
        openReading(action.text);
        remove(record);
      }));
    }
    row.replaceChildren(node('span', label, 'entry-label'), body);
    visibility();
  }

  // Edit in the row, so even a half-written guided reply with an image
  // can stay in Stash while the learner fixes a different entry.
  function edit(record, body) {
    const { action } = record;
    const form = node('form');
    const fields = { text: 'Entry', context: 'Context', question: 'Question', response: 'Your response' };
    for (const [key, label] of Object.entries(fields)) {
      if (!(key in action)) continue;
      const field = node('textarea');
      field.name = key;
      field.ariaLabel = label;
      field.maxLength = key === 'text' && action.captureKind === 'word' ? 320 :
        key === 'context' || key === 'response' ? 2000 : 2048;
      field.required = key === 'question' || (key === 'text' && !action.attachmentId);
      field.value = action[key];
      form.append(field);
    }
    const send = node('button', 'Send');
    send.type = 'submit';
    form.append(send, button('Cancel', () => show(record)));
    form.onsubmit = event => {
      event.preventDefault();
      const edited = { ...action };
      for (const [key, value] of new FormData(form)) {
        if (key !== 'text' && !value.trim()) delete edited[key];
        else edited[key] = value.trim();
      }
      if (JSON.stringify(edited) !== JSON.stringify(action)) {
        edited.id = crypto.randomUUID();
        record.action = edited;
      }
      retry(record);
    };
    body.replaceChildren(...body.querySelectorAll('img'), form);
    form.querySelector('textarea').focus();
  }

  function move(action) {
    const record = { action };
    records.push(record);
    show(record);
    status.textContent = 'Saving in History.';
  }

  function finish(record, updated) {
    if (session?.signal.aborted) return false;
    const { action } = record;
    const result = updated?.captureResult;
    if (result?.id !== action.id) {
      record.failed = true;
      show(record);
      persist();
      status.textContent = 'Not saved. Retry or edit in History.';
      return false;
    }
    arrivals.arrived(action.id);
    if (result.kind === 'tutor' || result.kind === 'word') answers.add(action.id);
    if (result.kind === 'reading') {
      record.reading = true;
      show(record);
      persist();
    } else remove(record);
    accept(updated);
    status.textContent = result.kind === 'reading' ? 'Link ready to import in History.'
      : result.kind === 'tutor' ? 'Tutor reply in History.' : 'Saved in History.';
    return true;
  }

  async function retry(record) {
    if (!record.failed) return;
    delete record.failed;
    show(record);
    persist();
    const updated = await sendAction(record.action).catch(() => undefined);
    return finish(record, updated);
  }

  function recover() {
    for (const record of interrupted.splice(0)) {
      // Navigation can cancel replies even for already committed actions.
      // Check each receipt before offering Retry or replaying a known save.
      delete record.failed;
      show(record, !record.reading);
      if (record.reading) continue;
      const { action } = record;
      committed(action.id).then(saved => {
        if (saved && !session?.signal.aborted) return sendAction(action);
      }).then(updated => finish(record, updated), () => finish(record));
    }
  }

  return { move, finish, recover, mark: arrivals.mark,
    inHistory: id => answers.has(id) || records.some(record => record.action.id === id),
    find: action => records.find(record => record.action === action),
    saving: () => records.some(record => !record.failed && !record.reading) };
}
