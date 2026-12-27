import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const assetRoot = fileURLToPath(new URL('../', import.meta.url));
export const journalRoot = join(assetRoot, '..');
export const buildScratch = join(journalRoot, '.local', 'asset-build');

const release = process.env.JOURNAL_LANGUAGE_RELEASE ?? 'v1';
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(release)) {
  throw new Error('JOURNAL_LANGUAGE_RELEASE must be a release ID such as v1');
}
export const cacheRoot = join(assetRoot, '.cache', release);
