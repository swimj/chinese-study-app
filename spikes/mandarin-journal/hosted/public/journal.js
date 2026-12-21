'use strict';

// A document can authorize exactly one view. Changing accounts always
// discards the document's private UI, even if a fetch is still resolving.
const byId = id => document.getElementById(id);
const gate = byId('gate'), journal = byId('journal'), exit = byId('exit');
const draftKey = 'journal.capture', activeKey = 'journal.activeSession';
const controller = new AbortController();
const signal = controller.signal;
let chatDrafts = new Map();
let session, view, imageUrl, recheck = 0;

// Sample before the deferred Clerk scripts run. Another tab can change
// accounts even while this document is still waiting for the sign-in UI.
let initialSession;
try {
  initialSession = localStorage.getItem(activeKey);
} catch {
  closeView('Enable site storage to verify sign-in.');
}

function releaseImage() {
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = undefined;
}

function closeView(message, clear = true) {
  journal.hidden = true;
  controller.abort();
  releaseImage();
  journal.replaceChildren();
  if (clear) {
    storeDraft(null);
    chatDrafts.clear();
    storeChatDraft('', null);
  }
  gate.textContent = message;
  exit.hidden = true;
  byId('reload').hidden = false;
}

byId('reload').onclick = () => location.reload();
addEventListener('pagehide', () => closeView('', false));
addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
addEventListener('storage', event => {
  if (event.key === activeKey || event.key === null) closeView('Sign-in changed.');
});

function current() {
  if (signal.aborted) return false;
  let active;
  try {
    active = localStorage.getItem(activeKey);
  } catch {
    closeView('Could not verify sign-in.');
    return false;
  }
  if (Clerk.session?.id !== session.id || (active !== session.id && (view || active !== initialSession))) {
    closeView('Sign-in changed.');
    return false;
  }
  return true;
}

async function request(path, data, signingOut = false) {
  if (!signingOut && !current()) throw new Error();
  const token = await session.getToken();
  if (!signingOut && !current()) throw new Error();
  const headers = { Authorization: 'Bearer ' + token };
  if (signingOut) headers['X-Journal-Session'] = session.id;
  if (view) headers['X-Journal-View'] = view;
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/' + path, {
    method: data || signingOut ? 'POST' : 'GET', headers, credentials: 'omit', referrerPolicy: 'same-origin', cache: 'no-store',
    body: JSON.stringify(data), redirect: 'error',
    signal: signingOut ? AbortSignal.timeout(10000) : AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  });
  if (signingOut) {
    if (!response.ok && response.status !== 403) throw new Error();
    return;
  }
  if (!current()) throw new Error();
  if ([401, 403, 409].includes(response.status)) {
    closeView('Access changed or this account has no invitation.');
    exit.hidden = false;
    throw new Error();
  }
  if (!response.ok) {
    if (path === 'readings/import' && response.headers.get('content-type') === 'application/json') {
      const { message } = await response.json();
      throw new ImportFailure(message, { cause: response.status });
    }
    throw new Error(String(response.status));
  }
  const value = await (path.endsWith('/image') ? response.blob() : response.json());
  if (!current()) throw new Error();
  return value;
}

async function signOut() {
  closeView('Signing out…');
  byId('reload').hidden = true;
  try {
    localStorage.setItem(activeKey, 'signed-out:' + session.id);
    await request('sign-out', undefined, true);
    await Clerk.signOut({ sessionId: session.id });
    location.replace('/');
  } catch {
    gate.textContent = 'Could not finish signing out.';
    exit.textContent = 'Retry sign-out';
    exit.hidden = false;
  }
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

// Keep offsets in the original note's UTF-16 coordinates, including when
// a selection crosses several word controls and plain punctuation.
function selectedRange(paragraph) {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!paragraph.contains(range.commonAncestorContainer)) return;
  const before = document.createRange();
  before.selectNodeContents(paragraph);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { kind: 'selection', start, end: start + range.toString().length };
}

