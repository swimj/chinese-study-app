import { createHash } from 'node:crypto';
import { lstatSync, realpathSync, type Stats, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { validZone } from '../../src/practice/day.ts';
import { journalHome } from '../../src/storage/storage.ts';
import { checked, requireSource } from './errors.ts';

export const parts = {
  database: ['journal.sqlite', 'learner'],
  wal: ['journal.sqlite-wal', 'learner'],
  shm: ['journal.sqlite-shm', 'rebuildable'],
  attachments: ['journal.sqlite.attachments', 'learner'],
  lookups: ['journal.sqlite.lookups', 'learner'],
  catalog: ['journal.sqlite.catalog.json', 'learner'],
  previousCatalog: ['journal.sqlite.catalog.json.bak', 'learner', 'recoveryOnly'],
  devNotes: ['journal.sqlite.dev-notes', 'learner'],
} as const;
type Part = keyof typeof parts;
const keys = Object.keys(parts) as Part[];
const directories = new Set<Part>(['attachments', 'lookups', 'devNotes']);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const metadata = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  timeZone: z.string().regex(/^[A-Za-z][A-Za-z0-9_+\-/]*$/).refine(validZone),
  release: z.strictObject({ id: z.string().regex(/^[A-Za-z0-9][\w.-]*$/), digest }),
});
const schema = metadata.extend({
  version: z.literal(1),
  states: z.record(z.enum(keys), z.enum(['absent', 'empty', 'present'])),
  files: z.array(z.strictObject({ path: z.string(), bytes: z.int().nonnegative(), sha256: digest })),
});
export type Manifest = z.infer<typeof schema>;
export type Files = Map<string, Buffer>;
export const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function inside(path: string, root: string) {
  path = path.normalize().toLowerCase();
  root = root.normalize().toLowerCase();
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

function configuredPath(path: string) {
  try { return realpathSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return resolve(path);
  }
}

function noLinks(path: string): Stats {
  const parent = dirname(path);
  if (parent !== path) noLinks(parent);
  const stat = lstatSync(path);
  requireSource(!stat.isSymbolicLink(), 'Symbolic links are forbidden');
  requireSource(stat.isDirectory() || (stat.isFile() && stat.nlink === 1), 'Expected private regular files');
  return stat;
}

function paths(copy: string, manifest: string) {
  requireSource(copy && manifest, 'Supply a copy directory and separate manifest path');
  const root = resolve(copy), file = resolve(manifest);
  requireSource(!inside(file, root), 'Keep the manifest outside the copy');
  for (const home of new Set([resolve(journalHome({})), resolve(journalHome())])) {
    for (const path of [root, file]) {
      requireSource(!inside(path, home) && !inside(path, configuredPath(home)), 'Refusing live journal directory');
    }
  }
  if (process.env.JOURNAL_DB) {
    const live = configuredPath(process.env.JOURNAL_DB);
    requireSource(!inside(live, root) && !inside(file, live), 'Refusing configured journal path');
  }
  requireSource(noLinks(root).isDirectory(), 'Expected a copy directory');
  noLinks(dirname(file));
  return { root, file };
}

function scan(root: string) {
  const files: Files = new Map();
  const states = {} as Manifest['states'];
  const remaining = new Set(readdirSync(root));
  requireSource(!remaining.has('live.sqlite'), 'Refusing live journal filename');
  function add(path: string) {
    const absolute = join(root, path);
    requireSource(noLinks(absolute).isFile(), 'Unexpected directory in source');
    files.set(path, readFileSync(absolute));
  }
  for (const key of keys) {
    const [name] = parts[key];
    if (!remaining.delete(name)) {
      states[key] = 'absent';
      continue;
    }
    if (directories.has(key)) {
      const directory = join(root, name);
      requireSource(noLinks(directory).isDirectory(), 'Expected sidecar directory');
      const children = readdirSync(directory).sort();
      for (const child of children) {
        const allowed = key === 'lookups' ? /^[a-f0-9-]{36}(\.wrong)?\.json$/ : /^[a-f0-9]{64}\.jpg$/;
        requireSource(allowed.test(child), 'Unaccounted sidecar file');
        add(name + '/' + child);
      }
      states[key] = children.length ? 'present' : 'empty';
    } else {
      add(name);
      states[key] = files.get(name)!.length ? 'present' : 'empty';
    }
  }
  requireSource(!remaining.size, 'Unaccounted file in copy directory');
  requireSource(states.database === 'present', 'Missing or empty SQLite database');
  requireSource((states.wal === 'absent') === (states.shm === 'absent'), 'Raw SQLite requires both WAL and SHM');
  const entries = Array.from(files, ([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha256(bytes) }));
  return { states, files, entries };
}

export function seal(copy: string, manifest: string, source: z.infer<typeof metadata>) {
  return checked('Cannot seal copy or create exclusive manifest', () => {
    const { root, file } = paths(copy, manifest);
    const info = checked('Invalid source revision, zone or language release', () => metadata.parse(source));
    const { states, entries } = scan(root);
    const result: Manifest = { version: 1, ...info, states, files: entries };
    writeFileSync(file, JSON.stringify(result, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true });
    return result;
  });
}

// All further reads consume exactly the bytes verified here. Never open a path supplied by JSON.
export function verifiedFiles(copy: string, manifest: string) {
  return checked('Cannot read copy or manifest', () => {
    const { root, file } = paths(copy, manifest);
    requireSource(noLinks(file).isFile(), 'Expected a manifest file');
    const bytes = readFileSync(file);
    const expected = checked('Invalid or unsupported manifest', () => schema.parse(JSON.parse(bytes.toString())));
    const { states, files, entries } = scan(root);
    requireSource(isDeepStrictEqual(states, expected.states), 'Missing or changed source component');
    requireSource(isDeepStrictEqual(entries, expected.files), 'File list, size or hash mismatch');
    return { root, manifest: expected, manifestDigest: sha256(bytes), files };
  });
}
