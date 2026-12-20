'use strict';

// A document can authorize exactly one view. Changing accounts always
// discards the document's private UI, even if a fetch is still resolving.
const byId = id => document.getElementById(id);
const gate = byId('gate'), journal = byId('journal'), exit = byId('exit');
const draftKey = 'journal.capture', activeKey = 'journal.activeSession';
let initialSession;
const controller = new AbortController();
const signal = controller.signal;
let session, view, imageUrl, recheck = 0;

function releaseImage() {
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = undefined;
}

function closeView(message, clear = true) {
  journal.hidden = true;
  controller.abort();
  releaseImage();
  journal.replaceChildren();
  if (clear) storeDraft(null);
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
  if (Clerk.session?.id !== session.id || (view && localStorage.getItem(activeKey) !== session.id)) {
    closeView('Sign-in changed.');
    return false;
  }
  return true;
}

async function request(path, data, signingOut = false) {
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
  if (!response.ok) throw new Error(String(response.status));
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

let selection = 0;
async function openNote(id) {
  const section = byId('original'), selected = ++selection;
  const active = () => current() && selected === selection;
  const path = 'saves/' + id;
  releaseImage();
  section.hidden = false;
  section.textContent = 'Opening…';
  section.focus();
  try {
    const note = await request(path);
    if (!active()) return;
    const status = element('p', '');
    status.setAttribute('role', 'status');
    section.replaceChildren(element('h2', 'Saved note'), element('p', note.note), status);
    if (note.image) {
      const blob = await request(path + '/image');
      if (!active()) return;
      const image = new Image();
      image.alt = 'Saved screenshot';
      image.src = imageUrl = URL.createObjectURL(blob);
      section.insertBefore(image, status);
    }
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
      button.append(element('time', new Date(saved).toLocaleString()));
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
    const value = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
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
      const active = localStorage.getItem(activeKey);
      if (active !== initialSession && active !== session.id) return closeView('Sign-in changed.');
      localStorage.setItem(activeKey, session.id);
      view = result.view;
      captureForm();
      historyList();
    }
    gate.textContent = '';
    journal.hidden = document.hidden;
  } catch {
    if (current() && check === recheck) closeView('Could not verify access. Reload to retry.', false);
  }
}

async function boot() {
  initialSession = localStorage.getItem(activeKey);
  await Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
  if (signal.aborted) return;
  session = Clerk.session;
  if (!session) {
    storeDraft(null);
    gate.textContent = '';
    Clerk.mountSignIn(gate, { routing: 'hash', forceRedirectUrl: location.origin });
    return;
  }
  exit.hidden = false;
  exit.onclick = signOut;
  if (localStorage.getItem(activeKey) === 'signed-out:' + session.id) return signOut();
  Clerk.addListener(() => current());
  addEventListener('visibilitychange', () => {
    if (document.hidden) journal.hidden = true;
    else if (current()) verify();
  });
  addEventListener('focus', () => { if (!document.hidden && current()) verify(); });
  await verify();
}

boot().catch(() => closeView('Could not start sign-in. Reload to retry.', false));