function savedText(text, path, active) {
  const paragraph = element('p', '');
  const selection = element('button', 'Look up selection');
  const feedback = element('div', '');
  feedback.setAttribute('role', 'status');
  const results = element('div', '');
  results.id = 'lookups';
  const latest = element('ol', '');
  latest.setAttribute('aria-label', 'Latest lookup');
  const earlier = element('details', '');
  const summary = element('summary', '');
  const history = element('ol', '');
  earlier.hidden = true;
  earlier.append(summary, history);
  results.append(latest, earlier);
  const displayed = new Map();
  let pending = false;

  function updateCount() {
    earlier.hidden = history.childElementCount === 0;
    summary.textContent = 'Earlier lookups (' + history.childElementCount + ')';
  }

  function entry(row) {
    const item = element('li', '');
    displayed.set(row.lookupId, item);
    item.append(element('strong', row.word), ' · ' + row.pinyin + ' · ' + row.meaning);
    if (row.learned) item.append(element('small', 'From your dictionary'));
    if (row.flagId) {
      item.append(element('small', 'Marked wrong'));
    } else {
      const wrong = element('button', 'Mark as wrong');
      wrong.onclick = async () => {
        if (!active() || wrong.disabled) return;
        wrong.disabled = true;
        try {
          const updated = await request(path + '/' + row.lookupId + '/wrong', { requestId: crypto.randomUUID() });
          if (!active()) return;
          const replacement = entry(updated);
          item.replaceWith(replacement);
          replacement.tabIndex = -1;
          replacement.focus({ preventScroll: true });
          feedback.textContent = '';
        } catch {
          if (!active()) return;
          wrong.disabled = false;
          feedback.textContent = 'Could not confirm. Reopen this note to check.';
        }
      };
      item.append(wrong);
    }
    return item;
  }

  async function lookup(range) {
    if (!active() || pending) return;
    if (!range) {
      feedback.textContent = 'Select a word in the saved note first.';
      return;
    }
    pending = true;
    feedback.textContent = 'Looking up…';
    try {
      const row = await request(path, { ...range, requestId: crypto.randomUUID() });
      if (!active()) return;
      // The initial history request may already include this decision.
      const item = displayed.get(row.lookupId) ?? entry(row);
      if (latest.firstChild && latest.firstChild !== item) history.prepend(latest.firstChild);
      latest.replaceChildren(item);
      updateCount();
      feedback.textContent = '';
      item.tabIndex = -1;
      item.focus({ preventScroll: true });
      item.scrollIntoView({ block: 'nearest' });
    } catch (error) {
      if (!active()) return;
      feedback.textContent = error.message === '400' ? 'Select up to 32 characters in the note.' :
        error.message === '422' ? 'No dictionary entry found. Try a different selection.' :
        'Lookup unconfirmed. Reopen this note to check.';
    } finally {
      pending = false;
    }
  }

  // Segmentation supplies keyboard stops and tap targets. The server resolves the tap
  // against its own copy of the text and the learner's dictionary.
  const stops = [];
  for (const { segment, index } of new Intl.Segmenter('zh', { granularity: 'word' }).segment(text)) {
    if (!/\p{Script=Han}/u.test(segment)) {
      paragraph.append(segment);
      continue;
    }
    const word = element('span', segment);
    const position = stops.length;
    const first = String.fromCodePoint(segment.codePointAt(0));
    const tap = () => lookup({ kind: 'tap', start: index, end: index + first.length });
    word.setAttribute('role', 'button');
    word.tabIndex = position ? -1 : 0;
    word.onfocus = () => {
      paragraph.querySelector('[tabindex="0"]').tabIndex = -1;
      word.tabIndex = 0;
    };
    word.onclick = () => { if (!selectedRange(paragraph)) tap(); };
    word.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        tap();
      } else if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        stops[position + (event.key === 'ArrowLeft' ? -1 : 1)]?.focus();
      }
    };
    paragraph.append(word);
    stops.push(word);
  }
  selection.onmousedown = event => event.preventDefault();
  selection.onclick = () => lookup(selectedRange(paragraph));

  request(path).then(rows => {
    if (!active()) return;
    for (const row of rows) {
      if (!displayed.has(row.lookupId)) (latest.firstChild ? history : latest).append(entry(row));
    }
    updateCount();
  }).catch(() => {
    if (active()) feedback.textContent = 'Could not load past lookups. Reopen this note to retry.';
  });
  return [paragraph, selection, feedback, results];
}

