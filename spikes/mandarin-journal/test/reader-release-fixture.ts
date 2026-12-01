// A disposable release in the compiler's runtime format. The full lex cut is
// real. The two control words and any scale rows are test data.
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { WordEntry } from '../reader-catalog.ts';

const installed = fileURLToPath(new URL('../language-assets/', import.meta.url));
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const fileHash = (path: string) => hash(readFileSync(path));
const ref = (id: string) => ({ id, rev: 1 });

export function writeReleaseFixture(root: string, { releaseId = 'v1', extraWords = 0 }:
    { releaseId?: 'v1' | 'v2' | 'v3'; extraWords?: number } = {}) {
  const parentId = { v1: 'seed', v2: 'v1', v3: 'v2' }[releaseId];
  const folder = join(root, 'releases', releaseId);
  mkdirSync(folder, { recursive: true });
  cpSync(join(installed, 'releases/seed'), join(root, 'releases/seed'), { recursive: true });
  const lexPath = join(folder, 'lex.sqlite');
  copyFileSync(join(installed, 'releases/v1/lex.sqlite'), lexPath);
  const lex = new DatabaseSync(lexPath);
  const lexSource = String(lex.prepare("SELECT value FROM metadata WHERE key='sourceSha256'").get()!.value);
  if (releaseId !== 'v1') lex.prepare("UPDATE metadata SET value=? WHERE key='releaseId'").run(releaseId);
  const available = new Set(lex.prepare('SELECT form FROM forms ORDER BY form').all().map(row => String(row.form)));
  lex.close();

  const seed: WordEntry[] = JSON.parse(readFileSync(join(root, 'releases/seed/catalog.json'), 'utf8'));
  const parentManifest = 'releases/' + parentId + '/manifest.json';
  const source = hash('Test catalog ' + releaseId + '/' + extraWords);
  const db = new DatabaseSync(join(folder, 'catalog.sqlite'));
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
  const sense = db.prepare('INSERT INTO senses VALUES(?,?,1,?,?)');
  const menu = db.prepare('INSERT INTO form_senses VALUES(?,?,?)');
  const nextMenu = new Map<string, number>();
  const edges: string[] = [];
  function edge(entity: 'word' | 'sense', op: 'add' | 'keep' | 'replace' | 'split' | 'merge' | 'retire', old: string[], next: string[]) {
    edges.push(JSON.stringify({ fromRelease: parentId, toRelease: releaseId, entity, op, old: old.map(ref), new: next.map(ref),
      reason: 'Fixture ' + op + ' transition', evidenceRef: 'fixture/test-catalog#' + (old[0] ?? next[0]) }));
  }
  function insert(entry: WordEntry, isSeed = false, eligibility?: Readonly<Record<string, string[]>>) {
    word.run(entry.wordId, entry.pinyin);
    const keep = isSeed || releaseId !== 'v1';
    edge('word', keep ? 'keep' : 'add', keep ? [entry.wordId] : [], [entry.wordId]);
    for (const s of entry.senses) {
      sense.run(s.senseId, entry.wordId, s.label, JSON.stringify(s.notes ?? []));
      if (releaseId !== 'v2' || !['fixture-reply', 'fixture-respond', 'fixture-give-back', 'fixture-still-also'].includes(s.senseId)) {
        edge('sense', keep ? 'keep' : 'add', keep ? [s.senseId] : [], [s.senseId]);
      }
      for (const form of eligibility?.[s.senseId] ?? entry.forms) {
        if (!available.has(form)) continue;
        const pos = nextMenu.get(form) ?? 0;
        menu.run(form, pos, s.senseId);
        nextMenu.set(form, pos + 1);
      }
    }
  }
  for (const entry of seed) {
    if (releaseId !== 'v1' && entry.senses.some(s => s.senseId === 'return')) {
      if (releaseId === 'v2') edge('sense', 'replace', ['return'], ['fixture-give-back']);
      insert({ ...entry, senses: [{ senseId: 'fixture-give-back', label: 'give back' }] }, true);
    } else if (releaseId !== 'v1' && entry.senses.some(s => s.senseId === 'also')) {
      if (releaseId === 'v2') edge('sense', 'merge', ['still', 'also'], ['fixture-still-also']);
      insert({ ...entry, senses: [{ senseId: 'fixture-still-also', label: 'still or also' }] }, true);
    } else insert(entry, true);
  }
  const answerSenses = releaseId === 'v1' ? [{ senseId: 'fixture-answer', label: 'answer' }]
    : [{ senseId: 'fixture-reply', label: 'reply' }, { senseId: 'fixture-respond', label: 'respond' }];
  insert({ wordId: 'fixture-answer-word', pinyin: 'huídá', forms: ['回答'],
    senses: answerSenses.filter(s => releaseId !== 'v3' || s.senseId !== 'fixture-reply') });
  if (releaseId === 'v1') insert({ wordId: 'fixture-master-word', pinyin: 'xuéhuì', forms: ['学会', '學會'],
    senses: [{ senseId: 'fixture-master', label: 'learn how to' }, { senseId: 'fixture-society', label: 'learned society' }]
  }, false, { 'fixture-society': ['學會'] });
  else {
    if (releaseId === 'v2') {
      edge('sense', 'split', ['fixture-answer'], ['fixture-reply', 'fixture-respond']);
      edge('sense', 'retire', ['fixture-master'], []);
    } else edge('sense', 'retire', ['fixture-reply'], []);
    insert({ wordId: 'fixture-master-word', pinyin: 'xuéhuì', forms: ['學會'],
      senses: [{ senseId: 'fixture-society', label: 'learned society' }] });
  }
  let count = 0;
  for (const form of available) {
    if (count === extraWords) break;
    if (nextMenu.has(form) || ['图书馆', '学会'].includes(form)) continue;
    count++;
    insert({ wordId: 'fixture-word-' + count, pinyin: 'cí', forms: [form],
      senses: [{ senseId: 'fixture-sense-' + count, label: 'test sense ' + count }] });
  }
  if (count !== extraWords) throw new Error('Test requested more generated entries than available lex forms');
  db.exec('COMMIT');
  const counts = { words: Number(db.prepare('SELECT COUNT(*) AS n FROM words').get()!.n),
    senses: Number(db.prepare('SELECT COUNT(*) AS n FROM senses').get()!.n) };
  db.close();
  mkdirSync(join(root, 'registry/transitions'), { recursive: true });
  const mapPath = 'registry/transitions/' + parentId + '-to-' + releaseId + '.jsonl';
  writeFileSync(join(root, mapPath), edges.join('\n') + '\n');
  const mapDigest = fileHash(join(root, mapPath));
  const statePath = 'registry/' + releaseId + '.json';
  writeFileSync(join(root, statePath), JSON.stringify({ releaseId, parent: parentId, transitionSha256: mapDigest }));
  const binaries = Object.fromEntries(['lex.sqlite', 'catalog.sqlite'].map(name => {
    const bytes = readFileSync(join(folder, name));
    return [name, { bytes: bytes.length, sha256: hash(bytes) }];
  }));
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({
    releaseId, schemaVersion: 1, parent: { releaseId: parentId, manifest: parentManifest,
      manifestSha256: fileHash(join(root, parentManifest)) },
    lexCut: { maximumLength: 8 }, counts, sources: { 'lex/forms.tsv': lexSource }, catalogSourceSha256: source,
    transitionMap: { path: mapPath, sha256: mapDigest }, idMap: { path: statePath, sha256: fileHash(join(root, statePath)) }, binaries,
  }, null, 2) + '\n');
  writeFileSync(join(root, 'releases/index.json'), JSON.stringify({ default: 'v1', latest: releaseId }));
}
