// A hosted document belongs to one verified sign-in for its whole lifetime.
// The local server loads the same screen modules without binding a session.
export let session;

export function bindSession(binding) {
  if (session) throw new Error('Journal account changed. Reload the page.');
  session = Object.freeze(binding);
}

export function journalRequest(path, init) {
  if (/^\/api\/(state|action|history)(?:\?|$)/.test(path)) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) init = { ...init, headers: { ...init?.headers, 'X-Journal-Zone': zone } };
  }
  return session ? session.request(path, init) : fetch(path, init);
}

export async function requestState(history = false) {
  const response = await journalRequest(history ? '/api/state?view=attempt' : '/api/state', { cache: 'no-store' });
  // Align the practice clock to receipt, even when the screen takes longer.
  return { response, receivedAt: Date.now() };
}

const prefix = 'mandarin-journal.hosted.';
const key = name => session ? prefix + session.view + '.' + name : name;

export function forgetDrafts(exceptView) {
  for (const name of Object.keys(sessionStorage)) {
    if (name.startsWith(prefix) && !(exceptView && name.startsWith(prefix + exceptView + '.')))
      sessionStorage.removeItem(name);
  }
}

export function readDraft(name) {
  return sessionStorage.getItem(key(name));
}

export function writeDraft(name, value) {
  if (!session?.signal.aborted) sessionStorage.setItem(key(name), value);
}

// An ordinary module request can't carry the view and authorization headers.
// Only fetch named, operator-only modules from the same server.
export async function operatorModule(name) {
  if (!session) return import('./' + name);
  if (!session.operator) throw new Error('Operator access required.');
  const response = await journalRequest('/' + name);
  if (!response.ok || !/^(text|application)\/javascript/.test(response.headers.get('Content-Type')))
    throw new Error('Could not load operator tools.');
  const script = await response.blob();
  session.signal.throwIfAborted();
  const url = URL.createObjectURL(script);
  try { return await import(url); }
  finally { URL.revokeObjectURL(url); }
}