function importedPiece({ piece, note }) {
  const { title, detail, source, word, reference, media } = piece;
  const content = [element('h2', title || 'Saved piece')];
  if (detail) content.push(element('p', detail));
  if (word) {
    content.push(element('p', [word.pinyin, word.meaning, word.example, word.translation].filter(Boolean).join('\n')));
  }
  if (source) content.push(element('strong', 'Source'), element('p', source));
  if (reference) {
    const label = { reflection: 'Conversation', annotation: 'Annotation', reading: 'Reading', attempt: 'Practice attempt' };
    const unavailable = !reference.documentId && label[reference.kind] + ' not available yet.';
    content.push(element('p', [reference.label, reference.quote, unavailable].filter(Boolean).join('\n')));
    if (reference.documentId) {
      const open = element('button', 'Open reading');
      open.onclick = () => openReading(reference.documentId, reference.paragraphId, () => showNotes(open));
      content.push(open);
    }
  }
  for (const item of media) {
    const link = element('a', 'Media source · ' + item.caption);
    if (!URL.canParse(item.url) || !['http:', 'https:'].includes(new URL(item.url).protocol)) continue;
    link.href = item.url;
    link.rel = 'noreferrer';
    link.target = '_blank';
    content.push(link, element('p', [item.credit, item.license].filter(Boolean).join(' · ')));
  }
  if (note === null) content.push(element('p', 'No original was recorded.'));
  else {
    content.push(element('strong', 'Original'));
    if (note) content.push(element('p', note));
  }
  return content;
}

// The tab may inherit sessionStorage from its opener. Only a reload of
// the verified view can restore its drafts. Paths include the parent ID.
function loadChatDrafts() {
  try {
    const saved = JSON.parse(sessionStorage.getItem('journal.chats') || 'null');
    if (performance.getEntriesByType('navigation')[0]?.type === 'reload' && saved?.view === view) {
      chatDrafts = new Map(saved.entries);
    } else sessionStorage.removeItem('journal.chats');
  } catch { /* Keep drafts in memory if storage is unavailable. */ }
}

function storeChatDraft(path, draft) {
  if (draft) chatDrafts.set(path, draft);
  else chatDrafts.delete(path);
  try {
    sessionStorage.removeItem('journal.chats');
    if (chatDrafts.size) sessionStorage.setItem('journal.chats', JSON.stringify({ view, entries: [...chatDrafts] }));
  } catch { /* Never put drafts in shared storage. */ }
}

let chatListVersion = 0;
async function quickList() {
  const list = byId('chats'), version = ++chatListVersion;
  try {
    const rows = await request('quick');
    if (!current() || version !== chatListVersion) return;
    list.replaceChildren();
    for (const { threadId, title } of rows) {
      const button = element('button', title);
      button.onclick = () => { if (current()) openQuick(threadId); };
      list.append(button);
    }
  } catch {
    if (current() && version === chatListVersion) list.textContent = 'Could not load chats. Reload to retry.';
  }
}

function setupChats() {
  loadChatDrafts();
  quickList();
  const start = byId('start-chat');
  let requestId;
  start.onclick = async () => {
    if (!current() || start.disabled) return;
    start.disabled = true;
    requestId ??= crypto.randomUUID();
    const selected = selection;
    try {
      const { threadId } = await request('quick', { requestId });
      if (!current()) return;
      requestId = undefined;
      start.textContent = 'New quick chat';
      quickList();
      if (selected === selection) openQuick(threadId);
    } catch {
      if (current()) start.textContent = 'Retry starting chat';
    } finally {
      if (current()) start.disabled = false;
    }
  };
}

