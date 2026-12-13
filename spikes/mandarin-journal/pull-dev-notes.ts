import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { devNotePage } from './dev-notes.ts';

function writeComplete(file: string, contents: string) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, contents, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

const { values: { from, to = join(homedir(), '.shape-manipulator/csa/landing/dev-notes') } } =
  parseArgs({ options: { from: { type: 'string' }, to: { type: 'string' } } });
if (!from || !to) throw new Error('Usage: npm run pull-dev-notes -- --from <journal URL> [--to <directory>]');
const url = new URL('/api/dev-notes', from);
const cursorFile = join(to, 'cursor');
const saved = existsSync(cursorFile) ? readFileSync(cursorFile, 'utf8').trim() : '0';
if (!/^\d+$/.test(saved) || !Number.isSafeInteger(Number(saved))) throw new Error('Invalid saved cursor.');
let cursor = Number(saved);
let count = 0;
while (true) {
  url.searchParams.set('after', String(cursor));
  const response = await fetch(url, { redirect: 'error' });
  if (!response.ok) throw new Error(`Journal returned HTTP ${response.status}. Check the URL and JOURNAL_DEV_NOTES=1.`);
  const page = devNotePage.safeParse(await response.json());
  if (!page.success) throw new Error('Invalid developer note response.');
  const { notes, nextCursor } = page.data;
  if (!notes.length) break;
  mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const note of notes) {
    if (note.id <= cursor) throw new Error('Developer notes arrived out of order.');
    const path = join(to, note.id + '.json');
    const contents = JSON.stringify(note, null, 2) + '\n';
    // A previous pull may have stopped after writing the note but before advancing the cursor.
    if (existsSync(path)) {
      if (readFileSync(path, 'utf8') !== contents) throw new Error(`Different note already exists at ${path}.`);
    } else {
      writeComplete(path, contents);
      count++;
    }
    cursor = note.id;
  }
  if (cursor !== nextCursor) throw new Error('Unexpected next cursor.');
  writeComplete(cursorFile, cursor + '\n');
}
console.log(`Pulled ${count} developer notes.`);
