import { libraryReadings } from './scrapbook.js';
import { readingVisibility } from './reading.js';

export function createLibrary({ get, node, link, href, submit }) {
  const list = get('library-readings');
  const empty = get('library-empty');
  const views = get('library-views');
  const actions = get('library-actions');
  const move = get('library-move');
  const remove = get('library-delete');
  const dialog = get('library-confirm');
  const status = get('library-status');
  const selected = new Set();
  let state;
  let view = 'next';
  const limit = 5;

  function updateSelection() {
    views.inert = selected.size > 0;
    actions.inert = !selected.size;
    move.textContent = view === 'archived' ? 'Restore' : 'Archive';
    get('library-count').textContent = selected.size + ' selected';
  }

  function rowFor({ id, title, progress, finished }) {
    const row = node('li');
    const label = node('label');
    const check = node('input');
    check.type = 'checkbox';
    check.id = 'library-select-' + id;
    check.checked = selected.has(id);
    check.setAttribute('aria-label', 'Select ' + title);
    // Moving focus on keydown would let the same Enter activate Archive.
    check.onkeyup = event => {
      if (event.key === 'Enter' && selected.size) move.focus({ preventScroll: true });
    };
    check.onchange = () => {
      if (check.checked) selected.add(id);
      else selected.delete(id);
      updateSelection();
      status.textContent = selected.size ? selected.size + ' selected. Press Enter for actions.' : 'Selection cleared.';
    };
    label.append(check);
    const entry = link(undefined, href('read', 'library', id));
    entry.id = 'library-reading-' + id;
    const name = node('span', title, 'library-name');
    if (/\p{Script=Han}/u.test(title)) name.lang = 'zh';
    const place = progress ? 'In progress · ' + progress.percent + '%'
      : finished ? 'Finished' : 'Not started';
    entry.append(name, node('span', place, 'library-place'));
    row.append(label, entry);
    return row;
  }

  function render(nextState, returningId) {
    state = nextState;
    const focused = list.contains(document.activeElement) && document.activeElement.id;
    if (returningId) {
      const { shelf } = readingVisibility(state.board)(returningId);
      if (shelf === 'archived') view = 'archived';
      else if (view === 'archived') view = 'next';
    }
    let readings = libraryReadings(state, view === 'archived' ? 'archived' : 'visible');
    if (view === 'next' && readings.findIndex(r => r.id === returningId) >= limit) view = 'all';
    if (view === 'next') readings = readings.slice(0, limit);
    for (const tab of views.children) tab.setAttribute('aria-pressed', String(tab.value === view));
    const shown = new Set(readings.map(r => r.id));
    for (const id of selected) if (!shown.has(id)) {
      selected.delete(id);
      dialog.close();
    }
    updateSelection();
    list.hidden = !readings.length;
    empty.hidden = !list.hidden;
    if (list.hidden) {
      empty.textContent = view === 'archived' ? 'No archived readings.'
        : libraryReadings(state, 'archived').length ? 'Your readings are in Archived. Restore one or import a new reading.'
        : 'Your Library is empty. Import a reading to get started.';
    }
    list.replaceChildren(...readings.map(rowFor));
    if (focused) get(focused)?.focus({ preventScroll: true });
  }

  for (const tab of views.children) tab.onclick = () => {
    view = tab.value;
    render(state);
    window.scrollTo(0, 0);
    status.textContent = list.hidden ? empty.textContent : tab.textContent + ' readings shown.';
  };

  get('library-clear').onclick = () => {
    const first = list.querySelector('input:checked');
    selected.clear();
    render(state);
    get(first.id).focus();
  };

  async function organize(disposition) {
    const documentIds = [...selected];
    const boxes = [...list.querySelectorAll('input')];
    const index = boxes.findIndex(box => box.checked);
    const top = boxes[index].getBoundingClientRect().top;
    if (!await submit({ type: 'organizeReadings', disposition, documentIds }) || !views.checkVisibility()) return;
    const verb = { archived: 'Archived', deleted: 'Deleted', visible: 'Restored' }[disposition];
    status.textContent = verb + ' ' + documentIds.length + (documentIds.length === 1 ? ' reading.' : ' readings.');
    const remaining = list.querySelectorAll('input');
    const next = remaining[Math.min(index, remaining.length - 1)];
    if (document.activeElement !== document.body) return;
    if (!next) {
      views.querySelector('[aria-pressed=true]').focus();
      return;
    }
    const lowerEdge = views.parentElement.getBoundingClientRect().bottom;
    const y = top > lowerEdge && top < innerHeight ? top : lowerEdge + 36;
    window.scrollBy(0, next.getBoundingClientRect().top - y);
    next.focus({ preventScroll: true });
  }

  move.onclick = () => organize(view === 'archived' ? 'visible' : 'archived');
  remove.onclick = () => {
    const subject = selected.size === 1
      ? '“' + state.reading.documents.find(doc => selected.has(doc.id)).title + '”'
      : selected.size + ' readings';
    get('library-confirm-title').textContent = 'Delete ' + subject + '?';
    dialog.showModal();
  };
  get('library-cancel').onclick = () => dialog.close();
  get('library-confirm-delete').onclick = () => {
    dialog.close();
    organize('deleted');
  };

  return {
    render,
    leave() {
      selected.clear();
      status.textContent = '';
      dialog.close();
      view = 'next';
    },
  };
}