function hideConversation() {
  const section = byId('conversation');
  section.hidden = true;
  section.replaceChildren();
}

function openQuick(id) {
  const selected = ++selection;
  releaseImage();
  byId('original').hidden = true;
  byId('original').replaceChildren();
  showConversation('quick/' + id, () => current() && selection === selected, true);
}

function showConversation(path, active, quick = false) {
  const section = byId('conversation');
  const title = element('h2', quick ? 'Quick chat' : 'Tutor follow-up');
  const turns = element('div', '');
  const status = element('div', 'Opening…');
  status.setAttribute('role', 'status');
  const feedback = element('div', '');
  feedback.setAttribute('role', 'alert');
  const form = element('form', '');
  const label = element('label', quick ? 'Message' : 'Ask about this piece');
  const field = element('textarea', '');
  label.htmlFor = field.id = 'message';
  field.rows = 3;
  field.maxLength = 20000;
  field.required = true;
  field.autocomplete = 'off';
  const send = element('button', quick ? 'Send' : 'Ask Tutor');
  send.type = 'submit';
  const retry = element('button', 'Retry reply');
  const close = element('button', 'Close quick chat');
  const reload = element('button', 'Refresh conversation');
  form.append(label, field, send);
  form.hidden = retry.hidden = reload.hidden = true;
  section.hidden = false;
  section.replaceChildren(title, turns, status, feedback, retry, form, reload);
  if (quick) {
    section.append(close);
    section.focus();
  }

  let data, timer, busy = false;
  let draft = chatDrafts.get(path);
  field.value = draft?.text ?? '';
  field.oninput = () => {
    if (!active()) return;
    draft = field.value && { text: field.value, requestId: crypto.randomUUID() };
    storeChatDraft(path, draft);
    feedback.textContent = '';
  };

  function controls() {
    close.disabled = retry.disabled = reload.disabled = busy;
    send.disabled = busy || !data || ['pending','failed'].includes(data.status);
  }

  function render(next) {
    data = next;
    if (draft && data.messages.some(m => m.requestId === draft.requestId)) {
      storeChatDraft(path, null);
      draft = null;
      field.value = '';
    }
    if (quick) title.textContent = data.title;
    turns.replaceChildren();
    for (const { role, text } of data.messages) {
      const who = role === 'user' ? 'You' : quick ? 'Conversation partner' : 'Tutor';
      turns.append(element('strong', who), element('p', text));
    }
    status.textContent = {
      pending: 'Reply pending…', ready: 'Reply ready · Test result',
      failed: 'Reply failed. Your message is saved.', cancelled: 'Reply cancelled.',
    }[data.status] ?? '';
    form.hidden = false;
    retry.hidden = !data.retryId;
    reload.hidden = true;
    if (data.status === 'pending') timer = setTimeout(() => update(), 1000);
  }

  async function update(action) {
    if (!active() || busy) return;
    busy = true;
    clearTimeout(timer);
    controls();
    try {
      if (action === 'close') {
        await request(path + '/close', {});
        if (!current()) return;
        storeChatDraft(path, null);
        quickList();
        if (!active()) return;
        ++selection;
        hideConversation();
        byId('start-chat').focus();
        return;
      }
      if (action === 'send' || action === 'retry') {
        feedback.textContent = '';
        try {
          if (action === 'send') {
            // Retry an ambiguous response with the original request and
            // revision, even when a reload already shows the accepted turn.
            field.readOnly = true;
            draft.revision ??= data.revision;
            storeChatDraft(path, draft);
            await request(path, draft);
            if (!current()) return;
            if (chatDrafts.get(path) === draft) storeChatDraft(path, null);
            if (!active()) return;
            draft = null;
            field.value = '';
            if (quick) quickList();
          } else await request(path + '/retry', { jobId: data.retryId });
        } catch (error) {
          if (!active() || error.message !== '412') throw error;
          if (action === 'send') {
            draft = { text: field.value, requestId: crypto.randomUUID() };
            storeChatDraft(path, draft);
          }
          feedback.textContent = 'This conversation changed. Read the latest messages before sending.';
        }
      }
      if (!active()) return;
      const next = await request(path);
      if (active()) render(next);
    } catch (error) {
      if (!active()) return;
      status.textContent = error.message === '404' ? 'Conversation unavailable.' :
        'Could not confirm the latest messages. Refresh to check.';
      reload.hidden = false;
      if (quick) quickList();
    } finally {
      busy = field.readOnly = false;
      if (active()) controls();
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    if (draft && field.value.trim() && !send.disabled) update('send');
  };
  retry.onclick = () => update('retry');
  close.onclick = () => update('close');
  reload.onclick = () => update();
  update();
}

let selection = 0;
async function openNote(id) {
  const section = byId('original'), selected = ++selection;
  const active = () => current() && selected === selection;
  const path = 'saves/' + id;
  hideConversation();
  releaseImage();
  section.hidden = false;
  section.textContent = 'Opening…';
  section.focus();
  try {
    const note = await request(path);
    if (!active()) return;
    const status = element('p', '');
    status.setAttribute('role', 'status');
    const content = note.piece ? importedPiece(note) :
      [element('h2', 'Saved note'), ...savedText(note.note, path + '/lookups', active)];
    section.replaceChildren(...content, status);
    if (note.image) {
      const blob = await request(path + '/image');
      if (!active()) return;
      const image = new Image();
      image.alt = 'Saved screenshot';
      image.src = imageUrl = URL.createObjectURL(blob);
      section.insertBefore(image, status);
    }
    showConversation(path + '/tutor', active);
    if (note.status === 'unrequested') return;
    let data = note;
    while (active() && data.status === 'pending') {
      status.textContent = 'Interpretation pending…';
      await new Promise(resolve => setTimeout(resolve, 1200));
      if (!active()) return;
      data = await request(path);
    }
    if (!active()) return;
    if (data.status === 'ready') {
      const { note: text, imageSha256 } = JSON.parse(data.result);
      status.replaceChildren(element('strong', 'Interpretation ready · Test result'),
        '\n' + text + (imageSha256 ? '\nScreenshot included.' : ''));
    } else {
      status.textContent = 'Interpretation failed. Your original is saved.';
    }
  } catch {
    if (active()) section.textContent = 'Could not load the note. Reopen it from History to retry.';
  }
}

let refresh = 0;
async function historyList() {
  const list = byId('list'), version = ++refresh;
  try {
    const rows = await request('saves');
    if (!current() || refresh !== version) return;
    list.replaceChildren();
    if (!rows.length) list.textContent = 'No saved notes yet.';
    for (const { pieceId, preview, saved } of rows) {
      const button = element('button', preview);
      if (saved) button.append(element('time', new Date(saved).toLocaleString()));
      button.onclick = () => { if (current()) openNote(pieceId); };
      list.append(button);
    }
  } catch {
    if (current() && refresh === version) list.textContent = 'Could not load History. Reload to retry.';
  }
}

// If private browsing or a quota blocks tab storage, the in-memory form
// can still submit. Never fall back to cross-tab storage for note text.
function storeDraft(draft) {
  try {
    if (draft) sessionStorage.setItem(draftKey, JSON.stringify(draft));
    else sessionStorage.removeItem(draftKey);
  } catch {
    if (draft) storeDraft(null);
  }
}

function readDraft() {
  try {
    // A new tab may inherit a copy of its opener's sessionStorage.
    const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
    const value = reload && JSON.parse(sessionStorage.getItem(draftKey) || 'null');
    if (value?.view === view && typeof value.note === 'string' && typeof value.requestId === 'string') return value;
  } catch { /* Unavailable or corrupt storage. */ }
  storeDraft(null);
  return null;
}

function captureForm() {
  const note = byId('note'), file = byId('file'), save = byId('save'), feedback = byId('feedback');
  let draft = readDraft();
  note.value = draft?.note ?? '';
  if (draft?.image) feedback.textContent = 'Select the screenshot again before retrying.';
  if (draft?.attempted) save.textContent = 'Retry save';

  function persist() {
    if (current()) storeDraft(draft);
  }
  note.oninput = () => {
    draft = { view, note: note.value, image: !!file.files.length, requestId: crypto.randomUUID() };
    feedback.textContent = '';
    save.textContent = 'Save note';
    persist();
  };
  file.onchange = () => {
    if (draft && !draft.attempted) draft.image = !!file.files.length;
    persist();
  };
  journal.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (!current() || save.disabled || !note.value.trim()) return;
    const image = file.files[0];
    if (draft?.attempted && draft.image && !image) {
      feedback.textContent = 'Select the original screenshot to retry.';
      return;
    }
    if (image && (image.type !== 'image/jpeg' || image.size > 1048576)) {
      feedback.textContent = 'Choose a JPEG up to 1 MiB.';
      return;
    }
    draft ??= { view, note: note.value, requestId: crypto.randomUUID() };
    draft.attempted = true;
    draft.image = !!image;
    persist();
    save.disabled = file.disabled = note.readOnly = true;
    feedback.textContent = 'Saving…';
    try {
      const jpeg = image ? await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(image);
      }) : undefined;
      if (!current()) return;
      const { pieceId } = await request('saves', { note: draft.note, requestId: draft.requestId, jpeg });
      if (!current()) return;
      storeDraft(null);
      draft = null;
      note.value = file.value = '';
      save.textContent = 'Save note';
      feedback.textContent = 'Saved';
      historyList();
      openNote(pieceId);
    } catch (error) {
      if (!current()) return;
      save.textContent = 'Retry save';
      if (['400', '413'].includes(error.message)) {
        draft.attempted = false;
        persist();
        feedback.textContent = 'Check the note and JPEG (up to 8192 pixels per side).';
      } else if (error.message === '422') {
        feedback.textContent = 'This save already used a different screenshot. Check History or retry with the original.';
      } else feedback.textContent = 'Save unconfirmed. Retry with the same note and screenshot.';
    } finally {
      if (current()) save.disabled = file.disabled = note.readOnly = false;
    }
  };
}

