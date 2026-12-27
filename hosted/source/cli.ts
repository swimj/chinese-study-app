import { openLanguageRelease } from '../../src/reading/reader-language-release.ts';
import { checked, SourceError } from './errors.ts';
import { MissingReferences } from './links.ts';
import { seal } from './manifest.ts';
import { inventory, readSource } from './reader.ts';

function run([command, copy, manifest, ...args]: string[]) {
  if (command === 'seal' && args.length === 3) {
    const [revision, timeZone, id] = args;
    const release = checked('Language release unavailable or damaged', () => openLanguageRelease(id));
    try {
      const sealed = seal(copy, manifest, { revision, timeZone, release: release.identity });
      return { sealedFiles: sealed.files.length, components: sealed.states };
    } finally { release.close(); }
  }
  if (command === 'check' && copy && manifest && !args.length) return inventory(readSource(copy, manifest));
  throw new SourceError('Expected check COPY MANIFEST or seal COPY MANIFEST REVISION TIME_ZONE RELEASE');
}

try {
  console.log(JSON.stringify(run(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error(JSON.stringify({ refused: error instanceof SourceError ? error.message : 'Invalid journal source',
    ...(error instanceof MissingReferences && { brokenLinks: error.counts }) }));
  process.exitCode = 1;
}
