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

  function row({ label, text, href, more }) {
    const a = link('', href);
    const words = node('span');
    words.append(node('span', text, 'entry-text'));
    if (more) words.append(node('small', '+ ' + more + ' more'));
    a.append(node('span', label, 'entry-label'), words);
    return a;
  }

  function showEntries() {
    const now = new Date();
    const next = new Date(now);
    next.setHours(24, 0, 0, 0);
    clearTimeout(midnight);
    midnight = setTimeout(showEntries, next - now);
    const focused = list.contains(document.activeElement) && document.activeElement.hash;
    let day;
    const items = [];
    for (const entry of entries.slice(0, limit)) {
      const heading = historyDay(entry.time, now);
      if (heading !== day) items.push(node('h3', heading));
      day = heading;
      items.push(row(entry));
    }
    list.replaceChildren(...items);
    earlier.hidden = entries.length <= limit;
    if (focused) findLink(focused)?.focus({ preventScroll: true });
  }

  function findLink(hash) {
    return [...list.querySelectorAll('a')].find(a => a.hash === hash);
  }

  earlier.onclick = () => {
    const firstNew = entries[limit];
    limit += batch;
    showEntries();
    findLink(firstNew.href).focus();
  };
  list.addEventListener('click', event => {
    const a = event.target.closest('a');
    if (a && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
      origin = { hash: a.hash, top: window.scrollY };
  });

  function render(rows, state) {
    const { tutor, chat } = state.undatedQuestions ?? {};
    get('home-welcome').hidden = Boolean(rows.length || tutor || chat || state.saved.length ||
      state.threads.some(t => t.hasTurns) || Object.keys(state.reading.positions).length);
    get('history-title').hidden = get('home-history').hidden = !rows.length;
    if (JSON.stringify(rows) !== JSON.stringify(entries)) {
      entries = rows;
      showEntries();
    }
    if (undated.dataset.sources === JSON.stringify([tutor, chat])) return;
    undated.dataset.sources = JSON.stringify([tutor, chat]);
    undated.hidden = !tutor && !chat;
    undated.replaceChildren('Some earlier questions have no date. Find them in ');
    if (tutor) undated.append(link('Tutor', '#home/words'));
    if (tutor && chat) undated.append(' or ');
    if (chat) undated.append(link('Talk', '#chat'));
    undated.append('.');
  }

  function restore() {
    if (!origin) return false;
    const { hash, top } = origin;
    origin = undefined;
    window.scrollTo(0, top);
    findLink(hash)?.focus({ preventScroll: true });
    return true;
  }
  return { render, restore };
}