async function verify() {
  const check = ++recheck;
  journal.hidden = true;
  try {
    const result = await request('view');
    if (!current() || check !== recheck) return;
    if (result.sid !== session.id || (view && result.view !== view)) return closeView('Sign-in changed.');
    if (!view) {
      localStorage.setItem(activeKey, session.id);
      view = result.view;
      captureForm();
      setupChats();
      if (result.urlImport) readingForm();
      byId('library').onclick = () => showLibrary();
      byId('notes').onclick = () => showNotes(byId('library'));
      historyList();
    }
    gate.textContent = '';
    journal.hidden = document.hidden;
  } catch {
    if (current() && check === recheck) closeView('Could not verify access. Reload to retry.', false);
  }
}

async function boot() {
  if (signal.aborted) return;
  await Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
  if (signal.aborted) return;
  session = Clerk.session;
  if (!session) {
    storeDraft(null);
    storeChatDraft('', null);
    gate.textContent = '';
    Clerk.mountSignIn(gate, { routing: 'hash', forceRedirectUrl: location.origin });
    return;
  }
  exit.hidden = false;
  exit.onclick = signOut;
  if (localStorage.getItem(activeKey) === 'signed-out:' + session.id) return signOut();
  Clerk.addListener(() => current());
  function mask() {
    ++recheck;
    journal.hidden = true;
  }
  function resume() {
    if (current() && !document.hidden) verify();
  }
  document.addEventListener('freeze', mask);
  document.addEventListener('resume', resume);
  document.addEventListener('visibilitychange', () => document.hidden ? mask() : resume());
  addEventListener('focus', resume);
  await verify();
}

