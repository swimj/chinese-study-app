import { readingPreviewUrl } from './reading.js';
import { session } from './session.js';

// Like the Journal's time zone report, use the learner's current device zone.
// Calendar arithmetic also handles 23- and 25-hour days.
export function historyDay(time, now) {
  const date = new Date(time);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

function excerpt(text) {
  const characters = Array.from(text.trim());
  return characters.length > 180 ? characters.slice(0, 179).join('') + '…' : text.trim();
}

// Resolve only the expanded row. A photo, a word in a message and a bare
// word have different amounts of context, even though all three are saves.
function previewFor(entry, state) {
  const { label, href, sentence, note, from } = entry;
  if (entry.saveId) return { lines: [from + ' · ' + sentence, note], action: 'Open message' };
  const id = decodeURIComponent(href.split('/').at(-1));
  if (label === 'Read') {
    return { url: readingPreviewUrl(id, state.reading.positions[id]), action: 'Continue reading' };
  }
  if (label === 'Saved') {
    const item = state.saved.find(item => 'saved:' + item.id === id);
    const source = item.source !== item.title && item.source !== item.detail ? item.source : '';
    const standalone = item.word && !source && !item.reference && !item.attachmentId &&
      !state.wordIntakes.some(intake => intake.externalNoteId && intake.savedIds?.includes(item.id));
    return { lines: [source, item.detail], action: standalone ? undefined : 'Open saved item' };
  }
  const chat = label === 'Chatted';
  const turns = chat ? state.chat : state.tutor;
  const index = turns.findIndex(turn => turn.id === id);
  const reply = index === -1 ? undefined : turns[index + 1];
  let text;
  if (reply?.role === 'assistant' && reply.kind !== 'observation' && (!reply.wordIntakeId || reply.wordIntakeId === id)) {
    text = reply.text;
  } else if (chat) {
    // Only the selected chat has a transcript in the Home response.
    const threadId = state.historyExchanges.find(exchange => exchange.id === id)?.threadId;
    const thread = state.threads.find(thread => thread.id === threadId);
    if (thread?.title !== entry.text) text = thread?.title;
  }
  return { lines: [text], action: chat ? 'Resume chat' : 'Reopen question' };
}

export function createHomeHistory({ get, node, link, loadReadingPreviews }) {
  const list = get('history-entries');
  const earlier = get('history-earlier');
  const undated = get('history-undated');
  const batch = 15;
  let limit = batch;
  let entries = [];
  let state;
  let expanded;
  let current;
  let origin;
  let midnight;
  let visible;
  let sources;

  // Several saved words and the original exchange can link to one message.
  function entryKey({ saveId, href }) { return saveId || href; }

  function row({ label, text, more }, key) {
    const button = node('button', undefined, 'history-entry');
    button.type = 'button';
    button.dataset.historyKey = key;
    if (key === current) button.setAttribute('aria-current', 'true');
    button.setAttribute('aria-expanded', String(expanded === key));
    const words = node('span');
    words.append(node('span', text, 'entry-text'));
    if (more) words.append(node('small', more + (more === 1 ? ' more message' : ' more messages')));
    button.append(node('span', label, 'entry-label'), words);
    return button;
  }

  function preview(entry, { lines = [], url, action }) {
    const detail = node('div', undefined, 'history-preview');
    for (const text of lines) if (text) detail.append(node('p', excerpt(text)));
    if (url) {
      const passage = node('p');
      passage.dataset.readingPreview = url;
      detail.append(passage);
    }
    if (action) {
      const a = link(action, entry.href);
      a.dataset.historyKey = entryKey(entry);
      detail.append(a);
    }
    return detail;
  }

  function showEntries() {
    const now = new Date();
    const active = document.activeElement;
    const focused = list.contains(active) && active.dataset.historyKey;
    // A new row can push the last visible item just beyond the old limit.
    for (const keep of [focused, origin?.key, expanded]) {
      if (keep) limit = Math.max(limit, entries.findIndex(entry => entryKey(entry) === keep) + 1);
    }
    earlier.hidden = entries.length <= limit;
    const page = entries.slice(0, limit);
    const open = expanded && page.find(entry => entryKey(entry) === expanded);
    const detail = open && previewFor(open, state);
    const snapshot = JSON.stringify([now.toDateString(), page, expanded, current, detail]);
    if (visible === snapshot) return;
    visible = snapshot;
    clearTimeout(midnight);
    if (page.length) {
      const next = new Date(now);
      next.setHours(24, 0, 0, 0);
      midnight = setTimeout(showEntries, next - now);
    }
    let day;
    const items = [];
    for (const entry of page) {
      const heading = historyDay(entry.time, now);
      if (heading !== day) items.push(node('h3', heading));
      day = heading;
      items.push(row(entry, entryKey(entry)));
      if (entry === open) items.push(preview(entry, detail));
    }
    list.replaceChildren(...items);
    if (detail?.url) loadReadingPreviews();
    if (focused) {
      const a = active.tagName === 'A' && expanded === focused && list.querySelector('a');
      (a || findRow(focused))?.focus({ preventScroll: true });
    }
  }

  function findRow(key) {
    return [...list.querySelectorAll('button')].find(button => button.dataset.historyKey === key);
  }

  earlier.onclick = () => {
    const firstNew = entries[limit];
    limit += batch;
    showEntries();
    findRow(entryKey(firstNew)).focus();
  };
  list.addEventListener('click', event => {
    const button = event.target.closest('.history-entry');
    if (button) {
      const key = button.dataset.historyKey;
      expanded = key === expanded ? undefined : key;
      showEntries();
      findRow(key).focus({ preventScroll: true });
      return;
    }
    const a = event.target.closest('a');
    if (a && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      // Remember the row on this Home visit, so Back works even after
      // reloading a linked exchange. Pasted links have no return marker.
      origin = { key: a.dataset.historyKey, top: window.scrollY, limit, view: session?.view };
      history.replaceState({ ...history.state, historyReturn: origin }, '');
    }
  });
  list.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !expanded) return;
    event.preventDefault();
    const key = expanded;
    expanded = undefined;
    showEntries();
    findRow(key)?.focus();
  });

  function render(rows, updated) {
    state = updated;
    const { tutor, chat } = state.undatedQuestions ?? {};
    get('home-welcome').hidden = Boolean(rows.length || tutor || chat || state.saved.length ||
      state.threads.some(t => t.hasTurns) || Object.keys(state.reading.positions).length);
    get('history-title').hidden = get('home-history').hidden = !rows.length;
    entries = rows;
    showEntries();
    if (sources?.tutor === tutor && sources?.chat === chat) return;
    sources = { tutor, chat };
    undated.hidden = !tutor && !chat;
    undated.replaceChildren('Some earlier questions have no date. Find them in ');
    if (tutor) undated.append(link('questions', '#home/words'));
    if (tutor && chat) undated.append(' or ');
    if (chat) undated.append(link('chats', '#chat'));
    undated.append('.');
  }

  function restore() {
    if (!state) return false;
    const { historyReturn, ...rest } = history.state || {};
    const target = origin || historyReturn;
    origin = undefined;
    if (historyReturn) history.replaceState(rest, '');
    if (!target || target.view !== session?.view) return false;
    limit = Math.max(limit, target.limit);
    expanded = target.key;
    showEntries();
    window.scrollTo(0, target.top);
    findRow(target.key)?.focus({ preventScroll: true });
    return true;
  }
  const exchangeKey = id => '#home/exchange/' + encodeURIComponent(id);
  function focusQuestion(id) {
    const key = id ? exchangeKey(id) : undefined;
    if (key === current) return;
    current = key;
    if (expanded === current) expanded = undefined;
    showEntries();
  }
  return { render, restore, focusQuestion, destination: id => findRow(exchangeKey(id)) };
}
