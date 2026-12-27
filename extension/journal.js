const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function journalOrigin(address) {
  // Check the spelling before URL parsing can discard credentials, a
  // default port, dot segments or a trailing query/fragment delimiter.
  const host = /^https:\/\/([a-z0-9.-]{1,253})\/?$/i.exec(address.trim())?.[1].toLowerCase() ?? '';
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every(label => dnsLabel.test(label)) ||
      !/^(?:[a-z]{2,63}|xn--.+)$/.test(labels.at(-1)) ||
      (/(^|\.)ts\.net(\.|$)/.test(host) && !(host.endsWith('.ts.net') && labels.length === 4))) {
    throw new Error('Enter the Journal’s HTTPS address without a path, such as https://journal.example.com.');
  }
  return new URL('https://' + host).origin;
}

export function accessToken(value) {
  const token = value.trim();
  if (!/^[!-~]+$/.test(token)) {
    throw new Error('Enter the article import token for this Journal.');
  }
  return token;
}

export function permissionFor(origin) {
  return { origins: [origin + '/*'] };
}

export async function getPairing() {
  // Only the extension’s own pages may read the credential.
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const { pairing } = await chrome.storage.local.get('pairing');
  if (!pairing) return undefined;
  return { origin: journalOrigin(pairing.origin), token: accessToken(pairing.token) };
}

export async function sendReading(pairing, reading, deadline = 45_000) {
  const origin = journalOrigin(pairing.origin);
  const token = accessToken(pairing.token);
  const local = origin.endsWith('.ts.net');
  const unconfirmed = 'Could not confirm the import. It’s safe to try again.' +
    (local ? ' Check that the Journal is running and Tailscale is connected.' : '');
  let response;
  try {
    response = await fetch(origin + '/api/extension/import', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(reading),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(deadline),
    });
  } catch {
    throw new Error(unconfirmed);
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error('Import denied. Check the Journal address and article import token in Settings.');
  }
  const result = await response.json().catch(() => undefined);
  if (!response.ok) {
    if ([400, 413, 422].includes(response.status) && typeof result?.error === 'string' &&
        result.error && !result.error.includes(token)) throw new Error(result.error);
    throw new Error(unconfirmed);
  }
  const id = result?.documentId;
  if (typeof id !== 'string' || !id.trim() || /[\uD800-\uDFFF]/u.test(id) || id.includes(token)) {
    throw new Error(unconfirmed);
  }
  const reader = new URL('/', origin);
  reader.hash = 'read/library/' + encodeURIComponent(id);
  return reader.href;
}