addEventListener('DOMContentLoaded', () => {
  boot().catch(() => closeView('Could not start sign-in. Reload to retry.', false));
});

let readingView = 0;
function showPage(id) {
  for (const name of ['notebook', 'books', 'reading']) byId(name).hidden = name !== id;
  byId('reading').replaceChildren();
  window.scrollTo(0, 0);
  return ++readingView;
}

function showNotes(control) {
  showPage('notebook');
  control.focus();
}

function place({ finished, progress }) {
  return finished ? 'Finished' : progress ? 'In progress · ' + progress.percent + '%' : 'Not started';
}

class ImportFailure extends Error {}

function readingForm() {
  const form = byId('add-reading'), field = byId('address'), review = byId('review');
  const save = form.querySelector('[type=submit]'), cancel = form.querySelector('button[type=button]');
  const status = form.querySelector('[role=status]'), article = review.querySelector('article');
  let draft;
  form.hidden = false;

  function reset() {
    draft = undefined;
    field.readOnly = false;
    cancel.hidden = review.hidden = true;
    save.textContent = 'Add reading';
    status.textContent = '';
    article.replaceChildren();
  }
  field.oninput = reset;
  cancel.onclick = () => {
    reset();
    field.focus();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled || !current()) return;
    draft ??= { requestId: crypto.randomUUID(), url: field.value };
    const version = readingView;
    save.disabled = cancel.disabled = field.readOnly = true;
    status.textContent = draft.previewId ? 'Saving…' : 'Checking page…';
    try {
      const { preview, documentId } = await request('readings/import', draft);
      if (!current()) return;
      if (preview) {
        draft.previewId = preview.previewId;
        article.replaceChildren(element('h2', preview.title),
          ...preview.paragraphs.map(p => element(p.kind === 'heading' ? 'h3' : 'p', p.text)));
        status.textContent = '';
        save.textContent = 'Save and read';
        cancel.hidden = review.hidden = false;
        article.scrollTop = 0;
        if (version === readingView) article.focus();
      } else {
        reset();
        field.value = '';
        if (version === readingView) openReading(documentId, null, () => showLibrary(documentId));
        else if (!byId('books').hidden) showLibrary(documentId);
      }
    } catch (error) {
      if (!current()) return;
      if (error instanceof ImportFailure && error.cause === 422) reset();
      status.textContent = error instanceof ImportFailure ? error.message :
        'Could not confirm the import. Try again with the same address.';
      if (version === readingView) (draft?.previewId ? article : field).focus();
    } finally {
      save.disabled = cancel.disabled = false;
      field.readOnly = !!draft?.previewId;
    }
  };
}

