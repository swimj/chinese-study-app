import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { journalResponse } from './http-response.ts';
import { createApplication, handle, readBody } from './application.ts';
import { engine } from '../journal.ts';
import { buildFixture } from '../tools/fixture.ts';
import { resolveStorage } from '../storage/storage.ts';
import { journalRequestOrigins } from './tailnet-access.ts';
import { openLanguageRelease } from '../reading/reader-language-release.ts';

const dir = fileURLToPath(new URL('../../', import.meta.url));
const release = openLanguageRelease();
let resolved;
try {
  resolved = await resolveStorage({ checkout: dir });
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
const storage = resolved.path;
mkdirSync(dirname(storage), { recursive: true });
if (resolved.profile === 'fixture' && resolved.fresh) await buildFixture(storage);
// Browser fixtures use a temporary database and explicitly select the offline fixture examples.
const fixturePracticeExamples = resolved.profile === 'fixture' ||
  (resolved.profile === 'custom' && process.env.JOURNAL_PROFILE === 'fixture' && process.env.JOURNAL_DEMO === '1');
const application = createApplication(storage, release, process.env.JOURNAL_DEV_NOTES === '1', fixturePracticeExamples);
const defaultPorts = { live: 4317, copy: 4319, fixture: 4320, custom: 4320 } as const;
const port = Number(process.env.JOURNAL_PORT || defaultPorts[resolved.profile]);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('JOURNAL_PORT must be between 1 and 65535.');
const requestOrigins = await journalRequestOrigins(resolved.profile, port);
const server = createServer(async (req, res) => {
  const requestStarted = performance.now();
  const { json, end, line } = journalResponse(req, res, requestStarted);
  await handle(application, {
    url: req.url, method: req.method, headers: req.headers, requestStarted,
    read: (limit, message) => readBody(req, limit, message),
  }, {
    json, end, line,
    get headersSent() { return res.headersSent; },
    flushHeaders: () => res.flushHeaders(),
    writeHead: (status, headers) => { res.writeHead(status, headers); },
    setHeader: (name, value) => res.setHeader(name, value),
  }, { requestOrigins, port });
});
server.listen(port, '127.0.0.1', () => {
  console.log(
    'Mandarin Journal · ' + resolved.profile + ' journal · ' + engine.mode + ' tutor · http://127.0.0.1:' + port +
      '\n  language release ' + release.identity.id + ' · SHA-256 ' + release.identity.digest +
      '\n  ' + storage + (resolved.snapshot ? '\n  snapshot ' + resolved.snapshot : ''),
  );
  if (process.send) process.send({ type: 'listening', profile: resolved.profile, port });
});
