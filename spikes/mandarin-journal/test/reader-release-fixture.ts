import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { WordEntry } from '../reader-catalog.ts';

const installed = fileURLToPath(new URL('../language-assets/', import.meta.url));
export const skipWithoutV1 = !existsSync(join(installed, '.cache/v1')) &&
  'Fetch v1 with python3 language-assets/tools/fetch_release.py v1 to run this integration test';

const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const fileHash = (path: string) => hash(readFileSync(path));
const ref = (id: string) => ({ id, rev: 1 });

export function writeReleaseFixture(root: string, { releaseId = 'v1', extraWords = 0 }:
    { releaseId?: 'v1' | 'v2' | 'v3'; extraWords?: number } = {}) {
  const parentId = { v1: 'seed', v2: 'v1', v3: 'v2' }[releaseId];
  const folder = join(root, 'releases', releaseId);
  const payload = join(root, '.cache', releaseId, 'releases', releaseId);
  mkdirSync(folder, { recursive: true });
  mkdirSync(payload, { recursive: true });
  cpSync(join(installed, 'releases/seed'), join(root, 'releases/seed'), { recursive: true });
  const seed: WordEntry[] = JSON.parse(readFileSync(new URL('../lookup-experiment/sense-catalog.sample.json', import.meta.url), 'utf8'));
  const extraForms = Array.from({ length: extraWords }, (_, i) => '测试' + i);
  const available = new Set([...seed.flatMap(entry => entry.forms), '回答', '学会', '學會', '图书馆', ...extraForms]);
  const maximumLength = Math.max(...Array.from(available, form => [...form].length));
  const lexSource = hash([...available].join('\n'));
  const lex = new DatabaseSync(join(payload, 'lex.sqlite'));
  lex.exec('CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE forms(form TEXT PRIMARY KEY)');
  const metadata = lex.prepare('INSERT INTO metadata VALUES(?, ?)');
  for (const [key, value] of Object.entries({ schemaVersion: '1', releaseId, maximumLength: String(maximumLength), sourceSha256: lexSource })) {
    metadata.run(key, value);
  }
  const putForm = lex.prepare('INSERT INTO forms VALUES(?)');
  for (const form of available) putForm.run(form);
  lex.close();
  const parentManifest = 'releases/' + parentId + '/manifest.json';
  const source = hash('Test catalog ' + releaseId + '/' + extraWords);
  const db = new DatabaseSync(join(payload, 'catalog.sqlite'));
  db.exec(`
    CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE words(wordId TEXT PRIMARY KEY,rev INTEGER NOT NULL,pinyin TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE senses(senseId TEXT PRIMARY KEY,wordId TEXT NOT NULL REFERENCES words(wordId),rev INTEGER NOT NULL,
      label TEXT NOT NULL,notesJson TEXT NOT NULL) WITHOUT ROWID;
    CREATE INDEX senses_by_word ON senses(wordId);
    CREATE TABLE form_senses(form TEXT COLLATE BINARY,menuOrder INTEGER,senseId TEXT NOT NULL REFERENCES senses(senseId),
      PRIMARY KEY(form,menuOrder),UNIQUE(form,senseId)) WITHOUT ROWID;
    PRAGMA user_version=1;
    BEGIN;
  `);
  for (const [key, value] of Object.entries({ schemaVersion: '1', releaseId, sourceSha256: source })) {
    db.prepare('INSERT INTO metadata VALUES(?,?)').run(key, value);
  }
  const word = db.prepare('INSERT INTO words VALUES(?,1,?)');
  const sense = db.prepare('INSERT INTO senses VALUES(?,?,?,?,?)');
  const menu = db.prepare('INSERT INTO form_senses VALUES(?,?,?)');
  const nextMenu = new Map<string, number>();
  const edges: string[] = [];
  function edge(entity: 'word' | 'sense', op: 'replace' | 'split' | 'merge' | 'retire', old: string[], next: string[]) {
    edges.push(JSON.stringify({ fromRelease: parentId, toRelease: releaseId, entity, op,
      old: old.map(id => ({ id, rev: id === 'stand' ? 2 : 1 })), new: next.map(ref),
      reason: 'Fixture ' + op + ' transition', evidenceRef: 'fixture/test-catalog#' + old[0] }));
  }
  function insert(entry: WordEntry, eligibility?: Readonly<Record<string, string[]>>) {
    word.run(entry.wordId, entry.pinyin);
    for (const s of entry.senses) {
      sense.run(s.senseId, entry.wordId, s.senseId === 'stand' ? 2 : 1, s.label, JSON.stringify(s.notes ?? []));
      for (const form of eligibility?.[s.senseId] ?? entry.forms) {
        const pos = nextMenu.get(form) ?? 0;
        menu.run(form, pos, s.senseId);
        nextMenu.set(form, pos + 1);
      }
    }
  }
  for (const entry of seed) {
    if (releaseId !== 'v1' && entry.senses.some(s => s.senseId === 'stand')) {
      if (releaseId === 'v2') {
        edge('word', 'retire', [entry.wordId], []);
        edge('sense', 'retire', ['stand'], []);
      }
      continue;
    }
    if (releaseId !== 'v1' && entry.senses.some(s => s.senseId === 'return')) {
      if (releaseId === 'v2') edge('sense', 'replace', ['return'], ['fixture-give-back']);
      insert({ ...entry, senses: [{ senseId: 'fixture-give-back', label: 'give back' }] });
    } else if (releaseId !== 'v1' && entry.senses.some(s => s.senseId === 'also')) {
      if (releaseId === 'v2') edge('sense', 'merge', ['still', 'also'], ['fixture-still-also']);
      insert({ ...entry, senses: [{ senseId: 'fixture-still-also', label: 'still or also' }] });
    } else insert(entry);
  }
  const answerSenses = releaseId === 'v1' ? [{ senseId: 'fixture-answer', label: 'answer' }]
    : [{ senseId: 'fixture-reply', label: 'reply' }, { senseId: 'fixture-respond', label: 'respond' }];
  insert({ wordId: 'fixture-answer-word', pinyin: 'huídá', forms: ['回答'],
    senses: answerSenses.filter(s => releaseId !== 'v3' || s.senseId !== 'fixture-reply') });
  if (releaseId === 'v1') insert({ wordId: 'fixture-master-word', pinyin: 'xuéhuì', forms: ['学会', '學會'],
    senses: [{ senseId: 'fixture-master', label: 'learn how to' }, { senseId: 'fixture-society', label: 'learned society' }]
  }, { 'fixture-society': ['學會'] });
  else {
    if (releaseId === 'v2') {
      edge('sense', 'split', ['fixture-answer'], ['fixture-reply', 'fixture-respond']);
      edge('sense', 'retire', ['fixture-master'], []);
    } else edge('sense', 'retire', ['fixture-reply'], []);
    insert({ wordId: 'fixture-master-word', pinyin: 'xuéhuì', forms: ['學會'],
      senses: [{ senseId: 'fixture-society', label: 'learned society' }] });
  }
  for (const [i, form] of extraForms.entries()) {
    insert({ wordId: 'fixture-word-' + i, pinyin: 'cí', forms: [form],
      senses: [{ senseId: 'fixture-sense-' + i, label: 'test sense ' + i }] });
  }
  db.exec('COMMIT');
  const counts = { words: Number(db.prepare('SELECT COUNT(*) AS n FROM words').get()!.n),
    senses: Number(db.prepare('SELECT COUNT(*) AS n FROM senses').get()!.n) };
  db.close();
  mkdirSync(join(root, 'registry/transitions'), { recursive: true });
  const mapPath = 'registry/transitions/' + parentId + '-to-' + releaseId + '.jsonl';
  writeFileSync(join(root, mapPath), edges.length ? edges.join('\n') + '\n' : '');
  const mapDigest = fileHash(join(root, mapPath));
  const statePath = 'registry/' + releaseId + '.json';
  // The high-water marks count allocated IDs, including the retired ones.
  const highWater = { word: 2 + extraWords, sense: (releaseId === 'v1' ? 3 : 7) + extraWords };
  writeFileSync(join(root, statePath), JSON.stringify({ releaseId, parent: parentId, highWater, transitionSha256: mapDigest }));
  const binaries = Object.fromEntries(['lex.sqlite', 'catalog.sqlite'].map(name => {
    const bytes = readFileSync(join(payload, name));
    return [name, { bytes: bytes.length, sha256: hash(bytes) }];
  }));
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({
    releaseId, schemaVersion: 1, parent: { releaseId: parentId, manifest: parentManifest,
      manifestSha256: fileHash(join(root, parentManifest)) },
    lexCut: { maximumLength }, counts, sources: { 'lex/forms.tsv': lexSource }, catalogSourceSha256: source,
    transitionMap: { path: mapPath, sha256: mapDigest }, idMap: { path: statePath, sha256: fileHash(join(root, statePath)) }, binaries,
    registrySnapshot: { url: 'https://example.test/registry.zip', bytes: 1, sha256: hash('fixture snapshot'),
      files: { [statePath]: fileHash(join(root, statePath)), [mapPath]: mapDigest } },
  }, null, 2) + '\n');
  writeFileSync(join(root, 'releases/index.json'), JSON.stringify({ default: 'v1', latest: releaseId }));
}