async function showLibrary(selected) {
  const version = showPage('books');
  const shelf = byId('shelf');
  byId('notes').focus();
  shelf.textContent = 'Loading readings…';
  try {
    const books = await request('readings');
    if (!current() || version !== readingView) return;
    shelf.textContent = books.length ? '' : 'No readings yet.';
    for (const book of books) {
      const button = element('button', book.title);
      button.append(element('small', place(book)));
      button.onclick = () => openReading(book.id, null, () => showLibrary(book.id));
      shelf.append(button);
      if (book.id === selected) button.focus();
    }
  } catch {
    if (current() && version === readingView) shelf.textContent = 'Could not load readings. Reopen Library to retry.';
  }
}

async function openReading(id, paragraphId, goBack) {
  const version = showPage('reading');
  const active = () => current() && version === readingView;
  const back = element('button', 'Back');
  back.onclick = goBack;
  const status = element('span', 'Opening…');
  status.setAttribute('role', 'status');
  const toolbar = element('div', '');
  toolbar.append(back, status);
  const host = byId('reading');
  host.append(toolbar);
  back.focus();
  const path = 'readings/' + id;
  try {
    const book = await request(path);
    if (!active()) return;
    const article = element('article', '');
    article.setAttribute('aria-label', book.title);
    article.tabIndex = 0;
    article.append(element('h2', book.title));
    const blocks = book.paragraphs.map(({ text, kind }, index) => {
      const block = element('div', '');
      const prose = element(kind === 'heading' ? 'h3' : 'p', text);
      prose.lang = 'zh';
      const mark = element('button', 'Bookmark here');
      mark.setAttribute('aria-label', 'Bookmark paragraph ' + (index + 1));
      mark.onclick = () => {
        intent = 0;
        queue(index, true);
      };
      block.append(prose, mark);
      article.append(block);
      return block;
    });
    host.append(article);
    const indexOf = key => book.paragraphs.findIndex(p => p.id === key);
    let saved = indexOf(book.bookmark), planned = saved, revision = book.revision;
    function display(result) {
      if (saved >= 0) {
        blocks[saved].removeAttribute('data-bookmark');
        blocks[saved].lastChild.removeAttribute('aria-current');
        blocks[saved].lastChild.textContent = 'Bookmark here';
      }
      saved = indexOf(result.bookmark);
      if (saved >= 0) {
        blocks[saved].setAttribute('data-bookmark', '');
        blocks[saved].lastChild.setAttribute('aria-current', 'location');
        blocks[saved].lastChild.textContent = 'Bookmarked';
      }
      status.textContent = place(result);
    }
    display(book);
    article.focus({ preventScroll: true });
    const target = blocks[indexOf(paragraphId ?? book.bookmark)];
    if (target) article.scrollTop = target.getBoundingClientRect().top - article.getBoundingClientRect().top;

    // Serialize this tab's gestures. Preserve completion before a manual
    // rewind, but coalesce intermediate automatic advances during a save.
    const pending = [];
    let sending = false, stopped = false;
    async function queue(index, setBookmark) {
      if (!active() || stopped || (!setBookmark && index <= planned)) return;
      planned = index;
      if (!setBookmark && pending.at(-1)?.setBookmark === false) pending.pop();
      pending.push({ paragraphId: book.paragraphs[index].id, setBookmark });
      if (sending) return;
      sending = back.disabled = true;
      status.textContent = 'Saving…';
      try {
        while (pending.length && active()) {
          const result = await request(path + '/position', { ...pending.shift(), revision });
          if (!active()) return;
          revision = result.revision;
          display(result);
        }
      } catch (error) {
        if (!active()) return;
        stopped = true;
        status.textContent = error.message === '412' ? 'Bookmark changed elsewhere.' : 'Bookmark unconfirmed.';
        const reload = element('button', 'Reopen reading');
        reload.onclick = () => openReading(id, null, goBack);
        toolbar.append(reload);
        for (const button of article.querySelectorAll('button')) button.disabled = true;
      } finally {
        sending = back.disabled = false;
      }
    }

    // Ignore initial placement, focus and layout changes. As in the local
    // reader, follow the upper third, and count the last block at the end.
    let intent = 0, touchY;
    function gesture(forward) {
      intent = performance.now() + 1500;
      if (forward && article.scrollTop + article.clientHeight >= article.scrollHeight - 1) queue(blocks.length - 1, false);
    }
    article.onwheel = event => gesture(event.deltaY > 0);
    article.ontouchstart = event => { touchY = event.touches[0].clientY; };
    article.ontouchmove = event => gesture(event.touches.length === 1 && event.touches[0].clientY < touchY - 12);
    article.onpointerdown = event => { if (event.target === article) gesture(false); };
    article.onkeydown = event => {
      if (event.key === 'Tab') intent = 0;
      if (event.target !== article && event.key === ' ') return;
      if (['ArrowDown', 'End', 'PageDown', ' '].includes(event.key)) gesture(!event.shiftKey);
      if (['ArrowUp', 'Home', 'PageUp'].includes(event.key)) gesture(false);
    };
    article.onscroll = () => {
      if (performance.now() > intent || !active() || document.hidden) return;
      const end = article.scrollTop + article.clientHeight >= article.scrollHeight - 1;
      const line = article.getBoundingClientRect().top + article.clientHeight / 3;
      let index = blocks.length - 1;
      if (!end) {
        // Long PDFs can have thousands of blocks. Probe only the split points.
        let low = 0, high = blocks.length;
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          if (blocks[mid].getBoundingClientRect().top > line) high = mid;
          else low = mid + 1;
        }
        index = Math.max(0, low - 1);
      }
      queue(index, false);
    };
  } catch {
    if (active()) status.textContent = 'Could not open reading. Go back and try again.';
  }
}
