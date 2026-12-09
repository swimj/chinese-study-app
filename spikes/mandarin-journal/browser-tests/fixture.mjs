import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFixture } from '../fixture.ts';

const folder = mkdtempSync(join(tmpdir(), 'journal-composers-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
process.on('SIGTERM', () => process.exit());
process.env.JOURNAL_DB = join(folder, 'fixture.sqlite');
await buildFixture(process.env.JOURNAL_DB);
await import('../server.ts');
