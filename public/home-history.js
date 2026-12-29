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

export function createHomeHistory({ get, node, link }) {
  const list = get('history-entries');
  const earlier = get('history-earlier');
  const undated = get('history-undated');
  const batch = 15;
  let limit = batch;
  let entries = [];
  let origin;
  let midnight;
  let visible;
  let sources;

  // Several saved words and the original exchange can link to one message.
  function entryKey({ saveId, href }) { return saveId || href; }

  function row(entry) {
    const { label, text, href, more, from, sentence, note } = entry;
    const a = link('', href);
    a.dataset.historyKey = entryKey(entry);
    const words = node('span');
    words.append(node('span', text, 'entry-text'));
    if (sentence) words.append(node('small', from + ' · ' + sentence, 'saved-sentence'));
    if (note) words.append(node('span', note, 'saved-note'));
    if (more) words.append(node('small', more + (more === 1 ? ' more message' : ' more messages')));
    a.append(node('span', label, 'entry-label'), words);
    return a;
  }

  function showEntries() {
    const now = new Date();
    const focused = list.contains(document.activeElement) && document.activeElement.dataset.historyKey;
    // A new row can push the last visible link just beyond the old limit.
    const keep = focused || origin?.key;
    if (keep) limit = Math.max(limit, entries.findIndex(entry => entryKey(entry) === keep) + 1);
    earlier.hidden = entries.length <= limit;
    const page = entries.slice(0, limit);
    const snapshot = JSON.stringify([now.toDateString(), page]);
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
      items.push(row(entry));
    }
    list.replaceChildren(...items);
    if (focused) findLink(focused)?.focus({ preventScroll: true });
  }

  function findLink(key) {
    return [...list.querySelectorAll('a')].find(a => a.dataset.historyKey === key);
  }

  earlier.onclick = () => {
    const firstNew = entries[limit];
    limit += batch;
    showEntries();
    findLink(entryKey(firstNew)).focus();
  };
  list.addEventListener('click', event => {
    const a = event.target.closest('a');
    if (a && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
      origin = { key: a.dataset.historyKey, top: window.scrollY };
  });

  function render(rows, state) {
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
    if (tutor) undated.append(link('Tutor', '#home/words'));
    if (tutor && chat) undated.append(' or ');
    if (chat) undated.append(link('Talk', '#chat'));
    undated.append('.');
  }

  function restore() {
    if (!origin) return false;
    const { key, top } = origin;
    origin = undefined;
    window.scrollTo(0, top);
    findLink(key)?.focus({ preventScroll: true });
    return true;
  }
  return { render, restore };
}
